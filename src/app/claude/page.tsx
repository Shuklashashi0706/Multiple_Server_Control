import Link from 'next/link';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { RunningSessionsView } from '@/components/RunningSessionsView';

export const dynamic = 'force-dynamic';

export default async function ClaudeSessionsPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  return (
    <main className="app narrow">
      <header className="topbar">
        <div>
          <h1>Claude sessions</h1>
          <div className="muted small">running across every server</div>
        </div>
        <Link className="btn btn-quiet" href="/" aria-label="Back to servers">←</Link>
      </header>
      <RunningSessionsView />
    </main>
  );
}
