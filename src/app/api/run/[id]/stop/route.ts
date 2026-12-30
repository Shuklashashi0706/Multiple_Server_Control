import { NextResponse } from 'next/server';
import { guard, jsonError } from '@/lib/http';
import { stopRun } from '@/lib/deploys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST → stops a running command. Stopping needs no Face ID, only a signed-in user. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const { id } = await ctx.params;
  return stopRun(id) ? NextResponse.json({ stopped: true }) : jsonError(404, 'That command is no longer running.');
}
