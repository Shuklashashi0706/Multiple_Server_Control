// Deploy jobs: one per project at a time, output buffered so a phone can reconnect mid-run.

import { randomBytes } from 'node:crypto';
import type { Server } from './inventory';
import { cmd } from './protocol';
import { getTransport } from './ssh';
import { audit } from './audit';

export type DeployStatus = 'running' | 'succeeded' | 'failed';

export interface DeployJob {
  id: string;
  server: string;
  project: string;
  branch: string;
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

const jobs = new Map<string, DeployJob>();
const locks = new Map<string, string>(); // `${server}/${project}` -> jobId
const listeners = new Map<string, Set<(e: DeployEvent) => void>>();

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
    email,
    startedAt: new Date().toISOString(),
    status: 'running',
    exitCode: null,
    lines: [],
  };
  jobs.set(job.id, job);
  locks.set(k, job.id);
  void audit({ email, verb: 'deploy', server: server.id, project, arg: branch, ok: true, detail: `started job ${job.id}` });

  const started = Date.now();
  const partial: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
  const onData = (chunk: string, kind: 'stdout' | 'stderr') => {
    partial[kind] += chunk;
    const parts = partial[kind].split('\n');
    partial[kind] = parts.pop() ?? '';
    for (const p of parts) pushLine(job, kind === 'stderr' ? `! ${p}` : p);
  };

  void (async () => {
    try {
      const r = await getTransport().exec(server, command, { timeoutMs: TIMEOUT_MS, onData });
      for (const kind of ['stdout', 'stderr'] as const) if (partial[kind]) pushLine(job, kind === 'stderr' ? `! ${partial[kind]}` : partial[kind]);
      job.exitCode = r.code;
      job.status = r.code === 0 ? 'succeeded' : 'failed';
    } catch (e) {
      job.error = e instanceof Error ? e.message : String(e);
      job.status = 'failed';
      pushLine(job, `! ${job.error}`);
    }
    const ms = Date.now() - started;
    job.finishedAt = new Date().toISOString();
    if (locks.get(k) === job.id) locks.delete(k);
    // Audit first, then tell listeners: by the time a client sees "done", the log line exists.
    await audit({
      email, verb: 'deploy-result', server: server.id, project, arg: branch,
      ok: job.status === 'succeeded', ms,
      detail: job.error ?? `exit ${job.exitCode} · ${job.lines.length} lines`,
    });
    emit(job, { type: 'done', status: job.status, exitCode: job.exitCode, ms, error: job.error });
    listeners.delete(job.id);
    setTimeout(() => jobs.delete(job.id), KEEP_MS).unref?.();
  })();

  return job;
}

/** Test hook: forget every job and lock. */
export function _resetDeploys(): void {
  jobs.clear();
  locks.clear();
  listeners.clear();
}
