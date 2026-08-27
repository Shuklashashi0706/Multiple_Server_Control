import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { getStatus } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!(await currentUser())) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  const fresh = new URL(req.url).searchParams.get('fresh') === '1';
  try {
    const snapshot = await getStatus({ maxAgeMs: fresh ? 0 : undefined });
    return NextResponse.json(snapshot, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'status failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
