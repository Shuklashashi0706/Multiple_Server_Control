// Answers the `share` command on the servers. Each server is asked "anything waiting?" over one SSH
// channel that stays open until there is, so a request is picked up at once without the servers being
// able to reach the dashboard.

import { Readable } from 'node:stream';
import { z } from 'zod';
import { deleteItems, getItem, giveTo, listItems, NameTaken, sweep, takeFrom, type SharedItem } from './files';
import { getServer, serverLabel, servers, type Server } from './inventory';
import { cmd } from './protocol';
import { getTransport } from './ssh';

const requestSchema = z.discriminatedUnion('op', [
  z.object({ id: z.string().regex(/^[0-9a-f]{16}$/), op: z.literal('list') }),
  z.object({ id: z.string().regex(/^[0-9a-f]{16}$/), op: z.literal('put'), path: z.string().max(4096), once: z.boolean().default(false) }),
  z.object({ id: z.string().regex(/^[0-9a-f]{16}$/), op: z.literal('get'), name: z.string().max(400), folder: z.string().max(4096) }),
  z.object({ id: z.string().regex(/^[0-9a-f]{16}$/), op: z.literal('delete'), name: z.string().max(400) }),
]);
export type ShareRequest = z.infer<typeof requestSchema>;

function fromLabel(i: SharedItem): string {
  if (!i.from) return 'phone';
  const s = getServer(i.from);
  return s ? serverLabel(s) : i.from;
}

export function timeLeft(expiresAt: string, now = Date.now()): string {
  const h = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 3_600_000));
  return h > 48 ? `${Math.ceil(h / 24)} days left` : `${h} hour${h === 1 ? '' : 's'} left`;
}

async function named(name: string): Promise<SharedItem> {
  const item = (await listItems()).find((i) => i.name === name);
  if (!item) throw new Error(`Nothing called ${name} is shared. See what is there with: share list`);
  return item;
}

/** Do what one request asks. The server is known from the connection, never from the request. */
export async function handle(server: Server, r: ShareRequest): Promise<Record<string, unknown>> {
  const who = `share on ${server.id}`;
  switch (r.op) {
    case 'list':
      return { items: (await listItems()).map((i) => ({ name: i.name, kind: i.kind, bytes: i.rawBytes, from: fromLabel(i), left: timeLeft(i.expiresAt) })) };
    case 'put': {
      const item = await takeFrom(server, cmd.shareTake(server, r.id), r.path, r.once, who);
      return { name: item.name, bytes: item.rawBytes, skipped: item.skipped };
    }
    case 'get': {
      const item = await named(r.name);
      return { path: await giveTo(server, item, (m) => cmd.shareGive(server, r.id, m), 'ask', who) };
    }
    case 'delete': {
      const item = await getItem((await named(r.name)).id);
      if (item.from !== server.id) throw new Error(`${item.name} was shared by ${fromLabel(item)}. Delete it there or in the app.`);
      await deleteItems([item.id], who);
      return {};
    }
  }
}

async function serve(server: Server, line: string): Promise<void> {
  let r: ShareRequest;
  try { r = requestSchema.parse(JSON.parse(line)); } catch { return; }
  let answer: Record<string, unknown>;
  try {
    answer = { ok: true, ...(await handle(server, r)) };
  } catch (e) {
    const hint = e instanceof NameTaken ? ' Add --both to keep both, or --replace to replace it.' : '';
    answer = { ok: false, error: (e instanceof Error ? e.message : String(e)) + hint };
  }
  for (let i = 0; i < 3; i++) {
    try {
      const sent = await getTransport().stream(server, cmd.shareAnswer(server, r.id), { input: Readable.from([Buffer.from(JSON.stringify(answer))]), timeoutMs: 30_000 });
      if (sent.code !== null) return;
    } catch { /* the connection dropped; try again on a new one */ }
    await sleep(6_000);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function watch(id: string): Promise<void> {
  let failures = 0;
  for (let server = getServer(id); server; server = getServer(id)) {
    const s = server;
    const t0 = Date.now();
    try {
      const r = await getTransport().stream(s, cmd.shareWait(s), { timeoutMs: 90_000 });
      if (r.code !== 0) throw new Error(r.stderr);
      failures = 0;
      for (const line of r.stdout.split('\n').filter(Boolean)) void serve(s, line);
      if (Date.now() - t0 < 200) await sleep(200);
    } catch {
      // A server that is down, or has no `share` yet, is asked less and less often: 10 s up to 10 min.
      await sleep(Math.min(600_000, 10_000 * 2 ** failures++));
    }
  }
}

const g = globalThis as unknown as { __shareWatch?: Set<string> };

export function startShareWatch(): void {
  if (g.__shareWatch) return;
  const active = (g.__shareWatch = new Set<string>());
  const look = () => {
    try {
      for (const { id } of servers()) {
        if (active.has(id)) continue;
        active.add(id);
        void watch(id).finally(() => active.delete(id));
      }
    } catch (e) { console.error('share: cannot read the server list:', (e as Error).message); }
  };
  const tidy = () => sweep().catch((e: Error) => console.error('share: clean-up failed:', e.message));
  look();
  void tidy();
  setInterval(look, 30_000).unref();
  setInterval(tidy, 600_000).unref();
}
