import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { jsonError } from '@/lib/http';
import { serverProjects } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  const { id } = await ctx.params;
  const data = await serverProjects(id);
  if (!data) return jsonError(404, 'unknown server');
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
