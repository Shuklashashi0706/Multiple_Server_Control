import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRegistry } from '@/lib/inventory';
import { cmd } from '@/lib/protocol';

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'sc-run-')); process.env.DATA_DIR = dir; process.env.SSH_FAKE = '1'; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const srv = parseRegistry({ version: 1, servers: [{
  id: 'srv-t', host: 'h', user: 'u', env: 'staging', hostKeyFingerprint: 'SHA256:' + 'A'.repeat(43),
  projects: [{ name: 'api', dir: '/root/home/api' }],
}] }).servers[0]!;
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 30)); expect(f()).toBe(true); };

describe('run-command', () => {
  it('sends the text only as base64, in a registered folder or home', () => {
    const text = 'echo "hi"; rm -rf $X && cat <<E\né\nE';
    const parts = cmd.runCommand(srv, 'api', text).text.split(' ');
    expect(parts).toHaveLength(3);
    expect(parts[1]).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(Buffer.from(parts[1]!, 'base64').toString('utf8')).toBe(text);
    expect(parts[2]).toBe('/root/home/api');
    expect(cmd.runCommand(srv, undefined, 'id').text.endsWith(' -')).toBe(true);
    expect(() => cmd.runCommand(srv, 'nope', 'id')).toThrow();
    expect(() => cmd.runCommand(srv, undefined, '   ')).toThrow();
    expect(() => cmd.runCommand(srv, undefined, 'x'.repeat(8001))).toThrow();
  });

  it('runs, reports the result, and masks secrets in the audit log', async () => {
    const d = await import('@/lib/deploys');
    d._resetDeploys();
    const job = d.startRun('a@b.c', srv, 'api', 'API_KEY=supersecretvalue123 ./go');
    await until(() => job.status !== 'running');
    expect(job).toMatchObject({ status: 'succeeded', exitCode: 0 });
    expect(d.activeDeploys()).toEqual({});
    const log = readFileSync(join(dir, 'audit.jsonl'), 'utf8');
    expect(log).toContain('run-command');
    expect(log).not.toContain('supersecretvalue123');
  });

  it('can be stopped, and limits how many run at once', async () => {
    const d = await import('@/lib/deploys');
    d._resetDeploys();
    const a = d.startRun('a@b.c', srv, undefined, 'sleep 100');
    const b = d.startRun('a@b.c', srv, undefined, 'sleep 100');
    expect(() => d.startRun('a@b.c', srv, undefined, 'id')).toThrow(d.TooManyRunsError);
    await until(() => a.lines.length > 0 && b.lines.length > 0);
    expect(d.stopRun(a.id)).toBe(true);
    expect(d.stopRun(b.id)).toBe(true);
    await until(() => a.status === 'failed' && b.status === 'failed');
    expect(a.error).toBe('stopped by you');
    expect(d.stopRun(a.id)).toBe(false);
  });
});
