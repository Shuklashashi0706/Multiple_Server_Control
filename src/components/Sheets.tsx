'use client';

import { useEffect, useState } from 'react';
import type { Env } from '@/lib/policy';

export interface UIAction {
  verb: 'pm2-restart' | 'git-fetch' | 'rc-start' | 'rc-stop' | 'rc-link';
  server: string;
  project: string;
  arg?: string;
  env: Env;
  title: string; // "Restart api"
  detail: string; // "on srv-a · production"
  stepUp: boolean;
}

function Sheet({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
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

export function ConfirmSheet({ action, busy, onCancel, onConfirm }: { action: UIAction; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Sheet onClose={busy ? () => {} : onCancel} label={action.title}>
      <h2 className="sheet-title">{action.title}</h2>
      <p className={`sheet-detail ${action.env === 'production' ? 'prod-text' : 'muted'}`}>{action.detail}</p>
      {action.verb === 'rc-start' && (
        <p className="muted small">Starts Claude Code in tmux on the server and fetches its Remote Control link. Takes a few seconds.</p>
      )}
      {action.verb === 'rc-stop' && <p className="muted small">Sends Ctrl-C to the session and closes the tmux window.</p>}
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className={`btn btn-primary ${action.env === 'production' ? 'btn-prod' : ''}`} onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : action.stepUp ? 'Confirm with Face ID' : 'Confirm'}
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
          ? 'This link opens the project in the Claude app, where you start a new session in that directory.'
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

export function Toast({ toast }: { toast: { kind: 'ok' | 'err'; text: string } | null }) {
  if (!toast) return null;
  return <div className={`toast toast-${toast.kind}`} role="status">{toast.text}</div>;
}
