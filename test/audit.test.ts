import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sc-audit-'));
  process.env.DATA_DIR = dir;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('audit log', () => {
  it('appends JSONL and reads newest first with a limit', async () => {
    const { audit, readAudit } = await import('@/lib/audit');
    expect(await readAudit()).toEqual([]);
    for (let i = 0; i < 5; i++) await audit({ email: 'a@b.c', verb: 'pm2-restart', server: 'srv-a', project: `p${i}`, ok: i % 2 === 0, ms: i });
    const all = await readAudit();
    expect(all.map((e) => e.project)).toEqual(['p4', 'p3', 'p2', 'p1', 'p0']);
    expect(all[0]).toMatchObject({ email: 'a@b.c', verb: 'pm2-restart', ok: true, ms: 4 });
    expect(typeof all[0]?.at).toBe('string');
    expect(await readAudit(2)).toHaveLength(2);
  });

  it('writes JSON atomically and reads it back', async () => {
    const { readJson, writeJsonAtomic, dataPath } = await import('@/lib/data');
    const f = dataPath('x.json');
    expect(await readJson(f, { none: true })).toEqual({ none: true });
    await writeJsonAtomic(f, { a: 1 });
    expect(await readJson(f, null)).toEqual({ a: 1 });
  });
});
