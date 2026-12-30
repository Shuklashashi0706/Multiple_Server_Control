'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Env } from '@/lib/policy';
import { PasskeyRequiredError, runCommand, stopCommand } from './client-api';
import { DeployPanel } from './Sheets';

/** Paste a command, run it on this server, watch the output. One-shot: it cannot answer questions. */
export function CommandPanel({ serverId, env, project, projects }: { serverId: string; env: Env; project?: string; projects?: string[] }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [where, setWhere] = useState(project ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setJob((await runCommand(serverId, where || undefined, text)).jobId);
    } catch (e) {
      if (e instanceof PasskeyRequiredError) { router.push('/settings/passkey'); return; }
      const m = e instanceof Error ? e.message : String(e);
      setError(/abort|cancel|NotAllowed/i.test(m) ? 'Face ID cancelled.' : m);
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="panel">
      <summary><span className="panel-title">Run a command</span></summary>
      <div className="panel-body stack">
        <label className="field" style={{ marginTop: 12 }}>
          <span className="small muted">Command</span>
          <textarea
            className="mono"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste a command from Claude"
          />
        </label>
        <label className="field">
          <span className="small muted">Folder</span>
          <select value={where} onChange={(e) => setWhere(e.target.value)}>
            <option value="">Home folder</option>
            {(projects ?? (project ? [project] : [])).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        {error && <p className="small" style={{ color: 'var(--bad)' }}>{error}</p>}
        <button type="button" className={`btn btn-primary btn-block ${env === 'production' ? 'btn-prod' : ''}`} disabled={busy || !text.trim()} onClick={() => void run()}>
          {busy ? 'Starting…' : `Run on ${serverId}`}
        </button>
        <p className="muted small">
          Runs straight away with full access to this server. It cannot answer questions, so commands that
          ask for input will not work. Stops after 15 minutes.
        </p>
      </div>
      {job && (
        <DeployPanel key={job} jobId={job} project={where || 'home'} branch="" title={`Command on ${serverId}`} onStop={() => stopCommand(job)} onClose={() => setJob(null)} />
      )}
    </details>
  );
}
