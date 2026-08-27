import { redirect } from 'next/navigation';
import { signIn } from '@/auth';
import { currentUser } from '@/lib/session';

const ERRORS: Record<string, string> = {
  AccessDenied: 'That Google account is not on the allowlist.',
  Configuration: 'Google sign-in is not configured on the server yet.',
  OAuthCallbackError: 'Google did not complete the sign-in. Try again.',
};

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; callbackUrl?: string }> }) {
  if (await currentUser()) redirect('/');
  const { error, callbackUrl } = await searchParams;
  const message = error ? (ERRORS[error] ?? 'Sign-in failed.') : null;

  return (
    <main className="login">
      <div className="login-card">
        <div className="login-mark" aria-hidden="true" />
        <h1>Server Control</h1>
        <p className="muted">One operator. Google account on the allowlist only.</p>
        {message && <p className="login-error" role="alert">{message}</p>}
        <form
          action={async () => {
            'use server';
            await signIn('google', { redirectTo: callbackUrl && callbackUrl.startsWith('/') ? callbackUrl : '/' });
          }}
        >
          <button type="submit" className="btn btn-primary btn-block">Continue with Google</button>
        </form>
      </div>
    </main>
  );
}
