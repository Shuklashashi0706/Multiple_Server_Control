'use client';

import { useState } from 'react';
import type { SessionGroup } from '@/lib/groups';
import { changeGroups } from './client-api';
import { Sheet } from './Sheets';

/** What the sheet is for: a session to move, a group to edit, or a new empty group. */
export type GroupTask =
  | { kind: 'move'; session: { id: string; title: string } }
  | { kind: 'edit'; group: SessionGroup }
  | { kind: 'new' };

export function GroupSheet({ server, project, groups, task, onClose, onDone }: {
  server: string;
  project: string;
  groups: SessionGroup[];
  task: GroupTask;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [name, setName] = useState(task.kind === 'edit' ? task.group.name : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (change: Parameters<typeof changeGroups>[2], message: string) => {
    setBusy(true);
    setError(null);
    try {
      await changeGroups(server, project, change);
      onDone(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const session = task.kind === 'move' ? task.session : null;
  const current = session ? groups.find((g) => g.sessionIds.includes(session.id)) : undefined;
  const title = task.kind === 'move' ? 'Move to group' : task.kind === 'edit' ? 'Edit group' : 'New group';
  const submit = () => (task.kind === 'edit'
    ? save({ op: 'rename', group: task.group.id, name }, 'Group renamed')
    : save({ op: 'create', name, session: session?.id }, session ? 'Moved to a new group' : 'Group created'));

  return (
    <Sheet onClose={busy ? () => {} : onClose} label={title}>
      <h2 className="sheet-title">{title}</h2>
      {session && <p className="sheet-detail muted">{session.title}</p>}
      {session && (
        <ul className="group-pick">
          {groups.map((g) => (
            <li key={g.id}>
              <button type="button" className="btn btn-block" disabled={busy || g === current} onClick={() => void save({ op: 'move', session: session.id, group: g.id }, `Moved to ${g.name}`)}>
                {g.name}{g === current && ' (current)'}
              </button>
            </li>
          ))}
          {current && (
            <li>
              <button type="button" className="btn btn-block" disabled={busy} onClick={() => void save({ op: 'move', session: session.id, group: null }, 'Moved out of its group')}>
                Ungrouped
              </button>
            </li>
          )}
        </ul>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="field">
          <span className="small muted">{session ? 'Or a new group' : 'Name'}</span>
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Group name" autoComplete="off" />
        </label>
        {error && <p className="small" role="alert" style={{ color: 'var(--bad)' }}>{error}</p>}
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || (task.kind === 'edit' && name.trim() === task.group.name)}>
            {task.kind === 'edit' ? 'Rename' : session ? 'Create and move' : 'Create'}
          </button>
        </div>
      </form>
      {task.kind === 'edit' && (
        <>
          <button type="button" className="btn btn-block" style={{ color: 'var(--bad)' }} disabled={busy} onClick={() => void save({ op: 'delete', group: task.group.id }, 'Group deleted')}>
            Delete group
          </button>
          <p className="muted small">Its sessions are kept and become ungrouped.</p>
        </>
      )}
    </Sheet>
  );
}
