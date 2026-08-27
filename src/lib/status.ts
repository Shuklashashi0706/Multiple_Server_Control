import { inventory, type Project, type Server } from './inventory';
import { cmd } from './protocol';
import { getTransport, TransportError } from './ssh';
import { parsePm2List, type Pm2Process } from './parse/pm2';
import { parseGitLog, parsePorcelainV2, type Commit, type GitStatus } from './parse/git';
import { parseClaudeSessions, type ClaudeSession } from './parse/sessions';
import { activeDeploys } from './deploys';

export type RcState = 'running' | 'stopped' | 'unknown';

export interface ProjectStatus {
  name: string;
  dir: string;
  pm2: string;
  branches: string[];
  git: GitStatus | null;
  commits: Commit[];
  rc: RcState;
  sessions: ClaudeSession[];
  errors: string[];
  /** Set while a deploy is running; never cached (attached on every read). */
  deploying: { jobId: string; branch: string; startedAt: string } | null;
}

export interface ServerStatus {
  id: string;
  host: string;
  env: Server['env'];
  reachable: boolean;
  error: string | null;
  processes: Pm2Process[];
  projects: ProjectStatus[];
  fetchedAt: string;
}

export interface StatusSnapshot {
  servers: ServerStatus[];
  generatedAt: string;
}

const DEFAULT_MAX_AGE_MS = 10_000;

function describe(e: unknown): string {
  if (e instanceof TransportError) return e.message;
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

async function projectStatus(server: Server, p: Project): Promise<ProjectStatus> {
  const t = getTransport();
  const run = <T,>(c: ReturnType<typeof cmd.gitStatus>, parse: (s: string) => T) =>
    t.exec(server, c).then((r) => {
      if (r.code !== 0) throw new Error(`${c.verb} exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`);
      return parse(r.stdout);
    });

  const [git, commits, rc, sessions] = await Promise.allSettled([
    run(cmd.gitStatus(server, p.name), parsePorcelainV2),
    run(cmd.gitLog(server, p.name), parseGitLog),
    run(cmd.rcStatus(server, p.name), (s): RcState => (s.trim() === 'running' ? 'running' : s.trim() === 'stopped' ? 'stopped' : 'unknown')),
    run(cmd.claudeSessions(server, p.name), parseClaudeSessions),
  ]);

  const errors: string[] = [];
  const pick = <T,>(r: PromiseSettledResult<T>, fallback: T): T => {
    if (r.status === 'fulfilled') return r.value;
    errors.push(describe(r.reason));
    return fallback;
  };

  return {
    name: p.name,
    dir: p.dir,
    pm2: p.pm2,
    branches: p.branches,
    git: pick(git, null),
    commits: pick(commits, []),
    rc: pick(rc, 'unknown'),
    sessions: pick(sessions, []),
    errors,
    deploying: null,
  };
}

/** Overlay live deploy state onto a (possibly cached) snapshot. */
function withDeploys(data: StatusSnapshot): StatusSnapshot {
  const active = activeDeploys();
  return {
    ...data,
    servers: data.servers.map((s) => ({
      ...s,
      projects: s.projects.map((p) => ({ ...p, deploying: active[`${s.id}/${p.name}`] ?? null })),
    })),
  };
}

async function serverStatus(server: Server): Promise<ServerStatus> {
  const base = { id: server.id, host: server.host, env: server.env, fetchedAt: new Date().toISOString() };
  const t = getTransport();
  let processes: Pm2Process[];
  try {
    const r = await t.exec(server, cmd.pm2List(server));
    if (r.code !== 0) throw new Error(`pm2-list exited ${r.code}: ${r.stderr.trim()}`);
    processes = parsePm2List(r.stdout);
  } catch (e) {
    // If the first call can't get through, don't hammer the box with four more per project.
    return { ...base, reachable: false, error: describe(e), processes: [], projects: [] };
  }
  const projects = await Promise.all(server.projects.map((p) => projectStatus(server, p)));
  return { ...base, reachable: true, error: null, processes, projects };
}

let cache: { at: number; data: StatusSnapshot } | null = null;
let inflight: Promise<StatusSnapshot> | null = null;

/** Status of every server, fanned out in parallel, cached briefly, single-flight. */
export async function getStatus(opts: { maxAgeMs?: number } = {}): Promise<StatusSnapshot> {
  const maxAge = opts.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  if (cache && Date.now() - cache.at < maxAge) return withDeploys(cache.data);
  if (inflight) return withDeploys(await inflight);
  inflight = (async () => {
    try {
      const servers = await Promise.all(inventory().map(serverStatus));
      const data: StatusSnapshot = { servers, generatedAt: new Date().toISOString() };
      cache = { at: Date.now(), data };
      return data;
    } finally {
      inflight = null;
    }
  })();
  return withDeploys(await inflight);
}
