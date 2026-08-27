import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { readAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export default async function AuditPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  const events = await readAudit(100);
  return (
    <main className="app narrow">
      <header className="topbar">
        <div>
          <h1>Audit log</h1>
          <div className="muted small">last {events.length} events · newest first · links are never recorded</div>
        </div>
        <a className="btn btn-quiet" href="/" aria-label="Back">←</a>
      </header>
      {events.length === 0 ? (
        <p className="muted">Nothing yet. Every restart, fetch, Claude start/stop/link reveal and Face ID check lands here.</p>
      ) : (
        <ul className="audit">
          {events.map((e, i) => (
            <li key={`${e.at}-${i}`} className={`audit-row ${e.ok ? '' : 'audit-fail'}`}>
              <span className={`dot ${e.ok ? 'ok' : 'bad'}`} aria-hidden="true" />
              <div className="audit-main">
                <div>
                  <strong>{e.verb}</strong>
                  {e.server && <span className="mono"> {e.server}{e.project ? `/${e.project}` : ''}</span>}
                  {e.arg && <span className="mono muted"> {e.arg.length > 12 ? `${e.arg.slice(0, 8)}…` : e.arg}</span>}
                </div>
                {e.detail && <div className="muted small">{e.detail}</div>}
              </div>
              <div className="muted small mono audit-when">
                {new Date(e.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                {typeof e.ms === 'number' && <div>{(e.ms / 1000).toFixed(1)} s</div>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
