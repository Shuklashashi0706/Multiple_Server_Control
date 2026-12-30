// Session groups made in VS Code, sent here by tools/vscode-groups.mjs on the user's computer.
// Display only: nothing here ends up in a command.

import { z } from 'zod';
import { dataPath, readJson } from './data';

const fileSchema = z.object({
  version: z.literal(1),
  sentAt: z.string().datetime(),
  folders: z.record(z.array(z.object({
    id: z.string().max(64),
    name: z.string().max(200),
    sessionIds: z.array(z.string().max(64)).max(1000),
  })).max(200)),
});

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
}

/** The groups VS Code shows for this folder, or null if it has none (or the file is unusable). */
export async function sessionGroups(dir: string, listed: string[]): Promise<SessionGroups | null> {
  let raw: unknown;
  try { raw = await readJson<unknown>(dataPath('session-groups.json'), null); } catch { return null; }
  const file = fileSchema.safeParse(raw);
  const groups = file.success ? file.data.folders[dir] : undefined;
  if (!file.success || !groups?.length) return null;
  return {
    sentAt: file.data.sentAt,
    groups: groups.map(({ id, name, sessionIds }) => {
      const members = new Set(sessionIds);
      const here = listed.filter((s) => members.has(s));
      return { id, name, sessionIds: here, missing: members.size - here.length };
    }),
  };
}
