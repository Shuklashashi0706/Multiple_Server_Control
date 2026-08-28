import { describe, expect, it } from 'vitest';
import { parsePm2List } from '@/lib/parse/pm2';
import { parseGitLog, parsePorcelainV2 } from '@/lib/parse/git';
import { parseClaudeSessions } from '@/lib/parse/sessions';

describe('parsePm2List', () => {
  const now = 1_700_000_000_000;
  const jlist = JSON.stringify([
    { pid: 123, name: 'api', pm_id: 0, pm2_env: { status: 'online', pm_uptime: now - 5_000, restart_time: 2, version: '1.0.0', pm_cwd: '/root/home/api' }, monit: { memory: 50_000_000, cpu: 1.5 } },
    { pid: 0, name: 'worker', pm_id: 1, pm2_env: { status: 'stopped', pm_uptime: now - 99_000, restart_time: 0 }, monit: { memory: 0, cpu: 0 } },
  ]);

  it('maps the fields the UI needs, including the working directory', () => {
    const [api, worker] = parsePm2List(jlist, now);
    expect(api).toMatchObject({ id: 0, name: 'api', status: 'online', uptimeMs: 5_000, restarts: 2, memoryBytes: 50_000_000, cpu: 1.5, version: '1.0.0', cwd: '/root/home/api' });
    expect(worker).toMatchObject({ id: 1, name: 'worker', status: 'stopped', uptimeMs: null, cwd: null });
  });

  it('tolerates pm2 preamble noise before the JSON', () => {
    const noisy = `[PM2] Spawning PM2 daemon\n>>>> In-memory PM2 is out-of-date\n${jlist}\n`;
    expect(parsePm2List(noisy, now)).toHaveLength(2);
  });

  it('throws on output with no JSON array', () => {
    expect(() => parsePm2List('denied', now)).toThrow();
  });
});

describe('parsePorcelainV2', () => {
  it('reads branch, ahead/behind and dirty count', () => {
    const out = [
      '# branch.oid 9f1c2e7d4b8a5f6e3c1d2b4a6e8f0c2d4b6a8e0f',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 .M N... 100644 100644 100644 abc abc src/a.ts',
      '2 R. N... 100644 100644 100644 abc abc R100 new.ts\told.ts',
      'u UU N... 100644 100644 100644 100644 abc abc abc conflict.ts',
      '? untracked.md',
      '! ignored.log',
      '',
    ].join('\n');
    expect(parsePorcelainV2(out)).toEqual({ branch: 'main', detached: false, oid: '9f1c2e7d4b8a5f6e3c1d2b4a6e8f0c2d4b6a8e0f', upstream: 'origin/main', ahead: 2, behind: 1, dirty: 4 });
  });

  it('handles detached HEAD and no upstream', () => {
    const out = '# branch.oid abc\n# branch.head (detached)\n';
    expect(parsePorcelainV2(out)).toMatchObject({ branch: null, detached: true, upstream: null, ahead: 0, behind: 0, dirty: 0 });
  });
});

describe('parseGitLog', () => {
  it('splits the \\x1f format and converts epoch seconds', () => {
    const line = ['9f1c2e7d4b8a5f6e3c1d2b4a6e8f0c2d4b6a8e0f', '9f1c2e7', 'Kushal', '1700000000', 'fix: thing with \x1f in it'].join('\x1f');
    const [c] = parseGitLog(line + '\n');
    expect(c).toEqual({ sha: '9f1c2e7d4b8a5f6e3c1d2b4a6e8f0c2d4b6a8e0f', short: '9f1c2e7', author: 'Kushal', at: '2023-11-14T22:13:20.000Z', subject: 'fix: thing with \x1f in it' });
  });

  it('skips malformed lines', () => {
    expect(parseGitLog('garbage\n\n')).toEqual([]);
  });
});

describe('parseBranches', () => {
  it('strips the origin/ prefix, drops HEAD, marks the checked-out branch', async () => {
    const { parseBranches } = await import('@/lib/parse/branches');
    const out = [
      'origin/main\t1700000000\tKushal\tfix auth redirect',
      'origin/feature/pulse-earnings\t1699000000\tClaude\tearnings per pulse',
      'origin/HEAD\t1700000000\tKushal\tignored',
      '',
    ].join('\n');
    const b = parseBranches(out, 'main');
    expect(b).toHaveLength(2);
    expect(b[0]).toEqual({ name: 'main', at: '2023-11-14T22:13:20.000Z', author: 'Kushal', subject: 'fix auth redirect', current: true });
    expect(b[1]?.name).toBe('feature/pulse-earnings');
    expect(b[1]?.current).toBe(false);
  });

  it('skips malformed lines', async () => {
    const { parseBranches } = await import('@/lib/parse/branches');
    expect(parseBranches('garbage\n\n')).toEqual([]);
  });
});

describe('parseHostInfo', () => {
  it('reads the key=value block and validates the ip', async () => {
    const { parseHostInfo } = await import('@/lib/parse/hostinfo');
    const h = parseHostInfo('hostname=box\nip=65.109.28.34\nos=Ubuntu 24.04 LTS\nkernel=6.8.0\nuptime=up 3 weeks\n');
    expect(h).toEqual({ hostname: 'box', publicIp: '65.109.28.34', os: 'Ubuntu 24.04 LTS', kernel: '6.8.0', uptime: 'up 3 weeks' });
    expect(parseHostInfo('ip=not an ip\n').publicIp).toBeNull();
  });
});

describe('parseClaudeSessions', () => {
  it('validates ids as UUIDs and dates as ISO', () => {
    const good = JSON.stringify([{ id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 't', firstPrompt: 't', lastAt: '2026-08-27T10:00:00.000Z', gitBranch: 'main', turns: 3, bytes: 10 }]);
    expect(parseClaudeSessions(good)).toHaveLength(1);
    const bad = JSON.stringify([{ id: '../x', title: 't', lastAt: '2026-08-27T10:00:00.000Z', turns: 3, bytes: 10 }]);
    expect(() => parseClaudeSessions(bad)).toThrow();
  });

  it('treats empty output as no sessions', () => {
    expect(parseClaudeSessions('\n')).toEqual([]);
  });
});
