import { NextResponse } from 'next/server';
import { ActionError } from '@/lib/actions';
import { browse } from '@/lib/files';
import { jsonError } from '@/lib/http';
import { ProtocolError } from '@/lib/protocol';
import { currentUser } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET ?server=&project=&path= — names and sizes in one folder of a project. Never file contents. */
export async function GET(req: Request) {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  const q = new URL(req.url).searchParams;
  try {
    const list = await browse({ server: q.get('server') ?? '', project: q.get('project') ?? '', path: q.get('path') ?? '' });
    return NextResponse.json(list, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof ActionError) return jsonError(e.status, e.message);
    if (e instanceof ProtocolError) return jsonError(400, e.message);
    return jsonError(502, e instanceof Error ? e.message : 'could not list files');
  }
}
