import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRegistry } from '@/lib/inventory';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sc-deploy-'));
  process.env.DATA_DIR = dir;
  process.env.SSH_FAKE = '1';
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FP = 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const [srv] = parseRegistry({
  version: 1,
  servers: [{
    id: 'srv-t', host: 'h', user: 'u', env: 'staging', hostKeyFingerprint: FP,
    projects: [{ name: 'api', dir: '/root/home/api', deployBranches: ['main', 'dev'] }],
  }],
}).servers;
if (!srv) throw new Error('fixture');

function waitDone(subscribe: (id: string, cb: (e: { type: string }) => void) => () => void, id: string): Promise<unknown> {
  return new Promise((resolve) => { const off = subscribe(id, (e) => { if (e.type === 'done') { off(); resolve(e); } }); });
}

describe('deploy jobs', () => {
  it('streams lines, finishes with exit 0, releases the lock and audits the result', async () => {
    const d = await import('@/lib/deploys');
    d._resetDeploys();
    const job = d.startDeploy('a@b.c', srv, 'api', 'main');
    expect(job.status).toBe('running');
    expect(d.activeDeploys()['srv-t/api']?.jobId).toBe(job.id);
    expect(() => d.startDeploy('a@b.c', srv, 'api', 'main')).toThrow(d.DeployBusyError);

    const seen: number[] = [];
    const off = d.subscribe(job.id, (e) => { if (e.type === 'line') seen.push(e.index); });
    const done = (await waitDone(d.subscribe, job.id)) as { status: string; exitCode: number };
    off();
    expect(done).toMatchObject({ status: 'succeeded', exitCode: 0 });
    expect(job.lines.length).toBeGreaterThan(5);
    expect(job.lines.some((l) => l.includes('code-only deploy'))).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    expect(d.activeDeploys()['srv-t/api']).toBeUndefined();

    const { readAudit } = await import('@/lib/audit');
    const events = await readAudit(5);
    expect(events[0]).toMatchObject({ verb: 'deploy-result', ok: true, project: 'api', arg: 'main' });
    expect(events[1]).toMatchObject({ verb: 'deploy', ok: true });
  }, 20_000);

  it('marks a non-zero exit as failed and keeps stderr lines', async () => {
    const d = await import('@/lib/deploys');
    d._resetDeploys();
    const job = d.startDeploy('a@b.c', srv, 'api', 'dev');
    const done = (await waitDone(d.subscribe, job.id)) as { status: string; exitCode: number };
    expect(done).toMatchObject({ status: 'failed', exitCode: 1 });
    expect(job.lines.some((l) => l.startsWith('! npm ERR!'))).toBe(true);
  }, 20_000);

  it('refuses a branch outside the allowlist before anything runs', async () => {
    const d = await import('@/lib/deploys');
    d._resetDeploys();
    expect(() => d.startDeploy('a@b.c', srv, 'api', 'main; id')).toThrow();
    expect(() => d.startDeploy('a@b.c', srv, 'api', 'release')).toThrow();
    expect(Object.keys(d.activeDeploys())).toHaveLength(0);
  });
});
