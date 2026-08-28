// Canned responses so the UI can be developed on a laptop with no servers.
// Enabled with SSH_FAKE=1. Server id "srv-down" is always unreachable, to exercise the error path.

import type { Server } from '../inventory';
import type { Command } from '../protocol';
import { TransportError, type ExecOptions, type ExecResult, type Transport } from './transport';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function pm2List(server: Server): string {
  const now = Date.now();
  const procs = server.projects.flatMap((p, i) => {
    const base = {
      pid: 1000 + i,
      pm2_env: {
        status: i === 1 ? 'errored' : 'online',
        pm_uptime: now - (i + 1) * 3_600_000 * 7,
        restart_time: i === 1 ? 14 : 0,
        version: '1.4.2',
        exec_mode: 'fork_mode',
        pm_cwd: p.dir,
      },
      monit: { memory: 68_000_000 + i * 41_000_000, cpu: i === 0 ? 0.3 : 2.1 },
    };
    return [{ ...base, name: p.name, pm_id: i }];
  });
  // A couple of processes that belong to no registered project, like a real shared box.
  procs.push({
    pid: 2001, name: 'pm2-logrotate', pm_id: 90,
    pm2_env: { status: 'online', pm_uptime: now - 86_400_000, restart_time: 0, version: '2.7.0', exec_mode: 'fork_mode', pm_cwd: '/root/.pm2/modules/pm2-logrotate' },
    monit: { memory: 41_000_000, cpu: 0 },
  });
  procs.push({
    pid: 2002, name: 'legacy-worker', pm_id: 91,
    pm2_env: { status: 'stopped', pm_uptime: now - 400_000_000, restart_time: 3, version: '0.1.0', exec_mode: 'fork_mode', pm_cwd: '/root/home/legacy' },
    monit: { memory: 0, cpu: 0 },
  });
  return JSON.stringify(procs);
}

function gitStatus(server: Server, dir: string): string {
  const dirty = dir.includes('pulse') ? '1 .M N... 100644 100644 100644 abc123 abc123 src/index.ts\n? notes.md\n' : '';
  const branch = dir.endsWith('_prod') ? 'main' : dir.includes('feed_apis') ? 'testmain' : 'dev';
  const ab = server.env === 'production' ? '+0 -2' : '+3 -0';
  return `# branch.oid 9f1c2e7d4b8a5f6e3c1d2b4a6e8f0c2d4b6a8e0f\n# branch.head ${branch}\n# branch.upstream origin/${branch}\n# branch.ab ${ab}\n${dirty}`;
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

function branches(): string {
  const base = Math.floor(Date.now() / 1000);
  const rows: Array<[string, number, string, string]> = [
    ['origin/main', base - 3 * 3600, 'Kushal', 'fix auth redirect on expired session'],
    ['origin/dev', base - 26 * 3600, 'Kushal', 'add pulse export endpoint'],
    ['origin/testmain', base - 3 * 86400, 'Claude', 'wire up the new recommender'],
    ['origin/feature/pulse-earnings', base - 11 * 86400, 'Kushal', 'earnings per pulse'],
    ['origin/feature/jsonl-export', base - 40 * 86400, 'Claude', 'export transcripts as jsonl'],
    ['origin/HEAD', base - 3 * 3600, 'Kushal', 'ignored'],
  ];
  return rows.map((r) => r.join('\t')).join('\n') + '\n';
}

function sessions(dir: string): string {
  const now = Date.now();
  const label = dir.split('/').pop() ?? 'project';
  return JSON.stringify([
    { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'Fix the auth redirect loop when the session expires', firstPrompt: 'Fix the auth redirect loop', lastAt: new Date(now - 2 * 3600_000).toISOString(), gitBranch: 'main', turns: 58, bytes: 412_000 },
    { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', title: `Add pulse export endpoint to ${label}`, firstPrompt: `Add pulse export endpoint to ${label}`, lastAt: new Date(now - 30 * 3600_000).toISOString(), gitBranch: 'main', turns: 121, bytes: 1_240_000 },
    { id: '9b2d7c1a-5e3f-4a6b-8c9d-0e1f2a3b4c5d', title: 'Investigate memory growth in the worker', firstPrompt: 'Investigate memory growth', lastAt: new Date(now - 6 * 86400_000).toISOString(), gitBranch: 'perf/worker-mem', turns: 34, bytes: 260_000 },
  ]);
}

const FAKE_LOG = [
  '2026-08-28T09:00:01.120Z listening on :4000',
  '2026-08-28T09:00:01.121Z env loaded: DATABASE_URL=postgres://app:s3cr3t@db.internal:5432/prod REDIS_URL=redis://cache:6379',
  '2026-08-28T09:00:02.004Z GET /health 200 3ms',
  '2026-08-28T09:00:05.771Z stripe client init STRIPE_SECRET_KEY=sk_live_51HqABCDEFGHIJKLMNOP',
  '2026-08-28T09:00:06.010Z Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
  '2026-08-28T09:00:09.400Z POST /pulses/validate 200 41ms',
  '2026-08-28T09:00:12.902Z warn: slow query 1203ms select * from users where …',
];

async function fakeTail(opts: ExecOptions): Promise<ExecResult> {
  let n = 0;
  while (!opts.signal?.aborted && n < 600) {
    await sleep(900 + Math.random() * 600);
    if (opts.signal?.aborted) break;
    const line = n % 7 === 3
      ? `${new Date().toISOString()} refresh token=tok_${Math.random().toString(36).slice(2)} for user 42\n`
      : `${new Date().toISOString()} GET /api/items/${n} 200 ${Math.floor(Math.random() * 40)}ms\n`;
    opts.onData?.(line, 'stdout');
    n++;
  }
  return { stdout: '', stderr: '', code: null };
}

async function fakeDeploy(dir: string, branch: string, opts: ExecOptions): Promise<ExecResult> {
  const label = dir.split('/').pop() ?? 'project';
  const lines = [
    `== ${label}: no deploy.sh — code-only deploy (fetch, checkout, pull --ff-only, pm2 restart)`,
    '+ git fetch --all --prune',
    `From github.com:NFThing/${label}`,
    ` * branch            ${branch}     -> FETCH_HEAD`,
    `+ git checkout ${branch}`,
    `Already on '${branch}'`,
    '+ git pull --ff-only',
    'Updating 9f1c2e7..1a2b3c4',
    'Fast-forward',
    ' src/index.ts | 12 ++++++------',
    `+ pm2 restart ${label}`,
    `[PM2] Applying action restartProcessId on app [${label}]`,
    '== done: 1a2b3c4 on ' + branch,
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
    if (server.id === 'srv-down') {
      throw new TransportError(`connect to ${server.host} failed: ETIMEDOUT`, server.id);
    }
    const [verb, arg1 = '', arg2 = ''] = command.text.split(' ');
    const ok = (stdout: string): ExecResult => ({ stdout, stderr: '', code: 0 });
    const project = server.projects.find((p) => p.dir === arg1);
    switch (verb) {
      case 'host-info':
        return ok(`hostname=${server.id}\nip=${server.publicIp ?? '203.0.113.9'}\nos=Ubuntu 24.04 LTS\nkernel=6.8.0-generic\nuptime=up 3 weeks\n`);
      case 'pm2-list': return ok(pm2List(server));
      case 'pm2-restart': return ok(`[PM2] Applying action restartProcessId on app [${arg1}]\n`);
      case 'pm2-logs': return ok(FAKE_LOG.join('\n') + '\n');
      case 'pm2-tail': return fakeTail(opts);
      case 'git-status': return ok(gitStatus(server, arg1));
      case 'git-log': return ok(gitLog());
      case 'git-branches': return ok(branches());
      case 'git-fetch': return ok('');
      case 'git-checkout':
        return arg2 === 'feature/jsonl-export'
          ? { stdout: '', stderr: "error: Your local changes to 'src/index.ts' would be overwritten by checkout.\n", code: 1 }
          : ok(`Switched to branch '${arg2}'\n== now on ${arg2} at 1a2b3c4\n`);
      case 'claude-sessions': return ok(sessions(arg1));
      case 'rc-status': return ok(arg1.includes('pulse_mgmt_dashboard') && !arg1.endsWith('_prod') ? 'running\n' : 'stopped\n');
      case 'rc-start': return ok('started\n');
      case 'rc-stop': return ok('stopped\n');
      case 'rc-link':
        return ok(arg1.includes('pulse')
          ? 'https://claude.ai/code?environment=env_01LVjQWgE41PgCjj7h7QJKZx\n'
          : 'https://claude.ai/code/session_013jXUwMt8jUnu9qJxV1qcEF\n');
      case 'deploy-branches': return ok((project?.deployBranches ?? []).join('\n') + '\n');
      case 'deploy': return fakeDeploy(arg1, arg2, opts);
      default: return { stdout: '', stderr: 'denied\n', code: 1 };
    }
  }
  async close(): Promise<void> {}
}
