'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { RunningSessions } from '@/lib/status';
import { relativeTime } from './format';
import { ActionSheets, buildAction, useActionRunner } from './useActionRunner';
import { useClock, usePolling } from './usePolling';

const POLL_MS = 20_000;

/** One place to see every running Claude session and stop it, without opening each project. */
export function RunningSessionsView() {
  const [d, setD] = useState<RunningSessions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const r = await fetch('/api/claude/running', { cache: 'no-store' });
      if (r.status === 401) { window.location.href = '/login'; return; }
      const j = await r.json();
      if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
      setD(j as RunningSessions);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  usePolling(true, load, POLL_MS);
  useClock();

  const runner = useActionRunner(load);

  if (loading && !d) return <p className="muted">Checking every server…</p>;
  if (error && !d) return <div className="unreach">{error}</div>;
  if (!d) return null;

  return (
    <div className="stack">
      {d.unreachable.length > 0 && (
        <div className="unreach small">
          Could not ask {d.unreachable.map((u) => u.server).join(', ')} — this list may be incomplete.
          <div className="muted">{d.unreachable[0]?.error}</div>
        </div>
      )}

      {d.sessions.length === 0 ? (
        <p className="muted">No Claude sessions are running on any server.</p>
      ) : (
        <ul className="projects">
          {d.sessions.map((s) => (
            <li key={`${s.server}/${s.project}`}>
              <div className="session-row">
                <Link href={`/s/${s.server}/${s.project}`} className="session-link">
                  <span className="project-name">{s.project}</span>
                  <span className="muted small mono dirline">{s.serverLabel} · {s.dir}</span>
                </Link>
                <span className="proc-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-accent"
                    disabled={runner.busy}
                    onClick={() => runner.setPending(buildAction({
                      verb: 'rc-link', server: s.server, target: s.project, env: s.env,
                      title: `Show Claude link · ${s.project}`,
                    }))}
                  >
                    Link
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={runner.busy}
                    onClick={() => runner.setPending(buildAction({
                      verb: 'rc-stop', server: s.server, target: s.project, env: s.env,
                      title: `Stop Claude · ${s.project}`,
                    }))}
                  >
                    Stop
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="muted small freshness">
        {d.sessions.length} running · updated {relativeTime(d.fetchedAt)}
        {loading && ' · refreshing…'}
        {' · '}
        <button type="button" className="linkish" onClick={() => void load()} disabled={loading}>refresh now</button>
      </p>

      <ActionSheets runner={runner} />
    </div>
  );
}
