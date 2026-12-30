'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { FolderList } from '@/lib/projects';
import { changeProject, PasskeyRequiredError } from './client-api';
import { relativeTime } from './format';
import { Sheet } from './Sheets';

const SHOWN = 40;

/** Search the folders on a server, add one as a project, or take a project off the list. */
export function FolderSheet({ serverId, serverName, onClose, onChanged }: { serverId: string; serverName: string; onClose: () => void; onChanged: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<FolderList | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/servers/${serverId}/folders`, { cache: 'no-store' });
      if (r.status === 401) { window.location.href = '/login'; return; }
      const j = await r.json();
      if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(j as FolderList);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [serverId]);
  useEffect(() => { void load(); }, [load]);

  const act = async (what: { add: string } | { remove: string }, key: string) => {
    setBusy(key);
    setError(null);
    try {
      await changeProject(serverId, what);
      onChanged();
      await load();
    } catch (e) {
      if (e instanceof PasskeyRequiredError) { router.push('/settings/passkey'); return; }
      const m = e instanceof Error ? e.message : String(e);
      setError(/abort|cancel|NotAllowed/i.test(m) ? 'Face ID cancelled.' : m);
    } finally {
      setBusy(null);
    }
  };

  // Projects first (so one whose folder is gone can still be removed), then everything else.
  const byDir = new Map(data?.projects.map((p) => [p.dir, p.name]));
  const changed = new Map(data?.folders.map((f) => [f.dir, f.changedAt]));
  const rows = data ? [...data.projects.map((p) => p.dir), ...data.folders.map((f) => f.dir).filter((d) => !byDir.has(d))] : [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = rows.filter((d) => words.every((w) => `${d} ${byDir.get(d) ?? ''}`.toLowerCase().includes(w)));

  return (
    <Sheet onClose={onClose} label={`Folders on ${serverName}`}>
      <h2 className="sheet-title">Folders on {serverName}</h2>
      <label className="field">
        <span className="small muted">Search</span>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Part of the folder name" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      </label>
      {error && <p className="small" role="alert" style={{ color: 'var(--bad)' }}>{error}</p>}
      <ul className="folder-list">
        {!data && !error && <li className="muted small">Looking for folders…</li>}
        {data && hits.length === 0 && <li className="muted small">{query ? 'No folder matches.' : 'No git folders found.'}</li>}
        {hits.slice(0, SHOWN).map((dir) => {
          const name = byDir.get(dir);
          const at = changed.get(dir);
          return (
            <li key={dir} className="folder">
              <span className="project-main">
                <span className="project-name breakall">{name ?? dir.split('/').pop()}</span>
                <span className="muted small mono breakall">{dir}</span>
                <span className="muted small">
                  {at ? `changed ${relativeTime(at)}` : changed.has(dir) ? '' : 'folder not found on the server'}
                </span>
              </span>
              <button
                type="button"
                className={`btn btn-sm ${name ? '' : 'btn-accent'}`}
                disabled={busy !== null}
                aria-label={`${name ? 'Remove' : 'Add'} ${name ?? dir}`}
                onClick={() => void act(name ? { remove: name } : { add: dir }, dir)}
              >
                {busy === dir ? '…' : name ? 'Remove' : 'Add'}
              </button>
            </li>
          );
        })}
      </ul>
      {hits.length > SHOWN && <p className="muted small">Showing {SHOWN} of {hits.length}. Search to narrow it down.</p>}
      <p className="muted small">Remove only takes it off this list. Nothing on the server is deleted.</p>
      <button type="button" className="btn btn-block" onClick={onClose}>Done</button>
    </Sheet>
  );
}
