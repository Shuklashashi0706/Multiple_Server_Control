import { NextResponse } from 'next/server';
import { z } from 'zod';
import { currentUser } from '@/lib/session';
import { jsonError } from '@/lib/http';
import { getProject, getServer } from '@/lib/inventory';
import { logSnapshot } from '@/lib/logs';
import { audit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ids = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const logsQuery = z.object({ server: ids, project: ids });

/** GET ?server=&project= → last ~100 pm2 log lines, secrets masked. Read-only, audited. */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return jsonError(401, 'unauthenticated');
  const q = logsQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return jsonError(400, 'invalid request');
  const server = getServer(q.data.server);
  const project = server && getProject(server, q.data.project);
  if (!server || !project) return jsonError(400, 'unknown server or project');
  try {
    const snap = await logSnapshot(server, project.name);
    await audit({ email: user.email, verb: 'logs', server: server.id, project: project.name, ok: true, detail: `${snap.lines.length} lines, ${snap.redacted} redacted` });
    return NextResponse.json(snap, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'logs failed';
    await audit({ email: user.email, verb: 'logs', server: server.id, project: project.name, ok: false, detail: msg.slice(0, 160) });
    return jsonError(502, msg);
  }
}
