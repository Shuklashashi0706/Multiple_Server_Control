import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { listCredentials } from '@/lib/passkeys';
import { PasskeySetup } from '@/components/PasskeySetup';

export const dynamic = 'force-dynamic';

export default async function PasskeyPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  const creds = await listCredentials(user.email);
  return (
    <main className="app narrow">
      <header className="topbar">
        <div>
          <h1>Passkeys</h1>
          <div className="muted small">Face ID / Touch ID for production actions and Claude links</div>
        </div>
        <a className="btn btn-quiet" href="/" aria-label="Back">←</a>
      </header>
      <PasskeySetup
        creds={creds.map((c) => ({ id: c.id, label: c.label, createdAt: c.createdAt, deviceType: c.deviceType, backedUp: c.backedUp }))}
      />
    </main>
  );
}
