import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';

// Google sign-in with a server-side allowlist. Default SSO behaviour would admit any Google account;
// the allowlist is what makes this a one-person door. AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET are read
// by the provider from the environment.

const allowedEmails = (process.env.ALLOWED_EMAILS ?? '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

export function isAllowedEmail(email: string | null | undefined): boolean {
  return !!email && allowedEmails.includes(email.toLowerCase());
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],
  session: { strategy: 'jwt', maxAge: 12 * 60 * 60 }, // 12 h, then sign in again
  pages: { signIn: '/login', error: '/login' },
  trustHost: true, // behind tailscale serve
  callbacks: {
    signIn({ profile }) {
      const email = typeof profile?.email === 'string' ? profile.email : null;
      const verified = profile?.email_verified === true;
      return verified && isAllowedEmail(email);
    },
    jwt({ token, profile }) {
      // `profile` is present only at sign-in, so sid identifies one sign-in (see lib/stepup.ts).
      if (profile) token.sid = crypto.randomUUID();
      if (profile?.email) token.email = profile.email;
      return token;
    },
    session({ session, token }) {
      if (token.email) session.user.email = token.email;
      if (typeof token.sid === 'string') (session as { sid?: string }).sid = token.sid;
      return session;
    },
  },
});
