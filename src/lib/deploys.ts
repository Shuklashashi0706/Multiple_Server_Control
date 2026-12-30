// Deploy and command jobs: output is buffered so a phone can reconnect mid-run. One deploy per project
// at a time; at most a few commands per server, because they share its SSH channels.

import { randomBytes } from 'node:crypto';
import type { Server } from './inventory';
import { cmd, type Command } from './protocol';
import { getTransport } from './ssh';
import { audit } from './audit';
import { redactLines } from './redact';

export type DeployStatus = 'running' | 'succeeded' | 'failed';

export interface DeployJob {
  id: string;
  server: string;
  project: string;
  /** Empty for a command. */
  branch: string;
  kind: 'deploy' | 'run';
  email: string;
  startedAt: string;
  finishedAt?: string;
  status: DeployStatus;
  exitCode: number | null;
  lines: string[];
  error?: string;
}

export type DeployEvent =
  | { type: 'line'; index: number; text: string }
  | { type: 'done'; status: DeployStatus; exitCode: number | null; ms: number; error?: string };

const MAX_LINES = 5_000;
const KEEP_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 15 * 60 * 1000;
const MAX_RUNS_PER_SERVER = 2;

interface Store {
  jobs: Map<string, DeployJob>;
  locks: Map<string, string>; // `${server}/${project}` -> jobId
  aborts: Map<string, AbortController>; // running commands only
  listeners: Map<string, Set<(e: DeployEvent) => void>>;
}
// On globalThis because Next may load this module separately for each route; the routes that start,
// watch and stop a job must all see the same one.
const g = globalThis as unknown as { __serverControlJobs?: Store };
const { jobs, locks, aborts, listeners } = (g.__serverControlJobs ??= {
  jobs: new Map(), locks: new Map(), aborts: new Map(), listeners: new Map(),
});

export class DeployBusyError extends Error {
  constructor(public readonly jobId: string) {
    super('a deploy is already running for this project');
    this.name = 'DeployBusyError';
  }
}

function key(server: string, project: string): string {
  return `${server}/${project}`;
}

function emit(job: DeployJob, e: DeployEvent): void {
  for (const l of listeners.get(job.id) ?? []) {
    try { l(e); } catch { /* listener errors never affect the job */ }
  }
}

function pushLine(job: DeployJob, text: string): void {
  if (job.lines.length >= MAX_LINES) return;
  if (job.lines.length === MAX_LINES - 1) text = `… output is longer than ${MAX_LINES} lines; the rest is not shown`;
  const index = job.lines.push(text) - 1;
  emit(job, { type: 'line', index, text });
}

export function getJob(id: string): DeployJob | undefined {
  return jobs.get(id);
}

/** Running deploys keyed by `${server}/${project}`. */
export function activeDeploys(): Record<string, { jobId: string; branch: string; startedAt: string }> {
  const out: Record<string, { jobId: string; branch: string; startedAt: string }> = {};
  for (const [k, id] of locks) {
    const j = jobs.get(id);
    if (j) out[k] = { jobId: id, branch: j.branch, startedAt: j.startedAt };
  }
  return out;
}

export function subscribe(jobId: string, cb: (e: DeployEvent) => void): () => void {
  let set = listeners.get(jobId);
  if (!set) { set = new Set(); listeners.set(jobId, set); }
  set.add(cb);
  return () => { set?.delete(cb); if (set && set.size === 0) listeners.delete(jobId); };
}

/**
 * Start `deploy <project> <branch>` through the wrapper. Policy (step-up, allowlist) is the
 * caller's job; this validates the branch again via the protocol and refuses concurrent runs.
 */
export function startDeploy(email: string, server: Server, project: string, branch: string): DeployJob {
  const command = cmd.deploy(server, project, branch); // throws ProtocolError on a bad branch
  const k = key(server.id, project);
  const existing = locks.get(k);
  if (existing) throw new DeployBusyError(existing);

  const job: DeployJob = {
    id: randomBytes(9).toString('base64url'),
    server: server.id,
    project,
    branch,
    kind: 'deploy',
    email,
    startedAt: new Date().toISOString(),
    status: 'running',
    exitCode: null,
    lines: [],
  };
  jobs.set(job.id, job);
  locks.set(k, job.id);
  void audit({ email, verb: 'deploy', server: server.id, project, arg: branch, ok: true, detail: `started job ${job.id}` });

  launch(job, server, command, k);
  return job;
}

export class TooManyRunsError extends Error {
  constructor() {
    super(`${MAX_RUNS_PER_SERVER} commands are already running on this server — stop one or wait`);
    this.name = 'TooManyRunsError';
  }
}

/** Run a command the user typed. Policy (step-up) is the caller's job. */
export function startRun(email: string, server: Server, project: string | undefined, text: string): DeployJob {
  const command = cmd.runCommand(server, project, text); // throws ProtocolError
  const running = [...jobs.values()].filter((j) => j.kind === 'run' && j.server === server.id && j.status === 'running');
  if (running.length >= MAX_RUNS_PER_SERVER) throw new TooManyRunsError();
  const job: DeployJob = {
    id: randomBytes(9).toString('base64url'),
    server: server.id,
    project: project ?? 'home',
    branch: '',
    kind: 'run',
    email,
    startedAt: new Date().toISOString(),
    status: 'running',
    exitCode: null,
    lines: [],
  };
  jobs.set(job.id, job);
  aborts.set(job.id, new AbortController());
  // The audit log keeps the command with obvious secrets masked; output is never written to disk.
  const shown = redactLines(text.split('\n')).lines.join('\n').slice(0, 500);
  void audit({ email, verb: 'run-command', server: server.id, project: job.project, ok: true, detail: `job ${job.id}: ${shown}` });
  launch(job, server, command, null);
  return job;
}

/** Stop a running command. Returns false if there is no such running command. */
export function stopRun(jobId: string): boolean {
  const a = aborts.get(jobId);
  if (!a) return false;
  a.abort();
  return true;
}

/** Colour codes and other terminal control sequences, which a plain text panel would show as noise. */
const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g;

function launch(job: DeployJob, server: Server, command: Command, k: string | null): void {
  const { email, project, branch } = job;
  const isRun = job.kind === 'run';
  const signal = aborts.get(job.id)?.signal;
  const started = Date.now();
  const partial: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
  const onData = (chunk: string, kind: 'stdout' | 'stderr') => {
    partial[kind] += chunk;
    const parts = partial[kind].split('\n');
    partial[kind] = parts.pop() ?? '';
    for (const p of parts) pushLine(job, isRun ? p.replace(ANSI_RE, '').replace(/\r$/, '').replace(/^.*\r/, '') : kind === 'stderr' ? `! ${p}` : p);
  };

  void (async () => {
    try {
      const r = await getTransport().exec(server, command, { timeoutMs: isRun ? TIMEOUT_MS + 10_000 : TIMEOUT_MS, onData, signal });
      for (const kind of ['stdout', 'stderr'] as const) if (partial[kind]) pushLine(job, isRun ? partial[kind].replace(ANSI_RE, '') : kind === 'stderr' ? `! ${partial[kind]}` : partial[kind]);
      job.exitCode = r.code;
      job.status = r.code === 0 ? 'succeeded' : 'failed';
      if (signal?.aborted) { job.status = 'failed'; job.error = 'stopped by you'; }
      else if (isRun && r.code === 124) job.error = 'stopped after 15 minutes';
    } catch (e) {
      job.error = e instanceof Error ? e.message : String(e);
      job.status = 'failed';
      pushLine(job, `! ${job.error}`);
    }
    const ms = Date.now() - started;
    job.finishedAt = new Date().toISOString();
    aborts.delete(job.id);
    if (k !== null && locks.get(k) === job.id) locks.delete(k);
    // Audit first, then tell listeners: by the time a client sees "done", the log line exists.
    await audit({
      email, verb: isRun ? 'run-result' : 'deploy-result', server: server.id, project, arg: branch || undefined,
      ok: job.status === 'succeeded', ms,
      detail: job.error ?? `exit ${job.exitCode} · ${job.lines.length} lines`,
    });
    emit(job, { type: 'done', status: job.status, exitCode: job.exitCode, ms, error: job.error });
    listeners.delete(job.id);
    setTimeout(() => jobs.delete(job.id), KEEP_MS).unref?.();
  })();
}

/** Test hook: forget every job and lock. */
export function _resetDeploys(): void {
  jobs.clear();
  locks.clear();
  aborts.clear();
  listeners.clear();
}
