'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { LoginState } from '@/lib/logins';
import { LOGIN_CODE_RE } from '@/lib/login-code';
import { HDR, PasskeyRequiredError, stepUp } from './client-api';
import { Sheet } from './Sheets';
import { usePolling } from './usePolling';

// Remembered so that a login survives iOS closing the app while you are in the browser or in Gmail.
// Only which server and when: never the link or the code.
const PENDING = 'claude-login-pending';
const PENDING_MS = 25 * 60_000; // the server drops an unused link after 30 minutes
const BROWSER = 'claude-login-browser';

type Browser = 'brave' | 'safari' | 'default';
const BROWSERS: Record<Browser, string> = { brave: 'Brave', safari: 'Safari', default: 'this app' };

/** A link that opens in that browser itself, where you are signed in to Claude, not in a view inside this app. */
export function linkFor(browser: Browser, url: string): string {
  if (browser === 'brave') return `brave://open-url?url=${encodeURIComponent(url)}`;
  if (browser === 'safari') return url.replace(/^https:/, 'x-safari-https:');
  return url;
}

function isIPhone(): boolean {
  return /iPhone|iPad/.test(navigator.userAgent);
}

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key: string, value: string | null): void {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* private mode */ }
}

function pendingServer(): string | null {
  const [server, at] = (stored(PENDING) ?? '').split(' ');
  return server && Date.now() - Number(at) < PENDING_MS ? server : null;
}

/** Calls back once, on opening the page, with the server whose login was left half done. */
export function useUnfinishedLogin(found: (server: string) => void): void {
  const cb = useRef(found);
  cb.current = found;
  useEffect(() => { const s = pendingServer(); if (s) cb.current(s); }, []);
}

/** Sign one server in to Claude: open the page, approve, come back, tap once. */
export function ClaudeLoginSheet({ server, onClose, onDone }: { server: string; onClose: () => void; onDone: () => void }) {
  const router = useRouter();
  const [url, setUrl] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState<'link' | 'code' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [browser, setBrowser] = useState<Browser>('default');
  const started = useRef(false);

  const post = async (body: Record<string, unknown>, token?: string) => {
    const h: Record<string, string> = { ...HDR, 'content-type': 'application/json' };
    if (token) h['x-step-up'] = token;
    const r = await fetch('/api/claude/login', { method: 'POST', headers: h, body: JSON.stringify({ server, ...body }) });
    const j = (await r.json()) as { url?: string; account?: string; loggedIn?: boolean; error?: string };
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j;
  };

  const explain = (e: unknown) => {
    if (e instanceof PasskeyRequiredError) { router.push('/settings/passkey'); return; }
    const m = e instanceof Error ? e.message : String(e);
    setError(/abort|cancel|NotAllowed/i.test(m) ? 'Face ID cancelled.' : m);
  };

  const start = async (other = false) => {
    setBusy('link'); setError(null); setUrl(null);
    try {
      const j = await post({ step: 'start', other }, await stepUp({ verb: 'claude-login-start', server }));
      setUrl(j.url ?? null);
      setAccount(j.account ?? null);
    } catch (e) { explain(e); } finally { setBusy(null); }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const b = stored(BROWSER);
    setBrowser(b === 'brave' || b === 'safari' || b === 'default' ? b : isIPhone() ? 'brave' : 'default');
    void start(); // asking again returns the same link, so a half-done login carries on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (value: string) => {
    const c = value.trim();
    if (!LOGIN_CODE_RE.test(c)) { setTyping(true); setCode(''); setError('What you copied is not a Claude code. Copy the code from Claude’s page and try again.'); return; }
    setBusy('code'); setError(null);
    try {
      const j = await post({ step: 'code', code: c }, await stepUp({ verb: 'claude-login-code', server }));
      if (j.loggedIn) { store(PENDING, null); setDone(true); onDone(); }
      else { setCode(''); setUrl(null); setError('Claude did not accept that code. Codes work once, so get a new link.'); }
    } catch (e) { explain(e); } finally { setBusy(null); }
  };

  const paste = async () => {
    setError(null);
    let text: string;
    try { text = await navigator.clipboard.readText(); } catch { setTyping(true); return; } // not allowed: type it instead
    await submit(text);
  };

  const pick = (b: Browser) => { setBrowser(b); store(BROWSER, b); };
  // Closing keeps the login waiting on the server, so opening this again carries on; Cancel ends it.
  const close = () => { store(PENDING, null); onClose(); };
  const cancel = () => { store(PENDING, null); void post({ step: 'cancel' }).catch(() => {}); onClose(); };

  if (done) {
    return (
      <Sheet onClose={onClose} label="Sign in to Claude">
        <h2 className="sheet-title">Sign in to Claude · {server}</h2>
        <p className="ok-text">Signed in. Claude sessions will work on this server now.</p>
        <button type="button" className="btn btn-primary btn-block" onClick={onClose}>Done</button>
      </Sheet>
    );
  }
  return (
    <Sheet onClose={busy ? () => {} : close} label="Sign in to Claude">
      <h2 className="sheet-title">Sign in to Claude · {server}</h2>
      {error && <p className="small bad-text" role="alert">{error}</p>}
      {!url ? (
        <button type="button" className="btn btn-primary btn-block" onClick={() => void start()} disabled={busy !== null}>
          {busy ? 'Getting the link…' : 'Get a new link'}
        </button>
      ) : (
        <>
          <p className="small muted step"><strong>1.</strong> Approve on Claude’s page, then copy the code it shows.{account && <> Account: <span className="breakall">{account}</span></>}</p>
          <a
            className="btn btn-primary btn-block btn-link"
            href={linkFor(browser, url)}
            {...(browser === 'default' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            onClick={() => store(PENDING, `${server} ${Date.now()}`)}
          >
            Open Claude’s page{browser === 'default' ? '' : ` in ${BROWSERS[browser]}`}
          </a>
          <p className="small muted">
            Asked for an email code or link? <a href="googlegmail://">Open Gmail</a>. This page keeps your place.
          </p>
          <p className="small muted step"><strong>2.</strong> Come back here with the code copied.</p>
          <button type="button" className="btn btn-primary btn-block" onClick={() => void paste()} disabled={busy !== null}>
            {busy === 'code' ? 'Signing in…' : 'Paste and finish'}
          </button>
          {typing && (
            <form className="paste-row" onSubmit={(e) => { e.preventDefault(); void submit(code); }}>
              <input aria-label="Code from Claude" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} placeholder="or paste the code here" />
              <button type="submit" className="btn" disabled={busy !== null || code.trim().length < 8}>Finish</button>
            </form>
          )}
          <details className="more">
            <summary>Page did not open, or a different account?</summary>
            <div className="actions">
              {(Object.keys(BROWSERS) as Browser[]).map((b) => (
                <button key={b} type="button" className={`btn btn-sm ${b === browser ? 'btn-accent' : ''}`} aria-pressed={b === browser} onClick={() => pick(b)}>Use {BROWSERS[b]}</button>
              ))}
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try { await navigator.clipboard.writeText(url); store(PENDING, `${server} ${Date.now()}`); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setError('This browser did not allow copying.'); }
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </button>
              {!typing && <button type="button" className="btn btn-sm" onClick={() => setTyping(true)}>Type the code</button>}
              {account && <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void start(true)}>Different account</button>}
            </div>
            <p className="small warn-text">Changing the account stops the Claude sessions running on this server.</p>
          </details>
        </>
      )}
      <button type="button" className="btn btn-block sheet-last" onClick={cancel} disabled={busy !== null}>Cancel sign-in</button>
    </Sheet>
  );
}

/** Home page: the servers that need a Claude sign-in. Shows nothing when all is well. */
export function ClaudeLogins() {
  const [logins, setLogins] = useState<LoginState[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/claude/logins', { cache: 'no-store' });
      if (r.ok) setLogins(((await r.json()) as { logins: LoginState[] }).logins);
    } catch { /* offline: say nothing rather than guess */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  usePolling(true, load, 120_000);
  useUnfinishedLogin(setOpen);

  const need = logins.filter((l) => l.state === 'out' || l.warning);
  return (
    <>
      {need.length > 0 && (
        <section className="panel login-list" aria-label="Claude sign-ins">
          {need.map((l) => (
            <div key={l.server} className="login-row">
              <span className="project-main">
                <strong className="breakall">{l.label}</strong>
                <span className="small muted login-why">{l.state === 'out' ? 'Signed out of Claude' : l.warning}</span>
              </span>
              <button type="button" className="btn btn-sm btn-accent" aria-label={`Sign in ${l.label}`} onClick={() => setOpen(l.server)}>Sign in</button>
            </div>
          ))}
        </section>
      )}
      {open && <ClaudeLoginSheet key={open} server={open} onClose={() => { setOpen(null); void load(); }} onDone={() => void load()} />}
    </>
  );
}
