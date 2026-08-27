import type { ProjectStatus, ServerStatus } from '@/lib/status';
import type { Pm2Process } from '@/lib/parse/pm2';
import { bytes, relativeTime, uptime } from './format';

function statusClass(status: string): string {
  if (status === 'online') return 'ok';
  if (status === 'launching' || status === 'stopping' || status === 'waiting restart') return 'warn';
  return 'bad';
}

function ProcessRow({ p }: { p: Pm2Process }) {
  return (
    <li className="proc">
      <span className={`dot ${statusClass(p.status)}`} aria-hidden="true" />
      <span className="proc-name">{p.name}<span className="muted mono"> #{p.id}</span></span>
      <span className="proc-meta mono">
        {p.status === 'online' ? uptime(p.uptimeMs) : p.status}
        <span className="sep">·</span>{bytes(p.memoryBytes)}
        {p.restarts > 0 && <><span className="sep">·</span><span className={p.restarts > 5 ? 'warn-text' : ''}>↻{p.restarts}</span></>}
      </span>
    </li>
  );
}

function ProjectBlock({ p }: { p: ProjectStatus }) {
  const g = p.git;
  return (
    <section className="project">
      <div className="project-head">
        <span className="project-name">{p.name}</span>
        {g && (
          <span className="mono small">
            {g.detached ? 'detached' : g.branch ?? '?'}
            {g.ahead > 0 && <span className="ok-text"> ↑{g.ahead}</span>}
            {g.behind > 0 && <span className="warn-text"> ↓{g.behind}</span>}
            {g.dirty > 0 && <span className="warn-text"> ±{g.dirty}</span>}
          </span>
        )}
        <span className={`rc rc-${p.rc}`}>
          <span className={`dot ${p.rc === 'running' ? 'ok' : p.rc === 'stopped' ? 'idle' : 'bad'}`} aria-hidden="true" />
          Claude {p.rc}
        </span>
      </div>

      {p.commits.length > 0 && (
        <ol className="commits">
          {p.commits.map((c) => (
            <li key={c.sha}>
              <span className="mono muted">{c.short}</span>
              <span className="commit-subject">{c.subject}</span>
              <span className="muted small">{relativeTime(c.at)}</span>
            </li>
          ))}
        </ol>
      )}

      <details className="sessions">
        <summary>
          Claude sessions <span className="muted">({p.sessions.length})</span>
        </summary>
        {p.sessions.length === 0 ? (
          <p className="muted small">No sessions for this project yet.</p>
        ) : (
          <ul className="session-list">
            {p.sessions.map((s) => (
              <li key={s.id} className="session">
                <div className="session-title">{s.title}</div>
                <div className="muted small mono">
                  {relativeTime(s.lastAt)}
                  {s.gitBranch && <><span className="sep">·</span>{s.gitBranch}</>}
                  <span className="sep">·</span>{s.turns} turns
                  <span className="sep">·</span>{s.id.slice(0, 8)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </details>

      {p.errors.length > 0 && (
        <ul className="errors">
          {p.errors.map((e, i) => <li key={i} className="small">{e}</li>)}
        </ul>
      )}
    </section>
  );
}

export function ServerCard({ server }: { server: ServerStatus }) {
  return (
    <article className={`card env-${server.env} ${server.reachable ? '' : 'unreachable'}`}>
      <header className="card-head">
        <h2>{server.id}</h2>
        <span className={`pill pill-${server.env}`}>{server.env}</span>
        <span className="muted small mono host">{server.host}</span>
      </header>

      {!server.reachable ? (
        <div className="unreach">
          <strong>Unreachable.</strong> <span className="small">{server.error}</span>
        </div>
      ) : (
        <>
          {server.processes.length === 0
            ? <p className="muted small">No pm2 processes.</p>
            : <ul className="procs">{server.processes.map((p) => <ProcessRow key={p.id} p={p} />)}</ul>}
          {server.projects.map((p) => <ProjectBlock key={p.name} p={p} />)}
        </>
      )}
    </article>
  );
}
