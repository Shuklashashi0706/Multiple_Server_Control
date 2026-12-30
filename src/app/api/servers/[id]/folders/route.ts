import { NextResponse } from 'next/server';
import { ActionError } from '@/lib/actions';
import { jsonError } from '@/lib/http';
import { listFolders } from '@/lib/projects';
import { currentUser } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Folders on this server that can be added, and the projects already added. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  const { id } = await ctx.params;
  try {
    return NextResponse.json(await listFolders(id), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof ActionError) return jsonError(e.status, e.message);
    return jsonError(502, e instanceof Error ? e.message : 'could not list folders');
  }
}
