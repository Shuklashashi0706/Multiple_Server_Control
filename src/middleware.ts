import { NextResponse } from 'next/server';
import { auth } from '@/auth';

// Every route except auth endpoints, the login page and static assets requires a session.
// The dev bypass mirrors lib/session.ts and is inert in production builds.

const devBypass = process.env.NODE_ENV !== 'production' && process.env.AUTH_DEV_BYPASS === '1';

export default auth((req) => {
  if (devBypass) return NextResponse.next();
  if (req.auth?.user?.email) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  const login = new URL('/login', req.nextUrl);
  if (pathname !== '/') login.searchParams.set('callbackUrl', pathname);
  return NextResponse.redirect(login);
});

// api/files/upload checks the session itself: Next copies a request body that passes through here and cuts
// it off at 10 MB, which would damage larger uploads.
export const config = {
  matcher: ['/((?!api/auth|api/files/upload|login|_next/static|_next/image|manifest\\.webmanifest|sw\\.js|icons/|favicon\\.ico).*)'],
};
