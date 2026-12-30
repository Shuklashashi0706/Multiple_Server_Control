import { NextResponse } from 'next/server';
import { CSRF_HEADER, CSRF_VALUE } from './policy';
import { currentUser, devBypass, type CurrentUser } from './session';
import { UNLOCK_COOKIE, verifyStepUp, verifyUnlock, type StepUpAction, type StepUpCheck } from './stepup';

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

/** Has this browser already passed Face ID during this sign-in? */
export function isUnlocked(req: Request, user: CurrentUser): boolean {
  const cookies = req.headers.get('cookie') ?? '';
  const hit = cookies.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${UNLOCK_COOKIE}=`));
  return verifyUnlock(hit?.slice(UNLOCK_COOKIE.length + 1), user.email, user.sid);
}

/** Face ID check for one action: already unlocked during this sign-in, or a fresh token for exactly it. */
export function checkStepUp(req: Request, user: CurrentUser, action: StepUpAction): StepUpCheck {
  if (devBypass() || isUnlocked(req, user)) return { ok: true };
  return verifyStepUp(req.headers.get('x-step-up'), user.email, action);
}
