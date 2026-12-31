// Canned responses so the UI can be developed on a laptop with no servers.
// Enabled with SSH_FAKE=1. Server id "srv-down" is always unreachable, to exercise the error path.

import type { Server } from '../inventory';
import type { Command } from '../protocol';
import { createHash } from 'node:crypto';
import { TransportError, type ExecOptions, type ExecResult, type StreamOptions, type Transport } from './transport';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * pm2 process names deliberately DIFFER from project names, exactly as they do on the real servers
 * (project `feed-apis` runs a process called `my-flask-app`). Making them identical here once hid a
 * real bug where a project name was passed where a process name was expected.
 */
const PM2_NAMES: Record<string, string[]> = {
  'feed-apis': ['my-flask-app'],
  'img-eval-ai-agent': ['imgeval-master-prod'],
  'pulse-dashboard': ['pulse-dashboard', 'pulse-junk', 'ex'],
};

function pm2List(server: Server): string {
  const now = Date.now();
  const procs: unknown[] = [];
  let id = 0;
  for (const p of server.projects) {
    for (const name of PM2_NAMES[p.name] ?? [p.name]) {
      procs.push({
        pid: 1000 + id,
        name,
        pm_id: id,
        pm2_env: {
          status: name.endsWith('-junk') ? 'stopped' : id === 1 ? 'errored' : 'online',
          pm_uptime: now - (id + 1) * 3_600_000 * 7,
          restart_time: id === 1 ? 14 : 0,
          version: '1.4.2',
          exec_mode: 'fork_mode',
          pm_cwd: p.dir,
        },
        monit: { memory: 68_000_000 + id * 41_000_000, cpu: id === 0 ? 0.3 : 2.1 },
      });
      id++;
    }
  }
  // Processes that belong to no registered project, like a real shared box.
  procs.push({
    pid: 2001, name: 'pm2-logrotate', pm_id: 90,
    pm2_env: { status: 'online', pm_uptime: now - 86_400_000, restart_time: 0, version: '2.7.0', exec_mode: 'fork_mode', pm_cwd: '/root/.pm2/modules/pm2-logrotate' },
    monit: { memory: 41_000_000, cpu: 0 },
  });
  procs.push({
    pid: 2002, name: 'frontend_test_feed_recc', pm_id: 91,
    pm2_env: { status: 'online', pm_uptime: now - 400_000_000, restart_time: 3, version: '0.1.0', exec_mode: 'fork_mode', pm_cwd: '/root/home/feed_recc_frontend_test' },
    monit: { memory: 52_000_000, cpu: 0.1 },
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

const renamed = new Map<string, string>();
/** Files "copied" in demo mode: "<server>:<path>" -> size. */
const fakeFiles = new Map<string, number>();
let fakeLoggedIn = false;

function sessions(dir: string): string {
  const now = Date.now();
  const label = dir.split('/').pop() ?? 'project';
  return JSON.stringify([
    { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'Fix the auth redirect loop when the session expires', firstPrompt: 'Fix the auth redirect loop', lastAt: new Date(now - 2 * 3600_000).toISOString(), gitBranch: 'main', turns: 58, bytes: 412_000 },
    { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', title: `Add pulse export endpoint to ${label}`, firstPrompt: `Add pulse export endpoint to ${label}`, lastAt: new Date(now - 30 * 3600_000).toISOString(), gitBranch: 'main', turns: 121, bytes: 1_240_000 },
    { id: '9b2d7c1a-5e3f-4a6b-8c9d-0e1f2a3b4c5d', title: 'Investigate memory growth in the worker', firstPrompt: 'Investigate memory growth', lastAt: new Date(now - 6 * 86400_000).toISOString(), gitBranch: 'perf/worker-mem', turns: 34, bytes: 260_000 },
  ].map((s) => ({ ...s, title: renamed.get(dir + s.id) ?? s.title })));
}

/** Different shape per process, mirroring what the real servers actually print. */
function fakeLog(name: string): string[] {
  if (name.startsWith('imgeval')) {
    return Array.from({ length: 6 }, (_, i) =>
      `{"ts": "2026-08-28T09:5${i}:19.613217+00:00", "event": "master_tick", "spawned": 0, "reaped": ${i % 2}}`);
  }
  if (name === 'my-flask-app') {
    return [
      '[2026-08-28 09:41:02 +0000] [1042] [INFO] Starting gunicorn 21.2.0',
      '  File "/root/home/feed_apis/.venv/lib/python3.12/site-packages/gunicorn/sock.py", line 185, in create_sockets',
      "    raise ValueError('certfile \"%s\" does not exist' % conf.certfile)",
      'ValueError: certfile "/etc/letsencrypt/live/fktr.nfthing.com/cert.pem" does not exist',
      'DATABASE_URL=postgres://app:s3cr3t@db.internal:5432/prod',
    ];
  }
  if (name === 'pm2-logrotate') {
    return ['2026-08-28T00:00:00.001Z rotating /root/.pm2/logs/*.log', '2026-08-28T00:00:00.410Z done, 4 files rotated'];
  }
  return [
    `2026-08-28T09:00:01.120Z ${name} listening on :4000`,
    '2026-08-28T09:00:01.121Z env loaded: REDIS_URL=redis://cache:6379 STRIPE_SECRET_KEY=sk_live_51HqABCDEFGHIJKLMNOP',
    '2026-08-28T09:00:02.004Z GET /health 200 3ms',
    '2026-08-28T09:00:06.010Z Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    `2026-08-28T09:00:12.902Z warn: slow query 1203ms in ${name}`,
  ];
}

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
      case 'list-folders': {
        const now = Math.floor(Date.now() / 1000);
        const extra = ['feed_apis_demo', 'graph_db', 'membrane_frontend'].map((n) => `/root/home/${n}`);
        return ok([...server.projects.map((p) => p.dir), ...extra].map((d, i) => `${now - i * 86400}.5\t${d}`).join('\n') + '\n');
      }
      case 'pm2-list': return ok(pm2List(server));
      case 'pm2-restart': return ok(`[PM2] Applying action restartProcessId on app [${arg1}]\n`);
      case 'pm2-logs': return ok(fakeLog(arg1).join('\n') + '\n');
      case 'pm2-tail': return fakeTail(opts);
      case 'git-status': return ok(gitStatus(server, arg1));
      case 'git-log': return ok(gitLog());
      case 'git-branches': return ok(branches());
      case 'git-fetch': return ok('');
      case 'git-pull':
        return arg1.includes('pulse_mgmt_dashboard') && !arg1.endsWith('_prod')
          ? { stdout: '', stderr: 'error: Your local changes to the following files would be overwritten by merge:\n\tsrc/index.ts\n', code: 1 }
          : ok('Updating 9f1c2e7..1a2b3c4\nFast-forward\n src/index.ts | 12 ++++++------\n== main now at 1a2b3c4\n');
      case 'git-checkout':
        return arg2 === 'feature/jsonl-export'
          ? { stdout: '', stderr: "error: Your local changes to 'src/index.ts' would be overwritten by checkout.\n", code: 1 }
          : ok(`Switched to branch '${arg2}'\n== now on ${arg2} at 1a2b3c4\n`);
      case 'claude-sessions': return ok(sessions(arg1));
      case 'claude-check':
        // srv-b pretends to be logged out so the login flow can be exercised without a real server.
        return ok(JSON.stringify({
          installed: true, version: '2.1.251 (Claude Code)',
          loggedIn: server.id !== 'srv-b', authMethod: server.id !== 'srv-b' ? 'claudeai' : 'none',
          trusted: !arg1.includes('ads_dashboard'),
          email: server.id === 'srv-b' ? null : 'you@example.com',
          plan: server.id === 'srv-b' ? null : 'max',
          remoteControl: server.id !== 'odysee',
          remoteControlError: server.id === 'odysee'
            ? 'Error: Your organization requires Trusted Devices for Remote Control, but this device is not enrolled. Please run /login in Claude Code to enroll this device.'
            : null,
        }));
      case 'claude-rename': {
        const title = Buffer.from(command.text.split(' ')[3] ?? '', 'base64').toString('utf8');
        renamed.set(arg1 + arg2, title);
        return ok(`${title}\n`);
      }
      case 'claude-auth':
        return ok(JSON.stringify(server.id === 'srv-b' && !fakeLoggedIn ? { loggedIn: false } : { loggedIn: true, email: 'you@example.com', loginExpiresAt: new Date(Date.now() + 20 * 86400_000).toISOString() }));
      case 'file-list': {
        const { path } = JSON.parse(Buffer.from(arg2, 'base64').toString('utf8')) as { path: string };
        const at = Math.floor(Date.now() / 1000);
        const made = [...fakeFiles].filter(([k]) => k.startsWith(`${server.id}:${arg1}/${path ? `${path}/` : ''}`)).map(([k, v]) => ({ name: k.split('/').pop()!, dir: false, bytes: v, at }));
        return ok(JSON.stringify(path
          ? { entries: [{ name: 'feed-api-guide-with-a-really-long-file-name-2026-12-31.md', dir: false, bytes: 18_400, at }, ...made], more: 0, recent: [] }
          : {
              entries: [{ name: 'docs', dir: true, bytes: null, at }, { name: 'src', dir: true, bytes: null, at }, { name: 'README.md', dir: false, bytes: 4100, at: at - 86400 }, ...made],
              more: 0,
              recent: [{ name: 'docs/feed-api-guide-with-a-really-long-file-name-2026-12-31.md', dir: false, bytes: 18_400, at }, { name: 'README.md', dir: false, bytes: 4100, at: at - 86400 }],
            }));
      }
      case 'claude-login-start':
        return ok('https://claude.com/cai/oauth/authorize?code=true&client_id=fake&state=fake\n');
      case 'claude-login-code':
        fakeLoggedIn = arg1.length >= 20;
        return ok(JSON.stringify({ loggedIn: arg1.length >= 20, authMethod: arg1.length >= 20 ? 'claudeai' : 'none' }));
      case 'claude-login-cancel': return ok('cancelled\n');
      case 'rc-diagnose':
        return ok(['(the tmux session exited)', 'Your version of Claude Code is too old for Remote Control.'].join('\n') + '\n');
      case 'rc-status': return ok(arg1.includes('pulse_mgmt_dashboard') && !arg1.endsWith('_prod') ? 'running\n' : 'stopped\n');
      case 'rc-start': return ok('started\n');
      case 'rc-stop': return ok('stopped\n');
      case 'rc-link':
        return ok(arg1.includes('pulse')
          ? 'https://claude.ai/code?environment=env_01LVjQWgE41PgCjj7h7QJKZx\n'
          : 'https://claude.ai/code/session_013jXUwMt8jUnu9qJxV1qcEF\n');
      case 'deploy-branches': return ok((project?.deployBranches ?? []).join('\n') + '\n');
      case 'run-command': {
        const text = Buffer.from(arg1, 'base64').toString('utf8');
        const say = (s: string) => opts.onData?.(s, 'stdout');
        say(`(demo) would run in ${arg2}:\n${text}\n`);
        if (text.includes('sleep')) while (!opts.signal?.aborted) await sleep(50);
        return { stdout: '', stderr: '', code: text.includes('false') ? 1 : 0 };
      }
      case 'deploy': return fakeDeploy(arg1, arg2, opts);
      default: return { stdout: '', stderr: 'denied\n', code: 1 };
    }
  }
  async stream(server: Server, command: Command, { input, output }: StreamOptions = {}): Promise<ExecResult> {
    const [verb, arg1 = '', arg2 = ''] = command.text.split(' ');
    await sleep(400);
    if (server.id === 'srv-down') throw new TransportError(`connect to ${server.host} failed: ETIMEDOUT`, server.id);
    const arg = arg2 ? (JSON.parse(Buffer.from(arg2, 'base64').toString('utf8')) as { path?: string; name?: string; folder?: string; bytes?: number; ifExists?: string }) : {};
    if (verb === 'file-send' && output) {
      const name = (arg.path || arg1).split('/').pop()!;
      const body = Buffer.from(`# ${name}\n${'demo content\n'.repeat(1400)}`);
      await new Promise<void>((done) => output.end(body, () => done()));
      const kind = name.includes('.') ? 'file' : 'folder';
      const report = { kind, name, rawBytes: body.length, bytes: body.length, files: kind === 'file' ? 1 : 12, skipped: kind === 'file' ? [] : ['.env'], sha256: createHash('sha256').update(body).digest('hex'), entries: kind === 'folder' ? ['a.md', 'sub/', 'sub/b.md'] : undefined };
      return { stdout: '', stderr: `\nSHARE ${JSON.stringify(report)}\n`, code: 0 };
    }
    if (verb === 'file-receive' && input) {
      for await (const _ of input) { /* read it all, like a server would */ }
      const at = (n: string) => `${server.id}:${arg1}/${arg.folder ? `${arg.folder}/` : ''}${n}`;
      let name = arg.name!;
      if (fakeFiles.has(at(name)) && arg.ifExists === 'both') name = name.replace(/(\.[^.]*)?$/, '-2$1');
      else if (fakeFiles.has(at(name)) && arg.ifExists !== 'replace') return { stdout: '', stderr: `there is already something called ${name} here\n`, code: 17 };
      fakeFiles.set(at(name), arg.bytes ?? 0);
      return { stdout: JSON.stringify({ name, path: at(name).slice(server.id.length + 1) }), stderr: '', code: 0 };
    }
    return { stdout: '', stderr: 'denied\n', code: 1 };
  }
  async close(): Promise<void> {}
}
