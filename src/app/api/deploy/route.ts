import { NextResponse } from 'next/server';
import { z } from 'zod';
import { guard, jsonError } from '@/lib/http';
import { getServer } from '@/lib/inventory';
import { ProtocolError } from '@/lib/protocol';
import { verifyStepUp } from '@/lib/stepup';
import { devBypass } from '@/lib/session';
import { activeDeploys, DeployBusyError, startDeploy } from '@/lib/deploys';
import { audit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ids = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const bodySchema = z.object({
  server: ids,
  project: ids,
  branch: z.string().regex(/^[A-Za-z0-9._\/-]{1,128}$/),
});

/** GET → running deploys, keyed by server/project. */
export async function GET(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  return NextResponse.json(activeDeploys(), { headers: { 'Cache-Control': 'no-store' } });
}

/** POST { server, project, branch } + X-Step-Up → { jobId }. Deploys always need Face ID. */
export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError(400, 'invalid JSON'); }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError(400, 'invalid request');
  const { server: serverId, project, branch } = parsed.data;
  const server = getServer(serverId);
  if (!server) return jsonError(400, `unknown server "${serverId}"`);

  if (!devBypass()) {
    const check = verifyStepUp(req.headers.get('x-step-up'), g.user.email, { verb: 'deploy', server: serverId, target: project, arg: branch });
    if (!check.ok) {
      await audit({ email: g.user.email, verb: 'deploy', server: serverId, project, arg: branch, ok: false, detail: `step-up ${check.reason}` });
      return jsonError(403, `Face ID required (${check.reason})`);
    }
  }

  try {
    const job = startDeploy(g.user.email, server, project, branch);
    return NextResponse.json({ jobId: job.id, startedAt: job.startedAt }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof DeployBusyError) return NextResponse.json({ error: e.message, jobId: e.jobId }, { status: 409 });
    if (e instanceof ProtocolError) {
      await audit({ email: g.user.email, verb: 'deploy', server: serverId, project, arg: branch, ok: false, detail: e.message });
      return jsonError(400, e.message);
    }
    return jsonError(500, e instanceof Error ? e.message : 'deploy failed to start');
  }
}
