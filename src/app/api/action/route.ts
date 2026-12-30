import { NextResponse } from 'next/server';
import { ActionError, actionSchema, runAction } from '@/lib/actions';
import { checkStepUp, guard, jsonError } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, 'invalid JSON');
  }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, 'invalid action');

  try {
    const result = await runAction(g.user.email, parsed.data, (a) => checkStepUp(req, g.user, a));
    return NextResponse.json(result, { status: result.ok ? 200 : 502, headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof ActionError) return jsonError(e.status, e.message);
    return jsonError(500, e instanceof Error ? e.message : 'action failed');
  }
}
