import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sessionGroups } from '@/lib/groups';

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'sc-groups-')); process.env.DATA_DIR = dir; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('session groups', () => {
  it('matches groups to the listed sessions and counts the rest', async () => {
    expect(await sessionGroups('/srv/api', [])).toBeNull();
    const folders = { '/srv/api': [{ id: 'g', name: 'work', sessionIds: [id(1), id(2), id(9)] }, { id: 'e', name: 'empty', sessionIds: [] }] };
    writeFileSync(join(dir, 'session-groups.json'), JSON.stringify({ version: 1, sentAt: '2026-12-30T00:00:00.000Z', folders }));
    expect(await sessionGroups('/srv/api', [id(3), id(2), id(1)])).toEqual({
      sentAt: '2026-12-30T00:00:00.000Z',
      groups: [{ id: 'g', name: 'work', sessionIds: [id(2), id(1)], missing: 1 }, { id: 'e', name: 'empty', sessionIds: [], missing: 0 }],
    });
    expect(await sessionGroups('/srv/other', [id(1)])).toBeNull();
    writeFileSync(join(dir, 'session-groups.json'), '{"version":1');
    expect(await sessionGroups('/srv/api', [])).toBeNull();
  });

  it('sends only server folders, group names and session ids', () => {
    const db = join(dir, 'state.vscdb');
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    const d = new DatabaseSync(db);
    d.exec('create table ItemTable (key text unique, value blob)');
    d.prepare('insert into ItemTable values (?, ?)').run('Anthropic.claude-code', JSON.stringify({
      secretThing: 'nope',
      'sessionGroups:d:\\local': [{ id: 'x', name: 'local', sessionIds: [id(1)] }],
      'sessionGroups:/srv/api': [{ id: 'g', name: 'work', collapsed: true, sessionIds: [id(1), 'cloud:abc'] }],
    }));
    d.close();
    const out = execFileSync(process.execPath, ['tools/vscode-groups.mjs', '--print', '--db', db], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    expect(JSON.parse(out)).toEqual({ '/srv/api': [{ id: 'g', name: 'work', sessionIds: [id(1)] }] });
  });
});
