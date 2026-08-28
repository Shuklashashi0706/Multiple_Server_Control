import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { jsonError } from '@/lib/http';
import { projectDetail } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string; project: string }> }) {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  const { id, project } = await ctx.params;
  const data = await projectDetail(id, project);
  if (!data) return jsonError(404, 'unknown server or project');
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
