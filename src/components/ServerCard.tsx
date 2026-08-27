'use client';

import type { ProjectStatus, ServerStatus } from '@/lib/status';
import type { Pm2Process } from '@/lib/parse/pm2';
import { needsStepUp } from '@/lib/policy';
import { bytes, relativeTime, uptime } from './format';
import type { UIAction } from './Sheets';

function statusClass(status: string): string {
  if (status === 'online') return 'ok';
  if (status === 'launching' || status === 'stopping' || status === 'waiting restart') return 'warn';
  return 'bad';
}

type Act = (a: UIAction) => void;
export interface DeployHandlers {
  onDeploy: (server: ServerStatus, p: ProjectStatus) => void;
  onViewDeploy: (job: { jobId: string; project: string; branch: string }) => void;
  onLogs: (server: string, project: string) => void;
}

function mk(server: ServerStatus, project: string, verb: UIAction['verb'], title: string, arg?: string): UIAction {
  return {
    verb, server: server.id, project, arg, env: server.env, title,
    detail: `${project} on ${server.id} · ${server.env}`,
    stepUp: needsStepUp(server.env, verb),
  };
}

function ProcessRow({ p, server, project, busy, onAction }: { p: Pm2Process; server: ServerStatus; project: string | null; busy: boolean; onAction: Act }) {
  return (
    <li className="proc">
      <span className={`dot ${statusClass(p.status)}`} aria-hidden="true" />
      <span className="proc-name">{p.name}<span className="muted mono"> #{p.id}</span></span>
      <span className="proc-meta mono">
        {p.status === 'online' ? uptime(p.uptimeMs) : p.status}
        <span className="sep">·</span>{bytes(p.memoryBytes)}
        {p.restarts > 0 && <><span className="sep">·</span><span className={p.restarts > 5 ? 'warn-text' : ''}>↻{p.restarts}</span></>}
      </span>
      {project && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAction(mk(server, project, 'pm2-restart', `Restart ${p.name}`))}>
          Restart
        </button>
      )}
    </li>
  );
}

function ProjectBlock({ p, server, busy, onAction, deploy }: { p: ProjectStatus; server: ServerStatus; busy: boolean; onAction: Act; deploy: DeployHandlers }) {
  const g = p.git;
  const running = p.rc === 'running';
  const deploying = p.deploying;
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
          <span className={`dot ${running ? 'ok' : p.rc === 'stopped' ? 'idle' : 'bad'}`} aria-hidden="true" />
          Claude {p.rc}
        </span>
      </div>

      <div className="actions">
        {running ? (
          <>
            <button type="button" className="btn btn-sm btn-accent" disabled={busy} onClick={() => onAction(mk(server, p.name, 'rc-link', `Show Claude link · ${p.name}`))}>Link</button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAction(mk(server, p.name, 'rc-stop', `Stop Claude · ${p.name}`))}>Stop</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-sm btn-accent" disabled={busy} onClick={() => onAction(mk(server, p.name, 'rc-start', `Start Claude · ${p.name}`, 'new'))}>New session</button>
            <button type="button" className="btn btn-sm" disabled={busy || p.sessions.length === 0} onClick={() => onAction(mk(server, p.name, 'rc-start', `Resume latest · ${p.name}`, 'latest'))}>Resume latest</button>
          </>
        )}
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAction(mk(server, p.name, 'git-fetch', `git fetch · ${p.name}`))}>Fetch</button>
        <button type="button" className="btn btn-sm" onClick={() => deploy.onLogs(server.id, p.name)}>Logs</button>
        {deploying ? (
          <button type="button" className="btn btn-sm btn-deploying" onClick={() => deploy.onViewDeploy({ jobId: deploying.jobId, project: p.name, branch: deploying.branch })}>
            <span className="dot warn" aria-hidden="true" /> Deploying {deploying.branch} · view
          </button>
        ) : (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => deploy.onDeploy(server, p)}>Deploy</button>
        )}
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
                <div className="session-main">
                  <div className="session-title">{s.title}</div>
                  <div className="muted small mono">
                    {relativeTime(s.lastAt)}
                    {s.gitBranch && <><span className="sep">·</span>{s.gitBranch}</>}
                    <span className="sep">·</span>{s.turns} turns
                    <span className="sep">·</span>{s.id.slice(0, 8)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || running}
                  title={running ? 'Stop the running session first' : 'Resume this session with Remote Control'}
                  onClick={() => onAction(mk(server, p.name, 'rc-start', `Resume session · ${p.name}`, s.id))}
                >
                  Resume
                </button>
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

export function ServerCard({ server, busy, onAction, deploy }: { server: ServerStatus; busy: boolean; onAction: Act; deploy: DeployHandlers }) {
  const projectByPm2 = new Map(server.projects.map((p) => [p.pm2, p.name]));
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
            : (
              <ul className="procs">
                {server.processes.map((p) => (
                  <ProcessRow key={p.id} p={p} server={server} project={projectByPm2.get(p.name) ?? null} busy={busy} onAction={onAction} />
                ))}
              </ul>
            )}
          {server.projects.map((p) => <ProjectBlock key={p.name} p={p} server={server} busy={busy} onAction={onAction} deploy={deploy} />)}
        </>
      )}
    </article>
  );
}
