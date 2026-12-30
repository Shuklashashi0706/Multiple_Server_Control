import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseFolders } from '@/lib/parse/folders';

let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sc-proj-'));
  process.env.DATA_DIR = dir;
  process.env.SSH_FAKE = '1';
  const { saveRegistry } = await import('@/lib/inventory');
  saveRegistry({ version: 1, servers: ['srv-t', 'srv-u'].map((id) => ({
    id, host: 'h', user: 'u', env: 'staging', hostKeyFingerprint: 'SHA256:' + 'A'.repeat(43),
    projects: [{ name: 'api', dir: '/root/home/api', deployBranches: ['main'] }],
  })) });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('folders', () => {
  it('parses the list, newest first, dropping unusable names and repeats', () => {
    const f = parseFolders('100.5\t/root/home/old\n200\t/root/home/new\n300\t/root/home/a b\n300\t/root/../etc\n0\t/root/x\n100\t/root/home/new\njunk\n');
    expect(f.map((x) => x.dir)).toEqual(['/root/home/new', '/root/home/old', '/root/x']);
    expect(f[2]!.changedAt).toBeNull();
  });

  it('makes valid, unused names', async () => {
    const { projectNameFor } = await import('@/lib/projects');
    expect(projectNameFor('/home/x/BSKY_Data.v2', [])).toBe('bsky-data-v2');
    expect(projectNameFor('/home/x/api', ['api', 'api-2'])).toBe('api-3');
    expect(projectNameFor('/home/x/projects', [])).toBe('projects-2');
    expect(projectNameFor('/home/x/___', [])).toBe('project');
    expect(projectNameFor(`/home/${'a'.repeat(100)}`, []).length).toBeLessThanOrEqual(64);
  });

  it('adds only a listed folder, once, and removes it again', async () => {
    const { addProject, listFolders, removeProject } = await import('@/lib/projects');
    const { getServer } = await import('@/lib/inventory');
    const target = '/root/home/feed_apis_demo';
    expect((await listFolders('srv-t')).folders.map((f) => f.dir)).toContain(target);
    await expect(addProject('a@b.c', 'srv-t', '/root/.ssh')).rejects.toThrow(/not in the list/);
    await expect(addProject('a@b.c', 'nope', target)).rejects.toThrow(/unknown server/);

    expect(await addProject('a@b.c', 'srv-t', target)).toEqual({ name: 'feed-apis-demo', dir: target, deployBranches: [] });
    await expect(addProject('a@b.c', 'srv-t', target)).rejects.toThrow(/already added/);
    expect(getServer('srv-t')!.projects.map((p) => p.name)).toEqual(['api', 'feed-apis-demo']);
    expect(getServer('srv-u')!.projects).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, 'inventory.json'), 'utf8')).servers[0].projects).toHaveLength(2);

    await removeProject('a@b.c', 'srv-t', 'feed-apis-demo');
    await expect(removeProject('a@b.c', 'srv-t', 'feed-apis-demo')).rejects.toThrow(/not in the list/);
    expect(getServer('srv-t')!.projects.map((p) => p.name)).toEqual(['api']);
    const log = readFileSync(join(dir, 'audit.jsonl'), 'utf8');
    expect(log).toContain('project-add');
    expect(log).toContain('project-remove');
  });
});
