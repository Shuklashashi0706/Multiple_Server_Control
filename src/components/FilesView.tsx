'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Job, Listing, Place, SharedItem } from '@/lib/files';
import { changeFiles, PasskeyRequiredError, stepUp, uploadFile, type FilesChange } from './client-api';
import { bytes, relativeTime } from './format';
import { Sheet } from './Sheets';
import { usePolling } from './usePolling';

export interface ServerChoice { id: string; label: string; projects: string[] }
interface Files { items: SharedItem[]; jobs: Job[]; used: number; limit: number }

const LAST_TO = 'files-last-to';
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);

function left(iso: string): string {
  const h = Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 3_600_000));
  return h > 48 ? `${Math.ceil(h / 24)} days left` : `${h} h left`;
}

/** Server, repo, then a folder in it. Picks a file or folder to send, or a folder to put something in. */
function Picker({ servers, value, onChange, choose }: { servers: ServerChoice[]; value: Place | null; onChange: (p: Place) => void; choose: 'item' | 'folder' }) {
  const usable = servers.filter((s) => s.projects.length > 0);
  const server = usable.find((s) => s.id === value?.server);
  // While picking a file, `path` may name the file; the list then stays on the folder around it.
  const [folder, setFolder] = useState(choose === 'folder' ? value?.path ?? '' : '');
  const [list, setList] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const where = value ? `${value.server}/${value.project}` : '';

  useEffect(() => {
    if (!value) return;
    const stop = new AbortController();
    setList(null); setError(null);
    fetch(`/api/files/browse?${new URLSearchParams({ server: value.server, project: value.project, path: folder })}`, { cache: 'no-store', signal: stop.signal })
      .then(async (r) => {
        if (r.status === 401) { window.location.href = '/login'; return; }
        const j = await r.json();
        if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
        setList(j as Listing);
      })
      .catch((e: Error) => { if (!stop.signal.aborted) setError(e.message); });
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [where, folder]);

  const go = (path: string) => { setFolder(path); onChange({ ...value!, path }); };
  const setProject = (s: string, p: string) => { setFolder(''); onChange({ server: s, project: p, path: '' }); };
  const row = (path: string, label: string, e: Listing['entries'][number]) => {
    const on = choose === 'item' && value?.path === path;
    return (
      <li key={path}>
        <button
          type="button"
          className={`pick ${on ? 'pick-on' : ''}`}
          aria-pressed={choose === 'item' && !e.dir ? on : undefined}
          disabled={choose === 'folder' && !e.dir}
          onClick={() => (e.dir ? go(path) : onChange({ ...value!, path }))}
        >
          <span aria-hidden="true">{e.dir ? '📁' : '📄'}</span>
          <span className="breakall">{label}</span>
          <span className="muted small">{e.dir ? '›' : `${bytes(e.bytes)} · ${relativeTime(new Date(e.at * 1000).toISOString())}`}</span>
        </button>
      </li>
    );
  };

  return (
    <>
      <div className="two">
        <label className="field">
          <span className="small muted">Server</span>
          <select value={value?.server ?? ''} onChange={(e) => { const s = usable.find((x) => x.id === e.target.value); if (s) setProject(s.id, s.projects[0]!); }}>
            <option value="" disabled>Choose…</option>
            {usable.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="small muted">Repo</span>
          <select value={value?.project ?? ''} disabled={!server} onChange={(e) => setProject(value!.server, e.target.value)}>
            {!server && <option value="">–</option>}
            {server?.projects.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
      </div>
      {value && (
        <>
          <div className="crumbs small">
            {folder ? <button type="button" className="linkish" onClick={() => go(folder.split('/').slice(0, -1).join('/'))}>‹ back</button> : null}
            <span className="mono breakall">{value.project}/{folder}</span>
          </div>
          <ul className="picks">
            {error && <li className="small bad-text">{error}</li>}
            {!list && !error && <li className="muted small">Loading…</li>}
            {choose === 'item' && !folder && list && list.recent.length > 0 && (
              <>
                <li className="muted small pick-head">Newest files</li>
                {list.recent.map((e) => row(e.name, e.name, e))}
                <li className="muted small pick-head">Everything</li>
              </>
            )}
            {list?.entries.map((e) => row(join(folder, e.name), e.name, e))}
            {list && list.entries.length === 0 && <li className="muted small">This folder is empty.</li>}
            {list && list.more > 0 && <li className="muted small">…and {list.more} more</li>}
          </ul>
        </>
      )}
    </>
  );
}

type Task =
  | { kind: 'copy'; from: Place | null }
  | { kind: 'send'; item: SharedItem };

/** Copy a file from one repo to another, or put a shared one into a repo. */
function CopySheet({ task, servers, onClose, run }: { task: Task; servers: ServerChoice[]; onClose: () => void; run: (c: FilesChange) => Promise<boolean> }) {
  const [from, setFrom] = useState<Place | null>(task.kind === 'copy' ? task.from : null);
  const [step, setStep] = useState<'from' | 'to'>(task.kind === 'copy' ? 'from' : 'to');
  const [to, setTo] = useState<Place | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(LAST_TO) ?? 'null') as Place | null;
      if (p && servers.find((s) => s.id === p.server)?.projects.includes(p.project)) setTo({ server: p.server, project: p.project, path: '' });
    } catch { /* nothing remembered */ }
  }, [servers]);

  const label = (p: Place) => `${servers.find((s) => s.id === p.server)?.label} · ${p.project}/${p.path}`;
  const what = task.kind === 'send' ? task.item.name : from?.path.split('/').pop() || from?.project;
  const go = async (change: FilesChange) => {
    setBusy(true);
    try { localStorage.setItem(LAST_TO, JSON.stringify(to)); } catch { /* private mode */ }
    if (await run(change)) onClose(); else setBusy(false);
  };
  const same = from && to && from.server === to.server && from.project === to.project && from.path.split('/').slice(0, -1).join('/') === to.path;

  return (
    <Sheet onClose={busy ? () => {} : onClose} label="Copy a file">
      {step === 'from' ? (
        <>
          <h2 className="sheet-title">Copy which file?</h2>
          <Picker servers={servers} value={from} onChange={setFrom} choose="item" />
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={!from?.path} onClick={() => setStep('to')}>Next</button>
          </div>
          {from?.path && <p className="muted small breakall">Chosen: <strong>{what}</strong>. The original stays where it is.</p>}
        </>
      ) : (
        <>
          <h2 className="sheet-title breakall">Copy {what} to…</h2>
          {from && <p className="muted small breakall">From {label(from)}</p>}
          <Picker servers={servers} value={to} onChange={setTo} choose="folder" />
          <div className="sheet-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => (task.kind === 'copy' ? setStep('from') : onClose())}>{task.kind === 'copy' ? 'Back' : 'Cancel'}</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!to || busy || Boolean(same)}
              onClick={() => void go(task.kind === 'send' ? { op: 'deliver', item: task.item.id, to: to!, ifExists: 'ask' } : { op: 'copy', from: from!, to: to! })}
            >
              {busy ? 'Starting…' : 'Copy here'}
            </button>
          </div>
          {same && <p className="small warn-text">That is where the file already is. Choose another repo or folder.</p>}
          {from && (
            <button type="button" className="linkish small" disabled={busy} onClick={() => void go({ op: 'share', from, once: false })}>
              Or keep it in the shared files for 7 days
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}

function JobRow({ job, run }: { job: Job; run: (c: FilesChange) => Promise<boolean> }) {
  const again = (ifExists: 'ask' | 'both' | 'replace') => void run({ op: 'deliver', item: job.item!, to: job.to!, ifExists });
  const close = async () => {
    if (job.state !== 'done' && job.temporary && job.item) await run({ op: 'delete', items: [job.item] });
    await run({ op: 'dismiss', job: job.id });
  };
  return (
    <li className={`job job-${job.state}`}>
      <strong className="breakall">{job.title}</strong>
      <span className="small breakall" role="status">{job.detail}</span>
      {job.state === 'running' && (
        <progress aria-label={`Copying ${job.title}`} {...(job.total ? { value: job.bytes, max: job.total } : {})} />
      )}
      {job.state === 'running' && job.bytes > 0 && <span className="small muted">{bytes(job.bytes)}{job.total ? ` of ${bytes(job.total)}` : ''}</span>}
      {job.state !== 'running' && (
        <span className="actions">
          {job.state === 'exists' && <button type="button" className="btn btn-sm btn-accent" onClick={() => again('both')}>Keep both</button>}
          {job.state === 'exists' && <button type="button" className="btn btn-sm" onClick={() => again('replace')}>Replace</button>}
          {job.state === 'failed' && job.item && job.to && <button type="button" className="btn btn-sm btn-accent" onClick={() => again('ask')}>Try again</button>}
          <button type="button" className="btn btn-sm" aria-label={`Close ${job.title}`} onClick={() => void close()}>{job.state === 'done' ? 'OK' : 'Don’t copy'}</button>
        </span>
      )}
    </li>
  );
}

export function FilesView({ servers, startFrom }: { servers: ServerChoice[]; startFrom: { server: string; project: string } | null }) {
  const router = useRouter();
  const [d, setD] = useState<Files | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [task, setTask] = useState<Task | null>(startFrom ? { kind: 'copy', from: { ...startFrom, path: '' } } : null);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [removing, setRemoving] = useState<SharedItem[] | null>(null);
  const [upload, setUpload] = useState<{ name: string; part: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/files', { cache: 'no-store' });
      if (r.status === 401) { window.location.href = '/login'; return; }
      const j = await r.json();
      if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
      setD(j as Files);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const running = d?.jobs.some((j) => j.state === 'running') ?? false;
  usePolling(true, load, running ? 1000 : 15_000);

  const explain = (e: unknown) => {
    if (e instanceof PasskeyRequiredError) { router.push('/settings/passkey'); return; }
    const m = e instanceof Error ? e.message : String(e);
    setError(/abort|cancel|NotAllowed/i.test(m) ? 'Face ID cancelled.' : m);
  };
  const run = async (change: FilesChange): Promise<boolean> => {
    setError(null);
    try { await changeFiles(change); return true; } catch (e) { explain(e); return false; } finally { await load(); }
  };
  const send = async (files: FileList | null) => {
    setError(null);
    try {
      for (const f of Array.from(files ?? [])) {
        setUpload({ name: f.name, part: 0 });
        await uploadFile(f, (part) => setUpload({ name: f.name, part }));
      }
    } catch (e) { explain(e); } finally { setUpload(null); if (file.current) file.current.value = ''; await load(); }
  };
  const remove = async () => {
    setBusy(true);
    if (await run({ op: 'delete', items: removing!.map((i) => i.id) })) { setPicked(null); setOpen(null); }
    setRemoving(null);
    setBusy(false);
  };
  const download = async (i: SharedItem) => {
    setError(null);
    try { await stepUp({ verb: 'files', arg: 'download' }); window.location.href = `/api/files/${i.id}`; } catch (e) { explain(e); }
  };

  const nameOf = (id: string | null) => (id === null ? 'your phone' : servers.find((s) => s.id === id)?.label ?? id);
  const items = d?.items ?? [];
  const item = items.find((i) => i.id === open);
  const total = (list: SharedItem[]) => bytes(list.reduce((n, i) => n + i.bytes, 0));

  return (
    <div className="stack">
      <button type="button" className="btn btn-primary btn-block" onClick={() => setTask({ kind: 'copy', from: null })}>Copy a file to another repo</button>
      {error && <div className="unreach small" role="alert">{error}</div>}

      {d && d.jobs.length > 0 && <ul className="jobs" aria-label="Copies">{d.jobs.map((j) => <JobRow key={j.id} job={j} run={run} />)}</ul>}

      <section>
        <div className="summary-row">
          <h2 className="section-h">Shared files</h2>
          {items.length > 0 && (
            <button type="button" className="linkish small tap" onClick={() => setPicked(picked ? null : new Set())}>{picked ? 'Cancel' : 'Select'}</button>
          )}
        </div>
        {!d ? <p className="muted small">Loading…</p> : items.length === 0 ? (
          <p className="muted small">Nothing here. Repo-to-repo copies do not stay; files you share or upload are kept for 7 days.</p>
        ) : (
          <ul className="machines">
            {items.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  className={`shared ${picked?.has(i.id) ? 'pick-on' : ''}`}
                  aria-pressed={picked ? picked.has(i.id) : undefined}
                  onClick={() => {
                    if (!picked) { setOpen(i.id); return; }
                    const next = new Set(picked);
                    if (!next.delete(i.id)) next.add(i.id);
                    setPicked(next);
                  }}
                >
                  <span aria-hidden="true">{picked ? (picked.has(i.id) ? '☑' : '☐') : i.kind === 'folder' ? '📁' : '📄'}</span>
                  <span className="project-main">
                    <span className="project-name breakall">{i.name}</span>
                    <span className="muted small login-why">{bytes(i.bytes)} · from {nameOf(i.from)} · {left(i.expiresAt)}</span>
                    <span className="muted small login-why">{i.pickups.length ? `picked up by ${[...new Set(i.pickups.map((p) => nameOf(p.server)))].join(', ')}` : 'not picked up yet'}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {picked && (
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={() => setPicked(new Set(items.map((i) => i.id)))}>Select all</button>
            <button type="button" className="btn btn-danger" disabled={picked.size === 0} onClick={() => setRemoving(items.filter((i) => picked.has(i.id)))}>Delete {picked.size || ''}</button>
          </div>
        )}
        {d && <p className="muted small">{bytes(d.used)} of {bytes(d.limit)} used</p>}
      </section>

      <input ref={file} type="file" multiple hidden onChange={(e) => void send(e.target.files)} />
      <button type="button" className="btn btn-block" disabled={upload !== null} onClick={() => file.current?.click()}>
        {upload ? `Uploading ${Math.round(upload.part * 100)}%` : 'Upload from this phone'}
      </button>
      {upload && <p className="muted small breakall">{upload.name}. Keep this page open until it is done.</p>}

      <details className="more">
        <summary>From a terminal or Claude on a server</summary>
        <pre className="link-box">{'share put guide.md\nshare list\nshare get guide.md\nshare delete guide.md'}</pre>
      </details>

      {task && <CopySheet task={task} servers={servers} onClose={() => setTask(null)} run={run} />}
      {item && !task && !removing && (
        <Sheet onClose={() => setOpen(null)} label={item.name}>
          <h2 className="sheet-title breakall">{item.name}</h2>
          <p className="muted small breakall">From {nameOf(item.from)}: {item.fromPath}</p>
          <p className="muted small">{bytes(item.bytes)} · {item.files} file{item.files === 1 ? '' : 's'} · shared {relativeTime(item.createdAt)} · {left(item.expiresAt)}{item.once ? ' · deleted after one pickup' : ''}</p>
          {item.skippedCount > 0 && <p className="small warn-text breakall">Left out: {item.skipped.join(', ')}{item.skippedCount > item.skipped.length ? '…' : ''}</p>}
          {item.entries.length > 0 && <details className="more"><summary>What is inside</summary><pre className="link-box inside">{item.entries.join('\n')}</pre></details>}
          {item.pickups.length > 0 && <ul className="small muted pickups">{item.pickups.map((p) => <li key={p.at} className="breakall">{nameOf(p.server)}: {p.path}, {relativeTime(p.at)}</li>)}</ul>}
          <button type="button" className="btn btn-primary btn-block" onClick={() => setTask({ kind: 'send', item })}>Copy to a repo</button>
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={() => void download(item)}>Download{item.kind === 'folder' ? ' .tar.gz' : ''}</button>
            <button type="button" className="btn" onClick={() => void run({ op: 'extend', item: item.id })}>Add 7 days</button>
            <button type="button" className="btn btn-danger" onClick={() => setRemoving([item])}>Delete</button>
            <button type="button" className="btn" onClick={() => setOpen(null)}>Close</button>
          </div>
        </Sheet>
      )}
      {removing && (
        <Sheet onClose={busy ? () => {} : () => setRemoving(null)} label="Delete shared files">
          <h2 className="sheet-title">Delete {removing.length === 1 ? 'this shared copy' : `${removing.length} shared copies`}?</h2>
          <p className="small breakall">{removing.slice(0, 8).map((i) => i.name).join(', ')}{removing.length > 8 ? ` and ${removing.length - 8} more` : ''} · {total(removing)}</p>
          <p className="muted small">This cannot be undone. Originals and copies already on servers stay where they are.</p>
          <div className="sheet-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setRemoving(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void remove()}>{busy ? 'Deleting…' : 'Delete'}</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
