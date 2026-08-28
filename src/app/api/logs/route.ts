import { NextResponse } from 'next/server';
import { z } from 'zod';
import { currentUser } from '@/lib/session';
import { jsonError } from '@/lib/http';
import { getServer } from '@/lib/inventory';
import { PM2_NAME_RE } from '@/lib/protocol';
import { logSnapshot } from '@/lib/logs';
import { audit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const query = z.object({
  server: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  process: z.string().regex(PM2_NAME_RE),
});

/** GET ?server=&process= → last ~100 pm2 log lines, secrets masked. Read-only, audited. */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return jsonError(401, 'unauthenticated');
  const q = query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return jsonError(400, 'invalid request');
  const server = getServer(q.data.server);
  if (!server) return jsonError(400, 'unknown server');
  try {
    const snap = await logSnapshot(server, q.data.process);
    await audit({ email: user.email, verb: 'logs', server: server.id, project: q.data.process, ok: true, detail: `${snap.lines.length} lines, ${snap.redacted} redacted` });
    return NextResponse.json(snap, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'logs failed';
    await audit({ email: user.email, verb: 'logs', server: server.id, project: q.data.process, ok: false, detail: msg.slice(0, 160) });
    return jsonError(502, msg);
  }
}
