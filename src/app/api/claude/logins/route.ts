import { NextResponse } from 'next/server';
import { jsonError } from '@/lib/http';
import { claudeLogins } from '@/lib/logins';
import { currentUser } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Which servers are signed in to Claude. */
export async function GET() {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  return NextResponse.json({ logins: await claudeLogins() }, { headers: { 'Cache-Control': 'no-store' } });
}
