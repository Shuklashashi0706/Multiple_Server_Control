'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ProjectDetail } from '@/lib/status';
import type { Env } from '@/lib/policy';
import { bytes, relativeTime, uptime } from './format';
import { BranchSheet, DeployPanel, DeploySheet, LogsPanel, ProcessSheet, RenameSheet, type DeployPick } from './Sheets';
import { ClaudeLoginSheet, useUnfinishedLogin } from './ClaudeLogin';
import { CommandPanel } from './CommandPanel';
import { GroupSheet, type GroupTask } from './GroupSheet';
import { ActionSheets, buildAction, restartDetail, useActionRunner } from './useActionRunner';
import { PasskeyRequiredError, startDeploy, stepUp } from './client-api';
import { useClock, usePolling } from './usePolling';

const POLL_MS = 15_000;

export function ProjectView({ serverId, project, env }: { serverId: string; project: string; env: Env }) {
  const router = useRouter();
  const [d, setD] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<{ process: string } | null>(null);
  const [proc, setProc] = useState<ProjectDetail['processes'][number] | null>(null);
  const [branch, setBranch] = useState<ProjectDetail['branches'][number] | null>(null);
  const [pick, setPick] = useState<DeployPick | null>(null);
  const [panel, setPanel] = useState<{ jobId: string; branch: string } | null>(null);
  const [login, setLogin] = useState(false);
  useUnfinishedLogin((s) => { if (s === serverId) setLogin(true); });
  const [groupTask, setGroupTask] = useState<GroupTask | null>(null);
  const [rename, setRename] = useState<ProjectDetail['sessions'][number] | null>(null);

  const inFlight = useRef(false);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const r = await fetch(`/api/servers/${serverId}/${project}`, { cache: 'no-store' });
      if (r.status === 401) { window.location.href = '/login'; return; }
      const j = await r.json();
      if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
      setD(j as ProjectDetail);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [serverId, project]);

  useEffect(() => { void load(); }, [load]);
  // Keep status live while the page is open and the phone is awake; refresh on unlock too.
  usePolling(true, load, POLL_MS);
  useClock();

  const runner = useActionRunner(load);

  const act = (verb: 'rc-start' | 'rc-stop' | 'rc-link' | 'git-fetch' | 'git-pull' | 'git-checkout', title: string, arg?: string) =>
    runner.setPending(buildAction({ verb, server: serverId, target: project, arg, env, title }));

  const deployNow = useCallback(async (branch: string) => {
    if (!pick) return;
    runner.setBusy(true);
    try {
      const token = await stepUp({ verb: 'deploy', server: serverId, target: project, arg: branch });
      const { jobId } = await startDeploy(serverId, project, branch, token);
      setPick(null);
      setPanel({ jobId, branch });
      void load();
    } catch (e) {
      if (e instanceof PasskeyRequiredError) { setPick(null); router.push('/settings/passkey'); return; }
      const msg = e instanceof Error ? e.message : String(e);
      runner.say('err', /abort|cancel|NotAllowed/i.test(msg) ? 'Face ID cancelled.' : msg);
    } finally {
      runner.setBusy(false);
    }
  }, [pick, serverId, project, load, router, runner]);

  if (loading && !d) return <p className="muted">Loading…</p>;
  if (error && !d) return <div className="unreach">{error}</div>;
  if (!d) return null;

  const running = d.rc === 'running';
  const g = d.git;

  const sameName = d.processes.filter((p) => p.name === proc?.name).length;

  const grouped = new Set(d.sessionGroups?.groups.flatMap((x) => x.sessionIds));
  const ungrouped = d.sessions.filter((s) => !grouped.has(s.id));
  const sessionRow = (s: ProjectDetail['sessions'][number]) => (
    <li key={s.id} className="session">
      <div className="session-main">
        <div className="session-title">{s.title}</div>
        <div className="muted small mono">
          {relativeTime(s.lastAt)}
          {s.gitBranch && <><span className="sep">·</span>{s.gitBranch}</>}
          <span className="sep">·</span>{s.turns} turns
          <span className="sep">·</span>
          <button type="button" className="linkish" aria-label={`Rename ${s.title}`} onClick={() => setRename(s)}>rename</button>
          {d.sessionGroups && (
            <><span className="sep">·</span><button type="button" className="linkish" aria-label={`Move ${s.title}`} onClick={() => setGroupTask({ kind: 'move', session: s })}>move</button></>
          )}
        </div>
      </div>
      <button
        type="button"
        className="btn btn-sm"
        disabled={runner.busy || running}
        title={running ? 'Stop the running session first' : 'Resume this session with Remote Control'}
        onClick={() => act('rc-start', `Resume session · ${project}`, s.id)}
      >
        Resume
      </button>
    </li>
  );

  const needsLogin = d.claude !== null && d.claude.installed && !d.claude.loggedIn;

  return (
    <div className="stack">
      {d.claudeBlocker && (
        <div className="callout" role="status">
          <strong>Claude Remote Control will not start here.</strong>
          <div className="small">{d.claudeBlocker}</div>
          {needsLogin && (
            <button type="button" className="btn btn-sm" style={{ marginTop: 10 }} onClick={() => setLogin(true)}>
              Log in to Claude
            </button>
          )}
        </div>
      )}
      {d.claudeLoginWarning && (
        <div className="callout" role="status">
          <div className="small">{d.claudeLoginWarning}</div>
          <button type="button" className="btn btn-sm" style={{ marginTop: 10 }} onClick={() => setLogin(true)}>
            Log in to Claude
          </button>
        </div>
      )}
      <div className="summary">
        <div className="summary-row">
          <span className="mono">
            {g ? (g.detached ? 'detached' : g.branch ?? '?') : '—'}
            {g && g.ahead > 0 && <span className="ok-text"> ↑{g.ahead}</span>}
            {g && g.behind > 0 && <span className="warn-text"> ↓{g.behind}</span>}
            {g && g.dirty > 0 && <span className="warn-text"> ±{g.dirty} uncommitted</span>}
          </span>
          {g && (g.ahead > 0 || g.behind > 0) && (
            <span className="muted small">
              {g.behind > 0 && `${g.behind} commit${g.behind === 1 ? '' : 's'} behind ${g.upstream ?? 'origin'}`}
              {g.behind > 0 && g.ahead > 0 && ', '}
              {g.ahead > 0 && `${g.ahead} ahead`}
            </span>
          )}
          <span className={`rc rc-${d.rc}`}>
            <span className={`dot ${running ? 'ok' : d.rc === 'stopped' ? 'idle' : 'bad'}`} aria-hidden="true" />
            Claude {d.rc}
          </span>
        </div>
        <div className="summary-row">
          {d.claude?.loggedIn ? (
            <span className="muted small">
              Claude account <span className="mono">{d.claude.email ?? 'unknown'}</span>
              {d.claude.plan ? ` · ${d.claude.plan}` : ''} ·{' '}
              <button type="button" className="linkish" onClick={() => setLogin(true)}>switch</button>
            </span>
          ) : (
            <span className="muted small">Claude account: not signed in</span>
          )}
        </div>

        <div className="actions">
          {running ? (
            <>
              <button type="button" className="btn btn-sm btn-accent" disabled={runner.busy} onClick={() => act('rc-link', `Show Claude link · ${project}`)}>Link</button>
              <button type="button" className="btn btn-sm" disabled={runner.busy} onClick={() => act('rc-stop', `Stop Claude · ${project}`)}>Stop</button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-sm btn-accent" disabled={runner.busy} onClick={() => act('rc-start', `Start Claude · ${project}`, 'new')}>New session</button>
              <button type="button" className="btn btn-sm" disabled={runner.busy || d.sessions.length === 0} onClick={() => act('rc-start', `Resume latest · ${project}`, 'latest')}>Resume latest</button>
            </>
          )}
          <button type="button" className="btn btn-sm" disabled={runner.busy} onClick={() => act('git-fetch', `git fetch · ${project}`)}>Fetch</button>
          <button
            type="button"
            className={`btn btn-sm ${g && g.behind > 0 ? 'btn-accent' : ''}`}
            disabled={runner.busy}
            title="git pull --ff-only — updates the files, does not restart anything"
            onClick={() => act('git-pull', `Pull ${g?.branch ?? 'current branch'} · ${project}`)}
          >
            Pull{g && g.behind > 0 ? ` ↓${g.behind}` : ''}
          </button>
          {d.deploying ? (
            <button type="button" className="btn btn-sm btn-deploying" onClick={() => setPanel({ jobId: d.deploying!.jobId, branch: d.deploying!.branch })}>
              <span className="dot warn" aria-hidden="true" /> Deploying {d.deploying.branch} · view
            </button>
          ) : d.deployBranches.length > 0 ? (
            <button
              type="button"
              className="btn btn-sm"
              disabled={runner.busy}
              onClick={() => setPick({ server: serverId, project, env, branches: d.deployBranches, current: g?.branch ?? null })}
            >
              Deploy
            </button>
          ) : null}
        </div>
        {d.deployBranches.length === 0 && (
          <p className="muted small">
            Not deployable: add <code>deployBranches</code> for this project and reinstall the server&apos;s wrapper.
          </p>
        )}
      </div>

      {d.processes.length === 0 && !d.processesError && (
        <section>
          <h2 className="section-h">Processes</h2>
          <p className="muted small">
            pm2 runs nothing from this folder, so there is nothing to restart here. Every pm2 process on
            this server is listed on the <Link href={`/s/${serverId}`}>server page</Link>.
          </p>
        </section>
      )}

      {d.processes.length > 0 && (
        <section>
          <h2 className="section-h">Processes</h2>
          <ul className="procs">
            {d.processes.map((p) => (
              <li key={p.id}>
                <button type="button" className="row-btn proc" onClick={() => setProc(p)}>
                  <span className={`dot ${p.status === 'online' ? 'ok' : 'bad'}`} aria-hidden="true" />
                  <span className="proc-name">{p.name}</span>
                  <span className="proc-meta mono">
                    {p.status === 'online' ? uptime(p.uptimeMs) : p.status}
                    <span className="sep">·</span>{bytes(p.memoryBytes)}
                  </span>
                  <span className="chev" aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Link href={`/files?server=${serverId}&project=${project}`} className="btn btn-block btn-link">Copy a file to another repo</Link>
      <CommandPanel serverId={serverId} env={env} project={project} />

      {d.commits.length > 0 && (
        <section>
          <h2 className="section-h">Recent commits</h2>
          <ol className="commits">
            {d.commits.map((c) => (
              <li key={c.sha}>
                <span className="mono muted">{c.short}</span>
                <span className="commit-subject">{c.subject}</span>
                <span className="muted small">{relativeTime(c.at)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <details className="panel">
        <summary><span className="panel-title">Latest branches</span><span className="muted"> ({d.branches.length})</span></summary>
        <div className="panel-body">
          {d.branches.length === 0 ? (
            <p className="muted small">No remote branches — or the remote could not be read.</p>
          ) : (
            <ul className="branch-list">
              {d.branches.map((b) => (
                <li key={b.name} className={b.current ? 'branch-current' : ''}>
                  <button type="button" className="row-btn branch-row" onClick={() => setBranch(b)}>
                    <span className="branch-main">
                      <span className="branch-name mono">{b.name}</span>
                      <span className="muted small branch-sub">
                        {b.current ? 'checked out · ' : ''}{b.subject}
                      </span>
                    </span>
                    <span className="muted small mono">{relativeTime(b.at)}</span>
                    <span className="chev" aria-hidden="true">›</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <details className="panel">
        <summary><span className="panel-title">Claude sessions</span><span className="muted"> ({d.sessions.length})</span></summary>
        <div className="panel-body">
          {d.sessions.length === 0 && !d.sessionGroups ? (
            <p className="muted small">No sessions for this project yet.</p>
          ) : (
            <>
              {(d.sessionGroups?.groups ?? []).map((group) => (
                <details key={group.id} className="session-group" open={group.sessionIds.length > 0}>
                  <summary>{group.name}<span className="muted">({group.sessionIds.length})</span>
                    <button type="button" className="linkish group-edit" aria-label={`Edit group ${group.name}`} onClick={(e) => { e.preventDefault(); setGroupTask({ kind: 'edit', group }); }}>edit</button>
                  </summary>
                  <ul className="session-list">{d.sessions.filter((s) => group.sessionIds.includes(s.id)).map(sessionRow)}</ul>
                  {group.missing > 0 && (
                    <p className="muted small">{group.missing} not shown: deleted from the server, or older than this list.</p>
                  )}
                </details>
              ))}
              {d.sessionGroups && d.sessionGroups.groups.length > 0 ? (
                <details className="session-group" open>
                  <summary>Ungrouped<span className="muted">({ungrouped.length})</span></summary>
                  <ul className="session-list">{ungrouped.map(sessionRow)}</ul>
                </details>
              ) : (
                <ul className="session-list">{ungrouped.map(sessionRow)}</ul>
              )}
              {d.sessionGroups && (
                <>
                  <button type="button" className="btn btn-sm btn-block" onClick={() => setGroupTask({ kind: 'new' })}>New group</button>
                  <p className="muted small">
                    {d.sessionGroups.waiting > 0
                      ? `${d.sessionGroups.waiting} change${d.sessionGroups.waiting === 1 ? '' : 's'} not in VS Code yet. Close VS Code completely on your computer, wait about a minute, then open it again.`
                      : `Same groups as VS Code · last received ${relativeTime(d.sessionGroups.sentAt)}`}
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </details>

      {d.errors.length > 0 && (
        <ul className="errors">
          {d.errors.map((e, i) => <li key={i} className="small">{e}</li>)}
        </ul>
      )}

      <p className="muted small freshness">
        updated {relativeTime(d.fetchedAt)}
        {loading && ' · refreshing…'}
        {' · '}
        <button type="button" className="linkish" onClick={() => void load()} disabled={loading}>refresh now</button>
      </p>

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
      {branch && (
        <BranchSheet
          branch={branch}
          deployable={d.deployBranches.includes(branch.name)}
          dirty={d.git?.dirty ?? 0}
          onClose={() => setBranch(null)}
          onCheckout={() => {
            act('git-checkout', `Check out ${branch.name}`, branch.name);
            setBranch(null);
          }}
          onDeploy={() => {
            setPick({ server: serverId, project, env, branches: d.deployBranches, current: branch.name });
            setBranch(null);
          }}
        />
      )}
      {groupTask && (
        <GroupSheet
          server={serverId}
          project={project}
          groups={d.sessionGroups?.groups ?? []}
          task={groupTask}
          onClose={() => setGroupTask(null)}
          onDone={(message) => { setGroupTask(null); runner.say('ok', message); void load(); }}
        />
      )}
      {rename && (
        <RenameSheet
          server={serverId}
          project={project}
          session={rename}
          onClose={() => setRename(null)}
          onDone={() => { setRename(null); runner.say('ok', 'Renamed'); void load(); }}
          onError={(e) => {
            if (e instanceof PasskeyRequiredError) { router.push('/settings/passkey'); return; }
            const msg = e instanceof Error ? e.message : String(e);
            runner.say('err', /abort|cancel|NotAllowed/i.test(msg) ? 'Face ID cancelled.' : msg);
          }}
        />
      )}
      {login && (
        <ClaudeLoginSheet
          server={serverId}
          onClose={() => { setLogin(false); void load(); }}
          onDone={() => void load()}
        />
      )}
      {logs && <LogsPanel server={serverId} process={logs.process} onClose={() => setLogs(null)} />}
      {pick && <DeploySheet pick={pick} busy={runner.busy} onCancel={() => setPick(null)} onConfirm={deployNow} />}
      {panel && <DeployPanel jobId={panel.jobId} project={project} branch={panel.branch} onClose={() => { setPanel(null); void load(); }} />}
      <ActionSheets runner={runner} />
    </div>
  );
}
