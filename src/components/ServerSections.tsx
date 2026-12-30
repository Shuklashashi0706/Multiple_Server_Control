'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ProcessList, ProjectList } from '@/lib/status';
import type { Env } from '@/lib/policy';
import { FolderSheet } from './FolderSheet';
import { bytes, relativeTime, uptime } from './format';
import { LogsPanel, ProcessSheet } from './Sheets';
import { ActionSheets, buildAction, restartDetail, useActionRunner } from './useActionRunner';
import { useClock, usePolling } from './usePolling';

const PROCESS_POLL_MS = 15_000;
const PROJECT_POLL_MS = 30_000;

function statusClass(status: string): string {
  if (status === 'online') return 'ok';
  if (status === 'launching' || status === 'stopping' || status === 'waiting restart') return 'warn';
  return 'bad';
}

/**
 * A <details> section that fetches when first opened, then keeps itself fresh while it is open and
 * the tab is visible. `refreshToken` forces a reload (after an action) without collapsing it.
 */
function Section<T>({
  title,
  count,
  url,
  pollMs,
  refreshToken,
  render,
}: {
  title: string;
  count?: number;
  url: string;
  pollMs: number;
  refreshToken: number;
  render: (data: T) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (r.status === 401) { window.location.href = '/login'; return; }
      const j = await r.json();
      if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(j as T);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [url]);

  // First open, and every action that changes something, refresh the contents.
  useEffect(() => {
    if (open) void load();
  }, [open, refreshToken, load]);

  usePolling(open, load, pollMs);

  return (
    <details className="panel" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span className="panel-title">{title}</span>
        {count !== undefined && <span className="muted"> ({count})</span>}
        {loading && <span className="muted small"> · refreshing…</span>}
      </summary>
      <div className="panel-body">
        {error && <div className="unreach small">{error}</div>}
        {data ? render(data) : !error && <p className="muted small">Loading…</p>}
      </div>
    </details>
  );
}

function Freshness({ at, onRefresh }: { at: string; onRefresh: () => void }) {
  useClock();
  return (
    <p className="muted small freshness">
      updated {relativeTime(at)} ·{' '}
      <button type="button" className="linkish" onClick={onRefresh}>refresh now</button>
    </p>
  );
}

export function ServerSections({ serverId, serverName, env, projectCount }: { serverId: string; serverName: string; env: Env; projectCount: number }) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  const [logs, setLogs] = useState<{ process: string } | null>(null);
  const [proc, setProc] = useState<ProcessList['processes'][number] | null>(null);
  const [sameName, setSameName] = useState(1);
  const [token, setToken] = useState(0);
  const bump = useCallback(() => setToken((k) => k + 1), []);
  const runner = useActionRunner(bump);

  return (
    <div className="stack">
      <Section<ProcessList>
        title="Processes"
        url={`/api/servers/${serverId}/processes?fresh=1`}
        pollMs={PROCESS_POLL_MS}
        refreshToken={token}
        render={(d) =>
          !d.reachable ? (
            <div className="unreach">
              <strong>Unreachable.</strong> <span className="small">{d.error}</span>
            </div>
          ) : d.processes.length === 0 ? (
            <p className="muted small">pm2 is running nothing on this server.</p>
          ) : (
            <>
              <ul className="procs">
                {d.processes.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="row-btn proc" onClick={() => { setSameName(d.processes.filter((q) => q.name === p.name).length); setProc(p); }}>
                      <span className={`dot ${statusClass(p.status)}`} aria-hidden="true" />
                      <span className="proc-name">{p.name}</span>
                      <span className="proc-meta mono">
                        {p.status === 'online' ? uptime(p.uptimeMs) : p.status}
                        <span className="sep">·</span>{bytes(p.memoryBytes)}
                        {p.restarts > 5 && <><span className="sep">·</span><span className="warn-text">↻{p.restarts}</span></>}
                      </span>
                      <span className="chev" aria-hidden="true">›</span>
                    </button>
                  </li>
                ))}
              </ul>
              <Freshness at={d.fetchedAt} onRefresh={bump} />
            </>
          )
        }
      />

      <Section<ProjectList>
        title="Projects"
        count={projectCount}
        url={`/api/servers/${serverId}/projects`}
        pollMs={PROJECT_POLL_MS}
        refreshToken={token}
        render={(d) => (
            <>
              {d.projects.length === 0 && <p className="muted small">No projects added on this server yet.</p>}
              <ul className="projects">
                {d.projects.map((p) => (
                  <li key={p.name}>
                    <Link href={`/s/${serverId}/${p.name}`} className="project-row">
                      <span className="project-main">
                        <span className="project-name">{p.name}</span>
                        <span className="muted small mono dirline">{p.dir}</span>
                      </span>
                      <span className="project-meta mono small">
                        {p.error ? (
                          <span className="warn-text">unreadable</span>
                        ) : (
                          <>
                            {p.branch ?? 'detached'}
                            {p.ahead > 0 && <span className="ok-text"> ↑{p.ahead}</span>}
                            {p.behind > 0 && <span className="warn-text"> ↓{p.behind}</span>}
                            {p.dirty > 0 && <span className="warn-text"> ±{p.dirty}</span>}
                          </>
                        )}
                        {p.rc === 'running' && <span className="ok-text"> · claude</span>}
                        {p.deploying && <span className="warn-text"> · deploying</span>}
                      </span>
                      <span className="chev" aria-hidden="true">›</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn btn-block btn-accent" onClick={() => setPicking(true)}>Add or remove folders</button>
              <Freshness at={d.fetchedAt} onRefresh={bump} />
            </>
        )}
      />

      {picking && (
        <FolderSheet serverId={serverId} serverName={serverName} onClose={() => setPicking(false)} onChanged={() => { bump(); router.refresh(); }} />
      )}
      {proc && (
        <ProcessSheet
          p={proc}
          sameName={sameName}
          onClose={() => setProc(null)}
          onLogs={() => { setLogs({ process: proc.name }); setProc(null); }}
          onRestart={() => {
            runner.setPending(buildAction({ verb: 'pm2-restart', server: serverId, target: proc.name, env, title: `Restart ${proc.name}`, detail: restartDetail(proc.name, serverId, env, sameName) }));
            setProc(null);
          }}
        />
      )}
      {logs && <LogsPanel server={serverId} process={logs.process} onClose={() => setLogs(null)} />}
      <ActionSheets runner={runner} />
    </div>
  );
}
