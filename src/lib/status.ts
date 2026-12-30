// Three levels of status, each costing only what its screen shows.
//   serverRows()          — home page. Registry only, no network at all.
//   serverProcesses(id)   — one SSH call, when you expand Processes.
//   serverProjects(id)    — two SSH calls per registered project, when you expand Projects.
//   projectDetail(id, p)  — git, branches, commits, Claude sessions for one project page.

import { adapterFor, type RcState } from './adapter';
import { sessionGroups, type SessionGroups } from './groups';
import { activeDeploys } from './deploys';
import { getProject, getServer, serverLabel, servers, type Server } from './inventory';
import type { Commit, GitStatus } from './parse/git';
import type { Branch } from './parse/branches';
import type { ClaudeSession } from './parse/sessions';
import { claudeBlocker, loginExpiryWarning, type ClaudeCheck } from './parse/claude';
import type { Pm2Process } from './parse/pm2';
import { TransportError } from './ssh';

export interface ServerRow {
  id: string;
  label: string;
  publicIp: string | null;
  env: Server['env'];
  projectCount: number;
}

export interface ProcessList {
  reachable: boolean;
  error: string | null;
  processes: Pm2Process[];
  fetchedAt: string;
}

export interface ProjectSummary {
  name: string;
  dir: string;
  branch: string | null;
  ahead: number;
  behind: number;
  dirty: number;
  rc: RcState;
  deployable: boolean;
  deploying: { jobId: string; branch: string; startedAt: string } | null;
  error: string | null;
}

export interface ProjectList {
  projects: ProjectSummary[];
  fetchedAt: string;
}

export interface ProjectDetail {
  server: string;
  serverLabel: string;
  env: Server['env'];
  name: string;
  dir: string;
  git: GitStatus | null;
  commits: Commit[];
  branches: Branch[];
  sessions: ClaudeSession[];
  rc: RcState;
  claude: ClaudeCheck | null;
  /** Groups made in VS Code for this folder, if any were sent. */
  sessionGroups: SessionGroups | null;
  /** One sentence saying what to do, when Remote Control cannot work here. */
  claudeBlocker: string | null;
  /** Set when the server's Claude sign-in has ended or is about to. */
  claudeLoginWarning: string | null;
  deployBranches: string[];
  deploying: { jobId: string; branch: string; startedAt: string } | null;
  processes: Pm2Process[];
  /** True when pm2 could not be asked, so an empty list does not mean "nothing running". */
  processesError: boolean;
  errors: string[];
  fetchedAt: string;
}

function describe(e: unknown): string {
  if (e instanceof TransportError) return e.message;
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

/** Home page. Pure registry read — no SSH, nothing that can hang. */
export function serverRows(): ServerRow[] {
  return servers().map((s) => ({
    id: s.id,
    label: serverLabel(s),
    publicIp: s.publicIp ?? null,
    env: s.env,
    projectCount: s.projects.length,
  }));
}

const MAX_AGE_MS = 10_000;
const procCache = new Map<string, { at: number; data: ProcessList }>();

export async function serverProcesses(id: string, opts: { maxAgeMs?: number } = {}): Promise<ProcessList | null> {
  const server = getServer(id);
  if (!server) return null;
  const hit = procCache.get(id);
  if (hit && Date.now() - hit.at < (opts.maxAgeMs ?? MAX_AGE_MS)) return hit.data;
  let data: ProcessList;
  try {
    const processes = await adapterFor(server).listProcesses();
    data = { reachable: true, error: null, processes, fetchedAt: new Date().toISOString() };
  } catch (e) {
    data = { reachable: false, error: describe(e), processes: [], fetchedAt: new Date().toISOString() };
  }
  procCache.set(id, { at: Date.now(), data });
  return data;
}

export async function serverProjects(id: string): Promise<ProjectList | null> {
  const server = getServer(id);
  if (!server) return null;
  const a = adapterFor(server);
  const active = activeDeploys();
  const projects = await Promise.all(
    server.projects.map(async (p): Promise<ProjectSummary> => {
      const [git, rc] = await Promise.allSettled([a.gitStatus(p.name), a.rcStatus(p.name)]);
      const errors: string[] = [];
      const g = git.status === 'fulfilled' ? git.value : (errors.push(describe(git.reason)), null);
      const r: RcState = rc.status === 'fulfilled' ? rc.value : (errors.push(describe(rc.reason)), 'unknown');
      return {
        name: p.name,
        dir: p.dir,
        branch: g?.detached ? null : g?.branch ?? null,
        ahead: g?.ahead ?? 0,
        behind: g?.behind ?? 0,
        dirty: g?.dirty ?? 0,
        rc: r,
        deployable: p.deployBranches.length > 0,
        deploying: active[`${server.id}/${p.name}`] ?? null,
        error: errors[0] ?? null,
      };
    }),
  );
  return { projects, fetchedAt: new Date().toISOString() };
}

export async function projectDetail(serverId: string, projectName: string): Promise<ProjectDetail | null> {
  const server = getServer(serverId);
  const project = server && getProject(server, projectName);
  if (!server || !project) return null;
  const a = adapterFor(server);

  const [git, commits, sessions, rc, processes, claude] = await Promise.allSettled([
    a.gitStatus(project.name),
    a.gitLog(project.name),
    a.claudeSessions(project.name),
    a.rcStatus(project.name),
    a.listProcesses(),
    a.claudeCheck(project.name),
  ]);

  const errors: string[] = [];
  const pick = <T,>(r: PromiseSettledResult<T>, fallback: T): T => {
    if (r.status === 'fulfilled') return r.value;
    errors.push(describe(r.reason));
    return fallback;
  };

  const g = pick(git, null as GitStatus | null);
  // Branches need the current branch in order to mark it, so this one runs after git-status.
  let branches: Branch[] = [];
  try {
    branches = await a.gitBranches(project.name, g?.branch ?? null);
  } catch (e) {
    errors.push(describe(e));
  }

  const listed = pick(sessions, []);
  const all = pick(processes, [] as Pm2Process[]);
  const mine = all.filter((p) => p.cwd === project.dir || (p.cwd ?? '').startsWith(`${project.dir}/`));

  return {
    server: server.id,
    serverLabel: serverLabel(server),
    env: server.env,
    name: project.name,
    dir: project.dir,
    git: g,
    commits: pick(commits, []),
    branches,
    sessions: listed,
    sessionGroups: await sessionGroups(project.dir, listed.map((s) => s.id)),
    rc: pick(rc, 'unknown' as RcState),
    claude: claude.status === 'fulfilled' ? claude.value : null,
    claudeBlocker: claude.status === 'fulfilled' ? claudeBlocker(claude.value, project.dir) : null,
    claudeLoginWarning: claude.status === 'fulfilled' ? loginExpiryWarning(claude.value) : null,
    deployBranches: project.deployBranches,
    deploying: activeDeploys()[`${server.id}/${project.name}`] ?? null,
    processes: mine,
    processesError: processes.status === 'rejected',
    errors,
    fetchedAt: new Date().toISOString(),
  };
}

export interface RunningSession {
  server: string;
  serverLabel: string;
  env: Server['env'];
  project: string;
  dir: string;
}

export interface RunningSessions {
  sessions: RunningSession[];
  /** Servers that could not be asked, so an empty list is never mistaken for "nothing running". */
  unreachable: { server: string; error: string }[];
  fetchedAt: string;
}

/**
 * Every project across every server with a Claude Remote Control session running, so they can be
 * stopped from one place instead of visiting each project. One rc-status per registered project.
 */
export async function runningSessions(): Promise<RunningSessions> {
  const sessions: RunningSession[] = [];
  const unreachable: { server: string; error: string }[] = [];

  await Promise.all(
    servers().map(async (s) => {
      const a = adapterFor(s);
      const results = await Promise.allSettled(s.projects.map((p) => a.rcStatus(p.name)));
      results.forEach((r, i) => {
        const p = s.projects[i];
        if (!p) return;
        if (r.status === 'rejected') {
          // Report the server once, not once per project.
          if (!unreachable.some((u) => u.server === s.id)) unreachable.push({ server: s.id, error: describe(r.reason) });
          return;
        }
        if (r.value === 'running') {
          sessions.push({ server: s.id, serverLabel: serverLabel(s), env: s.env, project: p.name, dir: p.dir });
        }
      });
    }),
  );

  sessions.sort((a, b) => a.server.localeCompare(b.server) || a.project.localeCompare(b.project));
  return { sessions, unreachable, fetchedAt: new Date().toISOString() };
}

/** Test hook. */
export function _clearStatusCache(): void {
  procCache.clear();
}
