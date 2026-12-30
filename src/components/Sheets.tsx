'use client';

import { useEffect, useRef, useState } from 'react';
import type { Env } from '@/lib/policy';
import { HDR, renameSession } from './client-api';
import { bytes, relativeTime, uptime } from './format';

interface SheetActionLike {
  verb: string;
  target: string;
  env: Env;
  title: string;
  detail: string;
}

export function Sheet({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

export function ConfirmSheet({ action, stepUp, busy, onCancel, onConfirm }: { action: SheetActionLike; stepUp: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Sheet onClose={busy ? () => {} : onCancel} label={action.title}>
      <h2 className="sheet-title">{action.title}</h2>
      <p className={`sheet-detail ${action.env === 'production' ? 'prod-text' : 'muted'}`}>{action.detail}</p>
      {action.verb === 'rc-start' && (
        <p className="muted small">Starts Claude Code in tmux on the server and fetches its Remote Control link. Takes a few seconds.</p>
      )}
      {action.verb === 'rc-stop' && <p className="muted small">Sends Ctrl-C to the session and closes the tmux window.</p>}
      {action.verb === 'git-pull' && (
        <p className="muted small">
          <code>git pull --ff-only</code> fetches first, so it can bring in commits the ↓ count does not show
          yet — that count is only as fresh as the last fetch. Fast-forward only: git refuses rather than
          merging, rebasing, or discarding uncommitted work. The running process keeps serving the old code
          until you restart it.
        </p>
      )}
      {action.verb === 'git-checkout' && (
        <p className="muted small">Switches the files on disk. Nothing is installed, built or restarted.</p>
      )}
      {stepUp && <p className="muted small">Asks for Face ID once per sign-in.</p>}
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className={`btn btn-primary ${action.env === 'production' ? 'btn-prod' : ''}`} onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : 'Confirm'}
        </button>
      </div>
    </Sheet>
  );
}

export function LinkSheet({ link, project, onClose }: { link: string; project: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const isEnv = link.includes('environment=');
  return (
    <Sheet onClose={onClose} label="Remote Control link">
      <h2 className="sheet-title">Claude is ready · {project}</h2>
      <p className="muted small">
        {isEnv
          ? 'This link opens the project in the Claude app, where you start a session in that directory.'
          : 'This link opens the resumed session in the Claude app.'}
        {' '}Treat it like a password: it gives an agent shell access on the server.
      </p>
      <code className="link-box">{link}</code>
      <div className="sheet-actions">
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard unavailable */ }
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        <a className="btn btn-primary" href={link} target="_blank" rel="noopener noreferrer">Open in Claude</a>
      </div>
      <button type="button" className="btn btn-quiet btn-block" onClick={onClose}>Close</button>
    </Sheet>
  );
}

export interface DeployPick {
  server: string;
  project: string;
  env: Env;
  branches: string[];
  current: string | null;
}

export function DeploySheet({ pick, busy, onCancel, onConfirm }: { pick: DeployPick; busy: boolean; onCancel: () => void; onConfirm: (branch: string) => void }) {
  const [branch, setBranch] = useState(() => (pick.current && pick.branches.includes(pick.current) ? pick.current : pick.branches[0] ?? ''));
  return (
    <Sheet onClose={busy ? () => {} : onCancel} label={`Deploy ${pick.project}`}>
      <h2 className="sheet-title">Deploy {pick.project}</h2>
      <p className={`sheet-detail ${pick.env === 'production' ? 'prod-text' : 'muted'}`}>on {pick.server} · {pick.env}</p>
      <div className="branches" role="radiogroup" aria-label="Branch">
        {pick.branches.map((b) => (
          <label key={b} className={`branch ${b === branch ? 'branch-on' : ''}`}>
            <input type="radio" name="branch" value={b} checked={b === branch} onChange={() => setBranch(b)} />
            <span className="mono">{b}</span>
            {b === pick.current && <span className="muted small"> · currently checked out</span>}
          </label>
        ))}
      </div>
      <p className="muted small">Runs the repo&apos;s <code>deploy.sh</code> if it has one; otherwise fetch → checkout → pull → pm2 restart, with no install or build.</p>
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className={`btn btn-primary ${pick.env === 'production' ? 'btn-prod' : ''}`} onClick={() => onConfirm(branch)} disabled={busy || !branch}>
          {busy ? 'Starting…' : 'Deploy'}
        </button>
      </div>
    </Sheet>
  );
}

interface DoneInfo { status: 'succeeded' | 'failed'; exitCode: number | null; ms: number; error?: string }

export function DeployPanel({ jobId, project, branch, onClose, title, onStop }: { jobId: string; project: string; branch: string; onClose: () => void; /** Set for a command instead of a deploy. */ title?: string; onStop?: () => Promise<void> }) {
  const [lines, setLines] = useState<string[]>([]);
  const [done, setDone] = useState<DoneInfo | null>(null);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const box = useRef<HTMLPreElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const es = new EventSource(`/api/deploy/${jobId}/stream`);
    es.addEventListener('meta', (e) => setStartedAt((JSON.parse((e as MessageEvent).data) as { startedAt: string }).startedAt));
    es.addEventListener('line', (e) => {
      const { index, text } = JSON.parse((e as MessageEvent).data) as { index: number; text: string };
      setLines((prev) => { if (index < prev.length && prev[index] !== undefined) return prev; const next = prev.slice(); next[index] = text; return next; });
    });
    es.addEventListener('done', (e) => { setDone(JSON.parse((e as MessageEvent).data) as DoneInfo); setLost(false); es.close(); });
    es.onerror = () => setLost(true); // EventSource reconnects by itself with Last-Event-ID
    es.onopen = () => setLost(false);
    return () => es.close();
  }, [jobId]);

  useEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);

  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [done]);

  const elapsedS = done ? Math.round(done.ms / 1000) : startedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)) : 0;
  const state = done ? done.status : lost ? 'reconnecting' : 'running';

  return (
    <Sheet onClose={onClose} label={title ?? `Deploy ${project}`}>
      <div className="deploy-head">
        <div>
          <h2 className="sheet-title">{title ?? <>Deploy {project} <span className="mono muted">→ {branch}</span></>}</h2>
          <div className="small muted">{elapsedS}s{done && done.exitCode !== null ? ` · exit ${done.exitCode}` : ''}</div>
        </div>
        <span className={`pill pill-${state}`}>{state}</span>
      </div>
      <pre
        ref={box}
        className="deploy-log"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
      >
        {lines.length === 0 ? (done ? '(no output)' : 'waiting for output…') : lines.map((l) => l ?? '').join('\n')}
      </pre>
      {done?.error && <p className="small" style={{ color: 'var(--bad)' }}>{done.error}</p>}
      {note && <p className="small muted">{note}</p>}
      {onStop && (
        <div className="sheet-actions">
          <button
            type="button"
            className="btn"
            disabled={lines.length === 0}
            onClick={async () => {
              try { await navigator.clipboard.writeText(lines.join('\n')); setNote('Output copied.'); } catch { setNote('Could not copy.'); }
            }}
          >
            Copy output
          </button>
          <button type="button" className="btn" disabled={done !== null} onClick={() => { setNote('Stopping…'); onStop().then(() => setNote(null), (e: Error) => setNote(e.message)); }}>
            Stop
          </button>
        </div>
      )}
      <button type="button" className="btn btn-block" onClick={onClose}>{done ? 'Close' : 'Close (keeps running)'}</button>
    </Sheet>
  );
}

const MAX_CLIENT_LINES = 2000;

/** Logs for one pm2 process: snapshot, then an optional live tail. Secrets are masked server-side. */
export function LogsPanel({ server, process, onClose }: { server: string; process: string; onClose: () => void }) {
  const [lines, setLines] = useState<string[]>([]);
  const [redacted, setRedacted] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [liveState, setLiveState] = useState<'off' | 'on' | 'ended'>('off');
  const box = useRef<HTMLPreElement>(null);
  const stick = useRef(true);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch(`/api/logs?server=${encodeURIComponent(server)}&process=${encodeURIComponent(process)}`, { headers: HDR, cache: 'no-store' });
      const j = (await r.json()) as { lines?: string[]; redacted?: number; truncated?: boolean; error?: string };
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setLines(j.lines ?? []);
      setRedacted(j.redacted ?? 0);
      setTruncated(!!j.truncated);
      stick.current = true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [server, process]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!live) { setLiveState('off'); return; }
    const es = new EventSource(`/api/logs/tail?server=${encodeURIComponent(server)}&process=${encodeURIComponent(process)}`);
    setLiveState('on');
    es.addEventListener('line', (e) => {
      const { text } = JSON.parse((e as MessageEvent).data) as { text: string };
      setLines((prev) => (prev.length >= MAX_CLIENT_LINES ? [...prev.slice(-MAX_CLIENT_LINES + 1), text] : [...prev, text]));
    });
    es.addEventListener('end', () => { setLiveState('ended'); es.close(); });
    es.addEventListener('error', (e) => {
      const d = (e as MessageEvent).data as string | undefined;
      if (d) { try { setError((JSON.parse(d) as { message: string }).message); } catch { /* not ours */ } }
    });
    return () => es.close();
  }, [live, server, process]);

  useEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);

  return (
    <Sheet onClose={onClose} label={`Logs ${process}`}>
      <div className="deploy-head">
        <div>
          <h2 className="sheet-title">Logs · {process}</h2>
          <div className="small muted">
            {loading ? 'loading…' : `${lines.length} lines`}
            {redacted > 0 && ` · ${redacted} secret${redacted === 1 ? '' : 's'} masked`}
            {truncated && ' · trimmed to the last 400'}
            {liveState === 'ended' && ' · live tail ended (10 min cap)'}
          </div>
        </div>
        <button type="button" className={`btn btn-sm ${live ? 'btn-accent' : ''}`} onClick={() => setLive((v) => !v)} aria-pressed={live}>
          {live ? '● Live' : 'Follow live'}
        </button>
      </div>
      {error && <p className="small" style={{ color: 'var(--bad)' }}>{error}</p>}
      <pre
        ref={box}
        className="deploy-log"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
      >
        {loading && lines.length === 0 ? 'loading…' : lines.length === 0 ? '(no output)' : lines.join('\n')}
      </pre>
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={() => void load()} disabled={loading}>Reload</button>
        <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
      </div>
    </Sheet>
  );
}

/** Tapping a process row opens this: the full detail that will not fit on a phone row, plus actions. */
export function ProcessSheet({
  p,
  onLogs,
  onRestart,
  onClose,
  sameName = 1,
}: {
  p: { name: string; id: number; status: string; pid: number | null; uptimeMs: number | null; memoryBytes: number | null; cpu: number | null; restarts: number; cwd: string | null };
  onLogs: () => void;
  onRestart: () => void;
  onClose: () => void;
  /** How many processes share this name; pm2 restarts all of them together. */
  sameName?: number;
}) {
  return (
    <Sheet onClose={onClose} label={p.name}>
      <h2 className="sheet-title">{p.name}</h2>
      <dl className="kv">
        <div><dt>status</dt><dd className={p.status === 'online' ? 'ok-text' : 'warn-text'}>{p.status}</dd></div>
        <div><dt>uptime</dt><dd className="mono">{uptime(p.uptimeMs)}</dd></div>
        <div><dt>memory</dt><dd className="mono">{bytes(p.memoryBytes)}</dd></div>
        <div><dt>cpu</dt><dd className="mono">{p.cpu == null ? '—' : `${p.cpu}%`}</dd></div>
        <div><dt>restarts</dt><dd className="mono">{p.restarts}</dd></div>
        <div><dt>pm2 id / pid</dt><dd className="mono">#{p.id} / {p.pid ?? '—'}</dd></div>
      </dl>
      {p.cwd && <p className="muted small mono breakall">{p.cwd}</p>}
      {sameName > 1 && <p className="warn-text small">{sameName} processes are named {p.name}. Restart restarts all of them.</p>}
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={onLogs}>Logs</button>
        <button type="button" className="btn btn-primary" onClick={onRestart}>Restart</button>
      </div>
      <button type="button" className="btn btn-quiet btn-block" onClick={onClose}>Close</button>
    </Sheet>
  );
}

/** Tapping a branch row opens this: what the branch is, and the option to check it out. */
export function BranchSheet({
  branch,
  deployable,
  dirty,
  onCheckout,
  onDeploy,
  onClose,
}: {
  branch: { name: string; at: string; author: string; subject: string; current: boolean };
  deployable: boolean;
  dirty: number;
  onCheckout: () => void;
  onDeploy: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet onClose={onClose} label={branch.name}>
      <h2 className="sheet-title mono breakall">{branch.name}</h2>
      <p className="muted small">{branch.subject}</p>
      <p className="muted small">last commit {relativeTime(branch.at)} by {branch.author}</p>
      {branch.current ? (
        <p className="ok-text small">Already checked out.</p>
      ) : dirty > 0 ? (
        <p className="warn-text small">
          {dirty} uncommitted change{dirty === 1 ? '' : 's'} in the working tree — git will refuse the switch
          rather than discard them.
        </p>
      ) : (
        <p className="muted small">
          Switches the files on disk only. Nothing is installed, built or restarted, so the running process keeps
          serving the old code until you restart or deploy it.
        </p>
      )}
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={branch.current} onClick={onCheckout}>
          Check out
        </button>
      </div>
      {deployable && !branch.current && (
        <button type="button" className="btn btn-block" onClick={onDeploy}>Deploy this branch instead</button>
      )}
    </Sheet>
  );
}

export function RenameSheet({ server, project, session, onClose, onDone, onError }: { server: string; project: string; session: { id: string; title: string }; onClose: () => void; onDone: () => void; onError: (e: unknown) => void }) {
  const [title, setTitle] = useState(session.title);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await renameSession(server, project, session.id, title.trim());
      onDone();
    } catch (e) {
      onError(e);
      setBusy(false);
    }
  };
  return (
    <Sheet onClose={busy ? () => {} : onClose} label="Rename session">
      <h2 className="sheet-title">Rename session</h2>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="field">
          <span className="small muted">Name</span>
          <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} autoComplete="off" autoFocus onFocus={(e) => e.currentTarget.select()} />
        </label>
        <p className="muted small">VS Code uses the same name. If its session list is already open, refresh it to see the change.</p>
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !title.trim() || title.trim() === session.title}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
}

export function Toast({ toast }: { toast: { kind: 'ok' | 'err'; text: string } | null }) {
  if (!toast) return null;
  return <div className={`toast toast-${toast.kind}`} role="status">{toast.text}</div>;
}

/**
 * Three-step Claude Code login for one server, done from the phone: get the URL, authorize it in a
 * browser, paste the code back. Face ID guards the first and last step.
 */
export function ClaudeLoginSheet({
  server,
  onClose,
  onDone,
  stepUp,
}: {
  server: string;
  onClose: () => void;
  onDone: () => void;
  stepUp: (verb: 'claude-login-start' | 'claude-login-code') => Promise<string | undefined>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);

  const post = async (body: Record<string, unknown>, token?: string) => {
    const h: Record<string, string> = { ...HDR, 'content-type': 'application/json' };
    if (token) h['x-step-up'] = token;
    const r = await fetch('/api/claude/login', { method: 'POST', headers: h, body: JSON.stringify({ server, ...body }) });
    const j = (await r.json()) as { url?: string; loggedIn?: boolean; error?: string };
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j;
  };

  const start = async () => {
    setBusy(true); setError(null);
    try {
      const j = await post({ step: 'start' }, await stepUp('claude-login-start'));
      setUrl(j.url ?? null);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/abort|cancel|NotAllowed/i.test(m) ? 'Face ID cancelled.' : m);
    } finally { setBusy(false); }
  };

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const j = await post({ step: 'code', code: code.trim() }, await stepUp('claude-login-code'));
      if (j.loggedIn) { setDone(true); onDone(); }
      else setError('That code was not accepted. Get a fresh link and try again.');
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/abort|cancel|NotAllowed/i.test(m) ? 'Face ID cancelled.' : m);
    } finally { setBusy(false); }
  };

  const cancel = () => { void post({ step: 'cancel' }).catch(() => {}); onClose(); };

  return (
    <Sheet onClose={busy ? () => {} : cancel} label="Log in to Claude">
      <h2 className="sheet-title">Log in to Claude · {server}</h2>
      {done ? (
        <>
          <p className="ok-text">Logged in. Remote Control will work on this server now.</p>
          <button type="button" className="btn btn-primary btn-block" onClick={onClose}>Close</button>
        </>
      ) : !url ? (
        <>
          <p className="muted small">
            Runs <code>claude auth login</code> on the server and gives you a link to authorize. The
            login belongs to the server, so every project on it is covered.
          </p>
          <p className="warn-text small">
            Signing in to a different account stops the Claude sessions running on this server.
          </p>
          {error && <p className="small" style={{ color: 'var(--bad)' }}>{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={cancel} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={start} disabled={busy}>
              {busy ? 'Starting…' : 'Get login link'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted small"><strong>1.</strong> Open this and authorize, then copy the code it gives you.</p>
          <code className="link-box">{url}</code>
          <div className="sheet-actions">
            <button
              type="button"
              className="btn"
              onClick={async () => {
                try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard */ }
              }}
            >
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <a className="btn btn-primary" href={url} target="_blank" rel="noopener noreferrer">Open</a>
          </div>
          <label className="field">
            <span className="small muted"><strong>2.</strong> Paste the code here</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="code from the Claude page"
            />
          </label>
          {error && <p className="small" style={{ color: 'var(--bad)' }}>{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={cancel} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || code.trim().length < 8}>
              {busy ? 'Verifying…' : 'Finish'}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
