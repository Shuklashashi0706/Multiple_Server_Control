import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkStepUp, guard, jsonError } from '@/lib/http';
import { getServer } from '@/lib/inventory';
import { MAX_COMMAND_CHARS, ProtocolError } from '@/lib/protocol';
import { startRun, TooManyRunsError } from '@/lib/deploys';
import { audit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ids = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const bodySchema = z.object({ server: ids, project: ids.optional(), command: z.string().min(1).max(MAX_COMMAND_CHARS) });

/** POST { server, project?, command } → { jobId }. Watch it at /api/deploy/<jobId>/stream. */
export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError(400, 'invalid JSON'); }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError(400, `A command must be 1 to ${MAX_COMMAND_CHARS} characters.`);
  const { server: serverId, project, command } = parsed.data;
  const server = getServer(serverId);
  if (!server) return jsonError(400, `unknown server "${serverId}"`);

  const arg = createHash('sha256').update(command, 'utf8').digest('hex');
  const check = checkStepUp(req, g.user, { verb: 'run-command', server: serverId, target: project, arg });
  if (!check.ok) {
    await audit({ email: g.user.email, verb: 'run-command', server: serverId, project, ok: false, detail: `step-up ${check.reason}` });
    return jsonError(403, `Face ID required (${check.reason})`);
  }
  try {
    const job = startRun(g.user.email, server, project, command);
    return NextResponse.json({ jobId: job.id }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof TooManyRunsError) return jsonError(409, e.message);
    if (e instanceof ProtocolError) return jsonError(400, e.message);
    return jsonError(500, e instanceof Error ? e.message : 'could not start the command');
  }
}
