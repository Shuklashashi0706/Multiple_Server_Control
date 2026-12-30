import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { changeGroups, groupChangeSchema, sessionGroups } from '@/lib/groups';
import { applyEdit, validEdit, type Group, type GroupEdit } from '../tools/group-edits.mjs';

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'sc-groups-')); process.env.DATA_DIR = dir; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const KEY = 'Anthropic.claude-code';

const fromVsCode = (folders: Record<string, Group[]>, applied: string[] = []) =>
  writeFileSync(join(dir, 'session-groups.json'), JSON.stringify({ version: 1, sentAt: '2026-12-30T00:00:00.000Z', applied, folders }));
const waiting = (): GroupEdit[] => JSON.parse(readFileSync(join(dir, 'group-edits.json'), 'utf8')).edits;
const edit = (e: object) => ({ id: id(8), at: '', dir: '/srv/api', ...e }) as GroupEdit;
const start: Group[] = [{ id: 'g', name: 'work', sessionIds: [id(1), 'remote:x'] }, { id: 'h', name: 'home', sessionIds: [id(2)] }];

describe('one change', () => {
  it('follows VS Code: one group per session, ids it does not know are kept', () => {
    const moved = applyEdit(start, edit({ op: 'move', session: id(1), group: 'h' }));
    expect(moved.map((g) => g.sessionIds)).toEqual([['remote:x'], [id(2), id(1)]]);
    expect(applyEdit(start, edit({ op: 'move', session: id(1), group: null }))[0]!.sessionIds).toEqual(['remote:x']);
    expect(applyEdit(start, edit({ op: 'move', session: id(1), group: 'gone' }))).toBe(start);
    const made = applyEdit(start, edit({ op: 'create', group: id(7), name: ' new\n name ', session: id(2) }));
    expect(made[2]).toEqual({ id: id(7), name: 'new name', collapsed: false, sessionIds: [id(2)] });
    expect(made[1]!.sessionIds).toEqual([]);
    expect(applyEdit(made, edit({ op: 'create', group: id(7), name: 'again' }))).toBe(made);
    expect(applyEdit(start, edit({ op: 'delete', group: 'g' })).map((g) => g.id)).toEqual(['h']);
    expect(applyEdit(start, edit({ op: 'rename', group: 'g', name: 'x' }))[0]!.name).toBe('x');
  });

  it('rejects anything malformed', () => {
    expect(validEdit(edit({ op: 'delete', group: 'g' }))).toBe(true);
    for (const bad of [{ op: 'nope' }, { op: 'create', group: 'not-a-uuid', name: 'x' }, { op: 'rename', group: 'g', name: ' \u200b ' }, { op: 'move', session: '../x', group: 'g' }, { op: 'delete', group: 'g', dir: 'd:\\x' }, { op: 'delete', group: 'g', id: 'x' }]) {
      expect(validEdit(edit(bad)), JSON.stringify(bad)).toBe(false);
    }
    expect(groupChangeSchema.safeParse({ op: 'rename', group: 'g', name: '  ' }).success).toBe(false);
  });
});

describe('dashboard side', () => {
  beforeEach(() => { rmSync(join(dir, 'group-edits.json'), { force: true }); rmSync(join(dir, 'session-groups.json'), { force: true }); });

  it('matches groups to the listed sessions and counts the rest', async () => {
    expect(await sessionGroups('/srv/api', [])).toBeNull();
    await expect(changeGroups('/srv/api', { op: 'create', name: 'x' })).rejects.toThrow(/not been received/);
    fromVsCode({ '/srv/api': start });
    expect(await sessionGroups('/srv/api', [id(3), id(1)])).toEqual({ sentAt: '2026-12-30T00:00:00.000Z', waiting: 0, groups: [
      { id: 'g', name: 'work', sessionIds: [id(1)], missing: 1 }, { id: 'h', name: 'home', sessionIds: [], missing: 1 },
    ] });
    writeFileSync(join(dir, 'session-groups.json'), '{"version":1');
    expect(await sessionGroups('/srv/api', [])).toBeNull();
  });

  it('shows changes at once, keeps all of them, and drops them once applied', async () => {
    fromVsCode({ '/srv/api': start });
    await Promise.all([
      changeGroups('/srv/api', { op: 'create', name: 'phone', session: id(1) }),
      changeGroups('/srv/api', { op: 'rename', group: 'h', name: 'house' }),
      changeGroups('/srv/other', { op: 'create', name: 'elsewhere' }),
      changeGroups('/srv/api', { op: 'rename', group: 'h', name: 'house' }),
    ]);
    const now = await sessionGroups('/srv/api', [id(1), id(2)]);
    expect(now!.waiting).toBe(2);
    expect(now!.groups.map((g) => [g.name, g.sessionIds])).toEqual([['work', []], ['house', [id(2)]], ['phone', [id(1)]]]);
    await expect(changeGroups('/srv/api', { op: 'delete', group: 'gone' })).rejects.toThrow(/no longer exists/);

    // The helper reports them applied, together with what VS Code has now.
    const edits = waiting();
    fromVsCode({ '/srv/api': edits.filter((e) => e.dir === '/srv/api').reduce<Group[]>((g, e) => applyEdit(g, e), start) }, edits.map((e) => e.id));
    expect(await sessionGroups('/srv/api', [id(1), id(2)])).toMatchObject({ waiting: 0, groups: now!.groups });
    await changeGroups('/srv/api', { op: 'delete', group: 'g' });
    expect(waiting().map((e) => e.op)).toEqual(['delete']);
  });
});

describe('computer side', () => {
  const run = (...args: string[]) => execFileSync(process.execPath, ['tools/vscode-groups.mjs', '--home', join(dir, 'home'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const make = (name: string, state: object) => {
    const file = join(dir, name);
    const d = new DatabaseSync(file);
    d.exec('create table ItemTable (key text unique on conflict replace, value blob)');
    d.prepare('insert into ItemTable values (?, ?)').run(KEY, JSON.stringify(state));
    d.prepare('insert into ItemTable values (?, ?)').run('other', 'untouched');
    d.close();
    return file;
  };
  const read = (file: string, key = KEY) => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare('select value from ItemTable where key = ?').get(key).value as string; } finally { d.close(); } };

  it('sends only server folders, group names and session ids', () => {
    const db = make('a.vscdb', { secretThing: 'nope', 'sessionGroups:d:\\local': [{ id: 'x', name: 'local', sessionIds: [id(1)] }], 'sessionGroups:/srv/api': [{ ...start[0], collapsed: true }] });
    expect(JSON.parse(run('--print', '--db', db))).toEqual({ '/srv/api': [{ id: 'g', name: 'work', sessionIds: [id(1)] }] });
  });

  it('changes only the groups concerned, after a backup', () => {
    const state = { keep: { a: [1, 'é'] }, 'sessionGroups:/srv/api': start, 'sessionGroups:/srv/b': [{ id: 'z', name: 'z', collapsed: true, sessionIds: [] }] };
    const db = make('b.vscdb', state);
    const file = join(dir, 'edits.json');
    writeFileSync(file, JSON.stringify([
      edit({ op: 'move', session: id(1), group: 'h' }),
      edit({ op: 'create', group: id(7), name: 'phone', dir: '/srv/new' }),
      edit({ op: 'delete', group: 'gone' }),
      edit({ op: 'delete', group: 'g', id: 'invalid' }),
    ]));
    expect(run('--apply-file', file, '--db', db).trim()).toBe('2');
    expect(JSON.parse(read(db))).toEqual({
      ...state,
      'sessionGroups:/srv/api': [{ ...start[0], sessionIds: ['remote:x'] }, { ...start[1], sessionIds: [id(2), id(1)] }],
      'sessionGroups:/srv/new': [{ id: id(7), name: 'phone', collapsed: false, sessionIds: [] }],
    });
    expect(read(db, 'other')).toBe('untouched');
    const backups = readdirSync(join(dir, 'home', 'backups'));
    expect(JSON.parse(read(join(dir, 'home', 'backups', backups[0]!)))).toEqual(state);
    // Doing it again changes nothing.
    expect(run('--apply-file', file, '--db', db).trim()).toBe('0');
  });

  it('leaves the storage alone when groups are stored in a way it does not know', () => {
    const db = make('c.vscdb', { 'sessionGroups:/srv/api': [{ id: 'g', title: 'new format' }] });
    const before = read(db);
    const file = join(dir, 'edits2.json');
    writeFileSync(file, JSON.stringify([edit({ op: 'create', group: id(7), name: 'x' })]));
    expect(() => run('--apply-file', file, '--db', db)).toThrow(/stored in a new way/);
    expect(read(db)).toBe(before);
    expect(existsSync(db)).toBe(true);
  });
});
