import { NextResponse } from 'next/server';
import { CSRF_HEADER, CSRF_VALUE } from './policy';
import { currentUser, type CurrentUser } from './session';

export function jsonError(status: number, error: string): NextResponse {
  return NextResponse.json({ error }, { status });
}

/**
 * Every mutation and every passkey endpoint must be called by our own JS: a session cookie alone
 * is not enough (CSRF), and the caller must be a signed-in, allowlisted user.
 */
export async function guard(req: Request): Promise<{ user: CurrentUser } | { error: NextResponse }> {
  if (req.headers.get(CSRF_HEADER) !== CSRF_VALUE) return { error: jsonError(403, 'missing request header') };
  const user = await currentUser();
  if (!user) return { error: jsonError(401, 'unauthenticated') };
  return { user };
}
