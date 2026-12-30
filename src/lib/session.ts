import { auth } from '@/auth';

export interface CurrentUser {
  email: string;
  /** Identifies this sign-in. Missing only on sign-ins made before it was introduced. */
  sid?: string;
}

/**
 * Development-only bypass so the UI can be worked on before Google credentials exist.
 * Hard-disabled in production builds regardless of the env var.
 */
export function devBypass(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.AUTH_DEV_BYPASS === '1';
}

export async function currentUser(): Promise<CurrentUser | null> {
  if (devBypass()) return { email: 'dev@localhost' };
  const session = await auth();
  const email = session?.user?.email;
  return email ? { email, sid: (session as { sid?: string }).sid } : null;
}
