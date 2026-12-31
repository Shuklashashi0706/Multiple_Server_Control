import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ActionError } from '@/lib/actions';
import { audit } from '@/lib/audit';
import { deleteItems, dismissJob, extendItem, jobs, listItems, startCopy, startDeliver, startShare, TOTAL_LIMIT } from '@/lib/files';
import { checkStepUp, guard, jsonError } from '@/lib/http';
import { ProtocolError } from '@/lib/protocol';
import { currentUser } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const id = z.string().regex(/^[0-9a-f]{16}$/);
const name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const place = z.object({ server: name, project: name, path: z.string().max(1000) });
const bodySchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('copy'), from: place, to: place }),
  z.object({ op: z.literal('share'), from: place, once: z.boolean() }),
  z.object({ op: z.literal('deliver'), item: id, to: place, ifExists: z.enum(['ask', 'both', 'replace']) }),
  z.object({ op: z.literal('delete'), items: z.array(id).min(1).max(500) }),
  z.object({ op: z.literal('extend'), item: id }),
  z.object({ op: z.literal('dismiss'), job: id }),
]);

/** The shared files and the copies in progress. */
export async function GET() {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  const items = await listItems();
  return NextResponse.json(
    { items, jobs: jobs(), used: items.reduce((n, i) => n + i.bytes, 0), limit: TOTAL_LIMIT },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const text = await req.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { return jsonError(400, 'invalid JSON'); }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError(400, 'invalid request');
  const b = parsed.data;
  if (b.op === 'dismiss') { dismissJob(b.job); return NextResponse.json({ ok: true }); }

  // The Face ID token is bound to this exact request, so it cannot be reused for other files.
  const check = checkStepUp(req, g.user, { verb: 'files', arg: createHash('sha256').update(text).digest('hex') });
  if (!check.ok) {
    await audit({ email: g.user.email, verb: `file-${b.op}`, ok: false, detail: `step-up ${check.reason}` });
    return jsonError(403, `Face ID required (${check.reason})`);
  }
  const email = g.user.email;
  try {
    switch (b.op) {
      case 'copy': return NextResponse.json({ job: startCopy(b.from, b.to, email) });
      case 'share': return NextResponse.json({ job: startShare(b.from, b.once, email) });
      case 'deliver': return NextResponse.json({ job: await startDeliver(b.item, b.to, b.ifExists, email) });
      case 'delete': return NextResponse.json({ deleted: await deleteItems(b.items, email) });
      case 'extend': return NextResponse.json({ item: await extendItem(b.item, email) });
    }
  } catch (e) {
    if (e instanceof ActionError) return jsonError(e.status, e.message);
    if (e instanceof ProtocolError) return jsonError(400, e.message);
    return jsonError(500, e instanceof Error ? e.message : 'that did not work');
  }
}
