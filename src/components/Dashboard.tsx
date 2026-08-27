'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { StatusSnapshot } from '@/lib/status';
import { ServerCard } from './ServerCard';
import { relativeTime } from './format';

const POLL_MS = 20_000;

type Net = 'ok' | 'offline' | 'error';

export function Dashboard({ userEmail }: { userEmail: string }) {
  const [snapshot, setSnapshot] = useState<StatusSnapshot | null>(null);
  const [net, setNet] = useState<Net>('ok');
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/status${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' });
      if (res.status === 401) { window.location.href = '/login'; return; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSnapshot((await res.json()) as StatusSnapshot);
      setNet('ok');
    } catch {
      setNet(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  // Poll while the tab is visible; stop when the phone locks or the app is backgrounded.
  useEffect(() => {
    let cancelled = false;
    const schedule = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === 'visible') await load();
        schedule();
      }, POLL_MS);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    const clock = setInterval(() => setTick((t) => t + 1), 15_000);
    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(clock);
    };
  }, [load]);

  const generated = snapshot?.generatedAt;
  const online = snapshot?.servers.filter((s) => s.reachable).length ?? 0;
  const total = snapshot?.servers.length ?? 0;

  return (
    <main className="app">
      <header className="topbar">
        <div>
          <h1>Servers</h1>
          <div className="muted small" data-tick={tick}>
            {generated ? `updated ${relativeTime(generated)}` : loading ? 'loading…' : '—'}
            {total > 0 && ` · ${online}/${total} reachable`}
          </div>
        </div>
        <button type="button" className="btn btn-quiet" onClick={() => load(true)} disabled={loading} aria-label="Refresh">
          {loading ? '…' : '↻'}
        </button>
      </header>

      {net !== 'ok' && (
        <div className="banner" role="alert">
          {net === 'offline'
            ? 'You are offline.'
            : 'Cannot reach the dashboard. Is Tailscale switched on?'}
        </div>
      )}

      {!snapshot && loading && (
        <div className="cards" aria-busy="true">
          <div className="card skeleton" /><div className="card skeleton" /><div className="card skeleton" />
        </div>
      )}

      {snapshot && (
        <div className="cards">
          {snapshot.servers.map((s) => <ServerCard key={s.id} server={s} />)}
        </div>
      )}

      <footer className="foot muted small">
        signed in as {userEmail} · <a href="/api/auth/signout">sign out</a>
      </footer>
    </main>
  );
}
