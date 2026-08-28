import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sc-inv-'));
  process.env.DATA_DIR = dir;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FP = 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const base = {
  version: 1 as const,
  servers: [
    {
      id: 'srv-a', host: 'localhost', user: 'root', env: 'production' as const, hostKeyFingerprint: FP,
      projects: [{ name: 'api', dir: '/root/home/api', deployBranches: ['main'] }],
    },
  ],
};

describe('registry schema', () => {
  it('rejects shell metacharacters and traversal in anything that reaches a command', async () => {
    const { parseRegistry } = await import('@/lib/inventory');
    const bad = (project: Record<string, unknown>) => ({
      ...base,
      servers: [{ ...base.servers[0], projects: [{ ...base.servers[0]!.projects[0], ...project }] }],
    });
    expect(() => parseRegistry(bad({ name: 'a;b' }))).toThrow();
    expect(() => parseRegistry(bad({ dir: '/root/home/a b' }))).toThrow();
    expect(() => parseRegistry(bad({ dir: '/root/home/../../etc' }))).toThrow();
    expect(() => parseRegistry(bad({ dir: 'relative/path' }))).toThrow();
    expect(() => parseRegistry(bad({ dir: '/root/home/api/' }))).toThrow();
    expect(() => parseRegistry(bad({ deployBranches: ['main`id`'] }))).toThrow();
    expect(() => parseRegistry({ ...base, servers: [{ ...base.servers[0], user: 'r$oot' }] })).toThrow();
    expect(() => parseRegistry({ ...base, servers: [{ ...base.servers[0], hostKeyFingerprint: 'SHA256:...' }] })).toThrow();
  });

  it('rejects duplicate server ids, project names and directories', async () => {
    const { parseRegistry } = await import('@/lib/inventory');
    expect(() => parseRegistry({ ...base, servers: [base.servers[0]!, base.servers[0]!] })).toThrow(/duplicate server id/);
    const p = base.servers[0]!.projects[0]!;
    expect(() => parseRegistry({ ...base, servers: [{ ...base.servers[0], projects: [p, p] }] })).toThrow(/duplicate project/);
    expect(() => parseRegistry({ ...base, servers: [{ ...base.servers[0], projects: [p, { ...p, name: 'other' }] }] })).toThrow(/duplicate directory/);
  });

  it('defaults port to 22 and deployBranches to empty', async () => {
    const { parseRegistry } = await import('@/lib/inventory');
    const r = parseRegistry({ ...base, servers: [{ ...base.servers[0], projects: [{ name: 'x', dir: '/srv/x' }] }] });
    expect(r.servers[0]?.port).toBe(22);
    expect(r.servers[0]?.projects[0]?.deployBranches).toEqual([]);
  });
});

describe('registry file', () => {
  it('seeds from servers.config.ts, then reads and writes the JSON file', async () => {
    const { registry, saveRegistry, getServer, _clearRegistryCache } = await import('@/lib/inventory');
    const seeded = registry();
    expect(seeded.servers.length).toBeGreaterThan(0);
    const file = join(dir, 'inventory.json');
    expect(JSON.parse(readFileSync(file, 'utf8')).servers.length).toBe(seeded.servers.length);

    saveRegistry(base);
    expect(getServer('srv-a')?.projects[0]?.dir).toBe('/root/home/api');

    // An edit made outside the process is picked up.
    writeFileSync(file, JSON.stringify({ ...base, servers: [{ ...base.servers[0], label: 'edited' }] }, null, 2));
    _clearRegistryCache();
    expect(getServer('srv-a')?.label).toBe('edited');
  });

  it('refuses to write an invalid registry', async () => {
    const { saveRegistry, getServer } = await import('@/lib/inventory');
    expect(() => saveRegistry({ ...base, servers: [{ ...base.servers[0], user: 'bad$user' }] } as never)).toThrow();
    expect(getServer('srv-a')).toBeDefined(); // previous good value survives
  });
});
