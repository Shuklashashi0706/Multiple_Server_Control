'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { StatusSnapshot } from '@/lib/status';
import { ServerCard } from './ServerCard';
import { relativeTime } from './format';
import { ConfirmSheet, DeployPanel, DeploySheet, LinkSheet, LogsPanel, Toast, type DeployPick, type UIAction } from './Sheets';
import { PasskeyRequiredError, performAction, startDeploy, stepUp } from './client-api';

const POLL_MS = 20_000;

type Net = 'ok' | 'offline' | 'error';

export function Dashboard({ userEmail }: { userEmail: string }) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<StatusSnapshot | null>(null);
  const [net, setNet] = useState<Net>('ok');
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [pending, setPending] = useState<UIAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ link: string; project: string } | null>(null);
  const [pick, setPick] = useState<DeployPick | null>(null);
  const [panel, setPanel] = useState<{ jobId: string; project: string; branch: string } | null>(null);
  const [logs, setLogs] = useState<{ server: string; project: string } | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), kind === 'ok' ? 3000 : 6000);
  }, []);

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
        if (document.visibilityState === 'visible' && !busy) await load();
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
  }, [load, busy]);

  const confirm = useCallback(async () => {
    if (!pending) return;
    const a = pending;
    setBusy(true);
    try {
      const action = { verb: a.verb, server: a.server, project: a.project, arg: a.arg };
      const token = a.stepUp ? await stepUp(action) : undefined;
      const r = await performAction(action, token);
      setPending(null);
      if (!r.ok) {
        say('err', r.error ?? `${a.title} failed`);
      } else if (r.link) {
        setLink({ link: r.link, project: a.project });
      } else if (a.verb === 'rc-start') {
        say('err', 'Claude started but printed no link yet — tap Link in a few seconds.');
      } else {
        say('ok', `${a.title} — done${r.ms ? ` in ${(r.ms / 1000).toFixed(1)} s` : ''}`);
      }
      void load(true);
    } catch (e) {
      if (e instanceof PasskeyRequiredError) {
        setPending(null);
        router.push('/settings/passkey');
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      say('err', /abort|cancel|NotAllowed/i.test(msg) ? 'Face ID cancelled.' : msg);
    } finally {
      setBusy(false);
    }
  }, [pending, load, say, router]);

  const deployNow = useCallback(async (branch: string) => {
    if (!pick) return;
    const p = pick;
    setBusy(true);
    try {
      const token = await stepUp({ verb: 'deploy', server: p.server, project: p.project, arg: branch });
      const { jobId } = await startDeploy(p.server, p.project, branch, token);
      setPick(null);
      setPanel({ jobId, project: p.project, branch });
      void load(true);
    } catch (e) {
      if (e instanceof PasskeyRequiredError) { setPick(null); router.push('/settings/passkey'); return; }
      const msg = e instanceof Error ? e.message : String(e);
      say('err', /abort|cancel|NotAllowed/i.test(msg) ? 'Face ID cancelled.' : msg);
    } finally {
      setBusy(false);
    }
  }, [pick, load, say, router]);

  const closePanel = useCallback(() => { setPanel(null); void load(true); }, [load]);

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
          {net === 'offline' ? 'You are offline.' : 'Cannot reach the dashboard. Is Tailscale switched on?'}
        </div>
      )}

      {!snapshot && loading && (
        <div className="cards" aria-busy="true">
          <div className="card skeleton" /><div className="card skeleton" />
        </div>
      )}

      {snapshot && (
        <div className="cards">
          {snapshot.servers.map((s) => (
            <ServerCard
              key={s.id}
              server={s}
              busy={busy}
              onAction={setPending}
              deploy={{
                onDeploy: (server, p) => setPick({ server: server.id, project: p.name, env: server.env, branches: p.branches, current: p.git?.branch ?? null }),
                onViewDeploy: setPanel,
                onLogs: (server, project) => setLogs({ server, project }),
              }}
            />
          ))}
        </div>
      )}

      <footer className="foot muted small">
        {userEmail} · <a href="/audit">audit log</a> · <a href="/settings/passkey">passkeys</a> · <a href="/api/auth/signout">sign out</a>
      </footer>

      {pending && <ConfirmSheet action={pending} busy={busy} onCancel={() => setPending(null)} onConfirm={confirm} />}
      {link && <LinkSheet link={link.link} project={link.project} onClose={() => setLink(null)} />}
      {pick && <DeploySheet pick={pick} busy={busy} onCancel={() => setPick(null)} onConfirm={deployNow} />}
      {panel && <DeployPanel jobId={panel.jobId} project={panel.project} branch={panel.branch} onClose={closePanel} />}
      {logs && <LogsPanel server={logs.server} project={logs.project} onClose={() => setLogs(null)} />}
      <Toast toast={toast} />
    </main>
  );
}
