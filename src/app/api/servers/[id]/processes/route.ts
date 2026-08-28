import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { jsonError } from '@/lib/http';
import { serverProcesses } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  const { id } = await ctx.params;
  const fresh = new URL(req.url).searchParams.get('fresh') === '1';
  const data = await serverProcesses(id, fresh ? { maxAgeMs: 0 } : {});
  if (!data) return jsonError(404, 'unknown server');
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
