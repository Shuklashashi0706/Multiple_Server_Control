// Three levels of status, each costing only what its screen shows.
//   serverRows()          — home page. Registry only, no network at all.
//   serverProcesses(id)   — one SSH call, when you expand Processes.
//   serverProjects(id)    — two SSH calls per registered project, when you expand Projects.
//   projectDetail(id, p)  — git, branches, commits, Claude sessions for one project page.

import { adapterFor, type RcState } from './adapter';
import { activeDeploys } from './deploys';
import { getProject, getServer, serverLabel, servers, type Server } from './inventory';
import type { Commit, GitStatus } from './parse/git';
import type { Branch } from './parse/branches';
import type { ClaudeSession } from './parse/sessions';
import { claudeBlocker, type ClaudeCheck } from './parse/claude';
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
  /** One sentence saying what to do, when Remote Control cannot work here. */
  claudeBlocker: string | null;
  deployBranches: string[];
  deploying: { jobId: string; branch: string; startedAt: string } | null;
  processes: Pm2Process[];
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
    sessions: pick(sessions, []),
    rc: pick(rc, 'unknown' as RcState),
    claude: claude.status === 'fulfilled' ? claude.value : null,
    claudeBlocker: claude.status === 'fulfilled' ? claudeBlocker(claude.value, project.dir) : null,
    deployBranches: project.deployBranches,
    deploying: activeDeploys()[`${server.id}/${project.name}`] ?? null,
    processes: mine,
    errors,
    fetchedAt: new Date().toISOString(),
  };
}

/** Test hook. */
export function _clearStatusCache(): void {
  procCache.clear();
}
