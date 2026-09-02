import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { jsonError } from '@/lib/http';
import { runningSessions } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every running Claude session, across every server. Read-only. */
export async function GET() {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  return NextResponse.json(await runningSessions(), { headers: { 'Cache-Control': 'no-store' } });
}
