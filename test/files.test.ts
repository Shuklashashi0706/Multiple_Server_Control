import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job, Place } from '@/lib/files';

let dir: string;
let files: typeof import('@/lib/files');
const me = 'me@example.com';
const from: Place = { server: 'srv-t', project: 'api', path: 'docs/guide.md' };
const to: Place = { server: 'srv-u', project: 'api', path: '' };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sc-files-'));
  process.env.DATA_DIR = dir;
  process.env.SSH_FAKE = '1';
  delete process.env.SHARE_DIR;
  const { saveRegistry } = await import('@/lib/inventory');
  saveRegistry({ version: 1, servers: ['srv-t', 'srv-u', 'srv-down'].map((id) => ({
    id, host: 'h', user: 'u', env: 'staging', hostKeyFingerprint: 'SHA256:' + 'A'.repeat(43),
    projects: [{ name: 'api', dir: '/root/home/api' }],
  })) });
  files = await import('@/lib/files');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(async () => { await files.deleteItems((await files.listItems()).map((i) => i.id), me); });

const ended = (j: Job) => vi.waitFor(() => { expect(j.state).not.toBe('running'); }, { timeout: 8000, interval: 20 });

describe('shared files', () => {
  it('copies repo to repo and keeps nothing behind; a name clash asks first', async () => {
    const a = files.startCopy(from, to, me);
    await ended(a);
    expect(a).toMatchObject({ state: 'done', title: 'guide.md' });
    expect(a.detail).toContain('/root/home/api/guide.md');
    expect(await files.listItems()).toEqual([]);

    const b = files.startCopy(from, to, me);
    await ended(b);
    expect(b.state).toBe('exists');
    expect(await files.listItems()).toHaveLength(1); // held until the user decides
    const c = await files.startDeliver(b.item!, to, 'both', me);
    expect(c.temporary).toBe(true);
    await ended(c);
    expect(c.detail).toContain('guide-2.md');
    expect(await files.listItems()).toEqual([]);
  });

  it('keeps the copy when the other server is down', async () => {
    const j = files.startCopy(from, { ...to, server: 'srv-down' }, me);
    await ended(j);
    expect(j.state).toBe('failed');
    expect(await files.listItems()).toHaveLength(1);
  });

  it('shares for 7 days, gives repeats their own name, and extends', async () => {
    for (let i = 0; i < 2; i++) { const j = files.startShare(from, false, me); await ended(j); expect(j.state).toBe('done'); }
    const items = await files.listItems();
    expect(items.map((i) => i.name).sort()).toEqual(['guide-2.md', 'guide.md']);
    const left = Date.parse(items[0]!.expiresAt) - Date.now();
    expect(left / 86_400_000).toBeCloseTo(7, 2);
    const more = await files.extendItem(items[0]!.id, me);
    expect((Date.parse(more.expiresAt) - Date.now()) / 86_400_000).toBeCloseTo(14, 2);
    await files.sweep(Date.now() + 8 * 86_400_000);
    expect((await files.listItems()).map((i) => i.id)).toEqual([items[0]!.id]);
  });

  it('refuses unknown projects, paths that climb out, secrets and bad names', async () => {
    expect(() => files.startCopy({ ...from, project: 'nope' }, to, me)).toThrow('not in the list');
    const j = files.startCopy({ ...from, path: '../x' }, to, me);
    await ended(j);
    expect(j.state).toBe('failed');
    for (const n of ['.env', '.env.local', 'server.PEM', 'id_rsa', '../x', 'a/b', '.git', '', 'a\nb']) {
      await expect(files.takeUpload(n, Readable.from([Buffer.from('x')]), me)).rejects.toThrow();
    }
    expect(readdirSync(files.shareDir())).toEqual([]);
    expect((await files.takeUpload('Ünï code (1).md', Readable.from([Buffer.from('hello')]), me)).bytes).toBe(5);
  });

  it('leaves nothing behind when what arrives does not match', async () => {
    const { getTransport } = await import('@/lib/ssh');
    const spy = vi.spyOn(getTransport(), 'stream').mockImplementationOnce(async (_s, _c, o) => {
      o!.output!.end(Buffer.from('cut sho'));
      return { stdout: '', stderr: `SHARE ${JSON.stringify({ name: 'a.md', kind: 'file', bytes: 9, rawBytes: 9, sha256: 'a'.repeat(64) })}\n`, code: 0 };
    });
    const j = files.startShare(from, false, me);
    await ended(j);
    spy.mockRestore();
    expect(j).toMatchObject({ state: 'failed', detail: expect.stringContaining('did not match') });
    expect(readdirSync(files.shareDir())).toEqual([]);
  });

  it('will not delete an item while it is being copied', async () => {
    const item = await files.takeUpload('a.txt', Readable.from([Buffer.from('x')]), me);
    const release = files.hold(item.id);
    await expect(files.deleteItems([item.id], me)).rejects.toThrow('being copied');
    release();
    expect(await files.deleteItems([item.id], me)).toBe(1);
  });

  it('lets a server delete only what it shared', async () => {
    const { handle } = await import('@/lib/share-watch');
    const { getServer } = await import('@/lib/inventory');
    const j = files.startShare(from, false, me);
    await ended(j);
    const id = '0'.repeat(16);
    await expect(handle(getServer('srv-u')!, { id, op: 'delete', name: 'guide.md' })).rejects.toThrow('shared by srv-t');
    expect((await handle(getServer('srv-u')!, { id, op: 'list' })).items).toHaveLength(1);
    await handle(getServer('srv-t')!, { id, op: 'delete', name: 'guide.md' });
    expect(await files.listItems()).toEqual([]);
  });
});

describe('Claude sign-in', () => {
  it('fills in the usual account only when that is clear', async () => {
    const { writeJsonAtomic, dataPath } = await import('@/lib/data');
    const { usualAccount } = await import('@/lib/logins');
    expect(await usualAccount('srv-t')).toBeUndefined();
    await writeJsonAtomic(dataPath('claude-accounts.json'), { 'srv-u': 'a@x.com' });
    expect(await usualAccount('srv-t')).toBe('a@x.com');
    await writeJsonAtomic(dataPath('claude-accounts.json'), { 'srv-u': 'a@x.com', 'srv-v': 'b@x.com' });
    expect(await usualAccount('srv-t')).toBeUndefined();
    expect(await usualAccount('srv-v')).toBe('b@x.com');
  });

  it('never reads an unclear answer as signed out', async () => {
    const { parseClaudeAuth } = await import('@/lib/parse/claude');
    expect(parseClaudeAuth('{"loggedIn":false}').loggedIn).toBe(false);
    expect(() => parseClaudeAuth('')).toThrow();
    expect(() => parseClaudeAuth('{}')).toThrow();
  });

  it('opens Claude in the browser that is signed in', async () => {
    const { linkFor } = await import('@/components/ClaudeLogin');
    const url = 'https://claude.com/cai/oauth/authorize?code=true&state=a';
    expect(linkFor('brave', url)).toBe(`brave://open-url?url=${encodeURIComponent(url)}`);
    expect(linkFor('safari', url)).toBe('x-safari-https://claude.com/cai/oauth/authorize?code=true&state=a');
    expect(linkFor('default', url)).toBe(url);
  });
});
