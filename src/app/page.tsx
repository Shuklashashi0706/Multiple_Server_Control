import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { serverRows } from '@/lib/status';

export const dynamic = 'force-dynamic';

/** Home: one row per server, name and public IP. Registry only — no SSH, so it is instant. */
export default async function Home() {
  const user = await currentUser();
  if (!user) redirect('/login');
  const rows = serverRows();

  return (
    <main className="app narrow">
      <header className="topbar">
        <div>
          <h1>Servers</h1>
          <div className="muted small">{rows.length} machine{rows.length === 1 ? '' : 's'}</div>
        </div>
      </header>

      {rows.length === 0 ? (
        <p className="muted">No servers in the registry yet.</p>
      ) : (
        <ul className="machines">
          {rows.map((s) => (
            <li key={s.id}>
              <Link href={`/s/${s.id}`} className="machine">
                <span className="machine-name">{s.label}</span>
                <span className="machine-ip mono">{s.publicIp ?? '—'}</span>
                <span className="chev" aria-hidden="true">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Link href="/claude" className="btn btn-block claude-link">Claude sessions running…</Link>

      <footer className="foot muted small">
        {user.email} · <Link href="/audit">audit log</Link> · <Link href="/settings/passkey">passkeys</Link> · <a href="/api/auth/signout">sign out</a>
      </footer>
    </main>
  );
}
