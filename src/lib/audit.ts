import { readFile } from 'node:fs/promises';
import { appendLine, dataPath } from './data';

export interface AuditEvent {
  at: string;
  email: string;
  verb: string;
  server?: string;
  project?: string;
  arg?: string;
  ok: boolean;
  ms?: number;
  detail?: string; // never contains a Remote Control link or a secret
}

const FILE = 'audit.jsonl';

/** Append one event. Never throws into the caller's path: audit failure is logged, not fatal. */
export async function audit(event: Omit<AuditEvent, 'at'>): Promise<void> {
  const line = JSON.stringify({ at: new Date().toISOString(), ...event });
  try {
    await appendLine(dataPath(FILE), line);
  } catch (e) {
    console.error('audit append failed:', (e as Error).message, line);
  }
}

/** Newest first. */
export async function readAudit(limit = 100): Promise<AuditEvent[]> {
  let text: string;
  try {
    text = await readFile(dataPath(FILE), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const lines = text.split('\n').filter(Boolean);
  const out: AuditEvent[] = [];
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    try {
      out.push(JSON.parse(lines[i] as string) as AuditEvent);
    } catch {
      /* skip a torn line */
    }
  }
  return out;
}
