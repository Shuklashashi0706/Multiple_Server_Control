// Canned responses so the UI can be developed on a laptop with no servers.
// Enabled with SSH_FAKE=1. Server id "srv-c" is always unreachable, to exercise the error path.

import type { Server } from '../inventory';
import type { Command } from '../protocol';
import { TransportError, type ExecOptions, type ExecResult, type Transport } from './transport';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function pm2List(server: Server): string {
  const now = Date.now();
  const procs = server.projects.map((p, i) => ({
    pid: 1000 + i,
    name: p.pm2,
    pm_id: i,
    pm2_env: {
      status: i === 1 && server.env === 'production' ? 'errored' : 'online',
      pm_uptime: now - (i + 1) * 3_600_000 * 7,
      restart_time: i === 1 ? 14 : 0,
      version: '1.4.2',
      exec_mode: 'fork_mode',
    },
    monit: { memory: 68_000_000 + i * 41_000_000, cpu: i === 0 ? 0.3 : 2.1 },
  }));
  return JSON.stringify(procs);
}

function gitStatus(server: Server, project: string): string {
  const dirty = server.env === 'development' ? '1 .M N... 100644 100644 100644 abc123 abc123 src/index.ts\n? notes.md\n' : '';
  const ab = server.env === 'production' ? '+0 -2' : '+3 -0';
  return `# branch.oid 9f1c2e7d4b8a5f6e3c1d2b4a6e8f0c2d4b6a8e0f\n# branch.head ${server.env === 'production' ? 'main' : 'dev'}\n# branch.upstream origin/${server.env === 'production' ? 'main' : 'dev'}\n# branch.ab ${ab}\n${dirty}`;
}

function gitLog(): string {
  const base = Math.floor(Date.now() / 1000);
  const rows = [
    ['9f1c2e7d4b8a5f6e3c1d2b4a6e8f0c2d4b6a8e0f', '9f1c2e7', 'Kushal', base - 3 * 3600, 'fix auth redirect on expired session'],
    ['1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d', '1a2b3c4', 'Kushal', base - 26 * 3600, 'add pulse export endpoint'],
    ['aa11bb22cc33dd44ee55ff6677889900aabbccdd', 'aa11bb2', 'Claude', base - 2 * 86400, 'refactor campaign stats query'],
    ['0123456789abcdef0123456789abcdef01234567', '0123456', 'Kushal', base - 4 * 86400, 'bump deps'],
    ['fedcba9876543210fedcba9876543210fedcba98', 'fedcba9', 'Kushal', base - 9 * 86400, 'initial ecosystem.config'],
  ];
  return rows.map((r) => r.join('\x1f')).join('\n') + '\n';
}

function sessions(project: string): string {
  const now = Date.now();
  return JSON.stringify([
    { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'Fix the auth redirect loop when the session expires', firstPrompt: 'Fix the auth redirect loop when the session expires', lastAt: new Date(now - 2 * 3600_000).toISOString(), gitBranch: 'main', turns: 58, bytes: 412_000 },
    { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', title: `Add pulse export endpoint to ${project}`, firstPrompt: `Add pulse export endpoint to ${project}`, lastAt: new Date(now - 30 * 3600_000).toISOString(), gitBranch: 'main', turns: 121, bytes: 1_240_000 },
    { id: '9b2d7c1a-5e3f-4a6b-8c9d-0e1f2a3b4c5d', title: 'Investigate memory growth in worker', firstPrompt: 'Investigate memory growth in worker', lastAt: new Date(now - 6 * 86400_000).toISOString(), gitBranch: 'perf/worker-mem', turns: 34, bytes: 260_000 },
  ]);
}

async function fakeDeploy(project: string, branch: string, opts: ExecOptions): Promise<ExecResult> {
  const lines = [
    `== deploy ${project} @ ${branch}`,
    '+ git fetch --all --prune',
    'From github.com:nfthing/' + project,
    ` * branch            ${branch}     -> FETCH_HEAD`,
    `+ git checkout ${branch}`,
    `Already on '${branch}'`,
    '+ git pull --ff-only',
    'Updating 9f1c2e7..1a2b3c4',
    'Fast-forward',
    ' src/index.ts | 12 ++++++------',
    '+ npm ci',
    'added 214 packages in 4s',
    '+ npm run build',
    '  ✓ Compiled successfully',
    `+ pm2 restart ${project}`,
    `[PM2] Applying action restartProcessId on app [${project}]`,
  ];
  let out = '';
  for (const l of lines) {
    await sleep(250 + Math.random() * 350);
    out += l + '\n';
    opts.onData?.(l + '\n', 'stdout');
  }
  if (branch === 'dev') {
    const err = 'npm ERR! Build failed: TypeError: cannot read properties of undefined\n';
    opts.onData?.(err, 'stderr');
    return { stdout: out, stderr: err, code: 1 };
  }
  return { stdout: out, stderr: '', code: 0 };
}

export class FakeTransport implements Transport {
  async exec(server: Server, command: Command, opts: ExecOptions = {}): Promise<ExecResult> {
    await sleep(120 + Math.random() * 200);
    if (server.id === 'srv-c') {
      throw new TransportError(`connect to ${server.host} failed: ETIMEDOUT`, server.id);
    }
    const [verb, project = '', arg = ''] = command.text.split(' ');
    const ok = (stdout: string): ExecResult => ({ stdout, stderr: '', code: 0 });
    if (verb === 'deploy') return fakeDeploy(project, arg, opts);
    switch (verb) {
      case 'pm2-list': return ok(pm2List(server));
      case 'git-status': return ok(gitStatus(server, project));
      case 'git-log': return ok(gitLog());
      case 'claude-sessions': return ok(sessions(project));
      case 'rc-status': return ok(server.id === 'srv-a' && project === 'api' ? 'running\n' : 'stopped\n');
      case 'rc-link': return ok(command.text.includes('pulse') || Math.random() < 0.5
        ? 'https://claude.ai/code?environment=env_01LVjQWgE41PgCjj7h7QJKZx\n'
        : 'https://claude.ai/code/session_013jXUwMt8jUnu9qJxV1qcEF\n');
      case 'rc-start': return ok('started\n');
      case 'rc-stop': return ok('stopped\n');
      case 'git-fetch': return ok('');
      case 'pm2-restart': return ok(`[PM2] Applying action restartProcessId on app [${project}]\n`);
      case 'pm2-logs': return ok('0|api | listening on :4000\n0|api | DATABASE_URL=postgres://u:p@h/db\n');
      case 'deploy': return ok('fake deploy\n');
      default: return { stdout: '', stderr: 'denied\n', code: 1 };
    }
  }
  async close(): Promise<void> {}
}
