// Claude session groups, shared with VS Code by tools/vscode-groups.mjs on the user's computer.
//
//   session-groups.json   what VS Code has. Written by the helper, read here.
//   group-edits.json      changes made on the phone. Written here, read by the helper.
//
// A change is shown here at once and stays "waiting" until the helper reports it as applied, which can
// happen only while VS Code is closed. Nothing here ends up in a command.

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { applyEdit, cleanName, MAX_GROUP_NAME, MAX_GROUPS, validEdit, type Group, type GroupEdit } from '../../tools/group-edits.mjs';
import { ActionError } from './actions';
import { dataPath, readJson, writeJsonAtomic } from './data';
import { UUID_RE } from './protocol';

const fileSchema = z.object({
  version: z.literal(1),
  sentAt: z.string().datetime(),
  applied: z.array(z.string()).default([]),
  folders: z.record(z.array(z.object({
    id: z.string().max(200),
    name: z.string().max(200),
    sessionIds: z.array(z.string().max(64)).max(10_000),
  })).max(200)),
});

const uuid = z.string().regex(UUID_RE);
const groupId = z.string().min(1).max(200);
const groupName = z.string().max(MAX_GROUP_NAME * 2).refine((n) => cleanName(n) !== '', 'empty name');
/** What the phone may ask for. The folder comes from the registry and new ids are made here. */
export const groupChangeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('create'), name: groupName, session: uuid.optional() }),
  z.object({ op: z.literal('rename'), group: groupId, name: groupName }),
  z.object({ op: z.literal('delete'), group: groupId }),
  z.object({ op: z.literal('move'), session: uuid, group: groupId.nullable() }),
]);
export type GroupChange = z.infer<typeof groupChangeSchema>;

const MAX_WAITING = 500;
const FROM_VSCODE = 'session-groups.json';
const EDITS = 'group-edits.json';

export interface SessionGroup {
  id: string;
  name: string;
  /** Members that are in the session list, in the list's order. */
  sessionIds: string[];
  /** Members that are not: deleted, or older than the list goes back. */
  missing: number;
}
export interface SessionGroups {
  groups: SessionGroup[];
  sentAt: string;
  /** Changes made here that VS Code does not have yet. */
  waiting: number;
}

async function load(): Promise<{ file: z.infer<typeof fileSchema>; waiting: GroupEdit[] } | null> {
  const file = fileSchema.safeParse(await readJson<unknown>(dataPath(FROM_VSCODE), null));
  if (!file.success) return null;
  const saved = await readJson<{ edits?: unknown[] }>(dataPath(EDITS), {});
  const done = new Set(file.data.applied);
  return { file: file.data, waiting: (Array.isArray(saved.edits) ? saved.edits : []).filter(validEdit).filter((e) => !done.has(e.id)) };
}

/** The groups for this folder with waiting changes included, or null if VS Code never sent any. */
export async function sessionGroups(dir: string, listed: string[]): Promise<SessionGroups | null> {
  const data = await load().catch(() => null);
  if (!data) return null;
  const mine = data.waiting.filter((e) => e.dir === dir);
  const groups = mine.reduce<Group[]>((g, e) => applyEdit(g, e), data.file.folders[dir] ?? []);
  return {
    sentAt: data.file.sentAt,
    waiting: mine.length,
    groups: groups.map(({ id, name, sessionIds }) => {
      const members = new Set(sessionIds);
      const here = listed.filter((s) => members.has(s));
      return { id, name, sessionIds: here, missing: members.size - here.length };
    }),
  };
}

let queue: Promise<unknown> = Promise.resolve();

/** Record a change made on the phone. One at a time, so two quick taps cannot lose each other. */
export function changeGroups(dir: string, change: GroupChange): Promise<void> {
  const run = queue.then(async () => {
    const data = await load();
    if (!data) throw new ActionError('Groups have not been received from VS Code yet.', 409);
    if (data.waiting.length >= MAX_WAITING) throw new ActionError('Too many changes are waiting. Close VS Code on your computer so they can be applied.', 409);
    const current = data.waiting.filter((e) => e.dir === dir).reduce<Group[]>((g, e) => applyEdit(g, e), data.file.folders[dir] ?? []);
    if (change.op === 'create' && current.length >= MAX_GROUPS) throw new ActionError(`VS Code allows ${MAX_GROUPS} groups per folder.`, 409);
    if (change.op !== 'create' && change.group !== null && !current.some((g) => g.id === change.group)) throw new ActionError('That group no longer exists.', 404);
    const base = { id: randomUUID(), at: new Date().toISOString(), dir };
    const edit = { ...base, ...change, ...('name' in change ? { name: cleanName(change.name) } : {}), ...(change.op === 'create' ? { group: randomUUID() } : {}) } as GroupEdit;
    if (!validEdit(edit)) throw new ActionError('That change is not valid.', 400);
    if (applyEdit(current, edit) === current) return;
    await writeJsonAtomic(dataPath(EDITS), { edits: [...data.waiting, edit] });
  });
  queue = run.catch(() => undefined);
  return run;
}
