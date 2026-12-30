import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRegistry } from '@/lib/inventory';
import { BRANCHES_SHOWN, parseBranches } from '@/lib/parse/branches';
import { parseClaudeSessions } from '@/lib/parse/sessions';
import { cmd } from '@/lib/protocol';

let home: string;
beforeAll(() => { home = mkdtempSync(join(tmpdir(), 'sc-names-')); });
afterAll(() => rmSync(home, { recursive: true, force: true }));
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('session names', () => {
  it('picks the same title VS Code does', () => {
    const dir = join(home, '.claude', 'projects', '-srv-api');
    mkdirSync(join(dir, id(3)), { recursive: true });
    const user = { type: 'user', timestamp: '2026-12-30T00:00:00.000Z', message: { content: 'first prompt' } };
    const ai = (aiTitle: string) => ({ type: 'ai-title', aiTitle });
    const custom = (customTitle: string) => ({ type: 'custom-title', customTitle });
    const put = (n: number, rows: unknown[]) => writeFileSync(join(dir, `${id(n)}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    put(1, [user]);
    put(2, [user, ai('old'), ai('Automatic')]);
    put(3, [user, ai('Automatic')]);
    writeFileSync(join(dir, id(3), 'custom-title.json'), '{"customTitle":"From sidecar"}');
    put(4, [user, custom('first name'), custom('Mine é'), ai('later automatic')]);
    const out = execFileSync(process.execPath, ['server/claude-sessions.mjs', '/srv/api'], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' });
    const byId = Object.fromEntries(parseClaudeSessions(out).map((s) => [s.id, s.title]));
    expect(byId).toEqual({ [id(1)]: 'first prompt', [id(2)]: 'Automatic', [id(3)]: 'From sidecar', [id(4)]: 'Mine é' });
  });

  it('sends a new name as base64 and rejects bad ones', () => {
    const srv = parseRegistry({ version: 1, servers: [{ id: 's', host: 'h', user: 'u', env: 'staging', hostKeyFingerprint: 'SHA256:' + 'A'.repeat(43), projects: [{ name: 'api', dir: '/srv/api' }] }] }).servers[0]!;
    const parts = cmd.claudeRename(srv, 'api', id(1), '  Fix; rm -rf "$X"\n é ').text.split(' ');
    expect(parts.slice(0, 3)).toEqual(['claude-rename', '/srv/api', id(1)]);
    expect(Buffer.from(parts[3]!, 'base64').toString('utf8')).toBe('Fix; rm -rf "$X" é');
    expect(() => cmd.claudeRename(srv, 'api', '../x', 'a')).toThrow();
    expect(() => cmd.claudeRename(srv, 'api', id(1), '  ')).toThrow();
    expect(() => cmd.claudeRename(srv, 'api', id(1), 'x'.repeat(101))).toThrow();
  });
});

it('lists only the newest branches', () => {
  const out = Array.from({ length: 9 }, (_, i) => `origin/b${i}\t${1700000000 - i}\tx\ts`).join('\n');
  expect(parseBranches(`origin/HEAD\t1700000000\tx\ts\n${out}`).map((b) => b.name)).toEqual(['b0', 'b1', 'b2', 'b3', 'b4']);
  expect(BRANCHES_SHOWN).toBe(5);
});
