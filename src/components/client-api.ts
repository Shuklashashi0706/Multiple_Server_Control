'use client';

// Browser-side helpers: the CSRF header, the Face ID step-up flow, passkey registration, actions.
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { GroupChange } from '@/lib/groups';
import { CSRF_HEADER, CSRF_VALUE, type StepUpVerb } from '@/lib/policy';

export const HDR: Record<string, string> = { [CSRF_HEADER]: CSRF_VALUE };

export interface ClientAction {
  verb: StepUpVerb;
  server?: string;
  /** A project name, or a pm2 process name for pm2 verbs. */
  target?: string;
  arg?: string;
}

export class PasskeyRequiredError extends Error {
  constructor() {
    super('No passkey registered on this account yet.');
    this.name = 'PasskeyRequiredError';
  }
}

async function readError(r: Response, fallback: string): Promise<string> {
  try {
    const j = (await r.json()) as { error?: string };
    return j.error ?? fallback;
  } catch {
    return fallback;
  }
}

function qs(a: ClientAction): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(a)) if (v !== undefined) p.set(k, v);
  return p.toString();
}

/**
 * Face ID → single-use token for exactly this action, or undefined when this sign-in has already
 * passed Face ID and the server needs no token. Throws PasskeyRequiredError if none is enrolled.
 */
export async function stepUp(action: ClientAction): Promise<string | undefined> {
  const o = await fetch(`/api/passkey/assert?${qs(action)}`, { headers: HDR, cache: 'no-store' });
  if (o.status === 428) throw new PasskeyRequiredError();
  if (!o.ok) throw new Error(await readError(o, 'Could not start Face ID.'));
  const optionsJSON = await o.json();
  if ((optionsJSON as { unlocked?: boolean }).unlocked) return undefined;
  const response = await startAuthentication({ optionsJSON });
  const v = await fetch('/api/passkey/assert', {
    method: 'POST',
    headers: { ...HDR, 'content-type': 'application/json' },
    body: JSON.stringify({ response, action }),
  });
  if (!v.ok) throw new Error(await readError(v, 'Face ID was not accepted.'));
  return ((await v.json()) as { token: string }).token;
}

/** Enrol this device. When a passkey already exists, `token` must come from stepUp({verb:'passkey-register'}). */
export async function registerPasskey(label: string, token?: string): Promise<{ id: string; label: string }> {
  const h = token ? { ...HDR, 'x-step-up': token } : HDR;
  const o = await fetch('/api/passkey/register', { headers: h, cache: 'no-store' });
  if (!o.ok) throw new Error(await readError(o, 'Could not start registration.'));
  const optionsJSON = await o.json();
  const response = await startRegistration({ optionsJSON });
  const v = await fetch('/api/passkey/register', {
    method: 'POST',
    headers: { ...h, 'content-type': 'application/json' },
    body: JSON.stringify({ response, label }),
  });
  if (!v.ok) throw new Error(await readError(v, 'Registration failed.'));
  return (await v.json()) as { id: string; label: string };
}

export interface ActionResponse {
  ok: boolean;
  verb: string;
  server: string;
  target: string;
  output?: string;
  link?: string;
  error?: string;
  ms: number;
}

/** The API takes `process` for pm2 verbs and `project` for the rest; the UI only knows "target". */
function actionBody(a: ClientAction & { title?: string }): Record<string, string> {
  const base: Record<string, string> = { verb: a.verb, server: a.server ?? '' };
  if (a.verb === 'pm2-restart') base.process = a.target ?? '';
  else base.project = a.target ?? '';
  if (a.arg !== undefined) base.arg = a.arg;
  if (a.title !== undefined) base.title = a.title;
  return base;
}

export async function performAction(action: ClientAction & { title?: string }, token?: string): Promise<ActionResponse> {
  const h: Record<string, string> = { ...HDR, 'content-type': 'application/json' };
  if (token) h['x-step-up'] = token;
  const r = await fetch('/api/action', { method: 'POST', headers: h, body: JSON.stringify(actionBody(action)) });
  const j = (await r.json()) as Partial<ActionResponse> & { error?: string };
  // Policy failures (401/403/400) carry only { error }; wrapper failures carry a full result with ok:false.
  if (!r.ok && typeof j.verb !== 'string') throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as ActionResponse;
}

/** Give a Claude session a name; VS Code shows the same one. */
export async function renameSession(server: string, project: string, id: string, title: string): Promise<void> {
  const action = { verb: 'claude-rename' as const, server, target: project, arg: id };
  const r = await performAction({ ...action, title }, await stepUp(action));
  if (!r.ok) throw new Error(r.error ?? 'Could not rename the session.');
}

/** Organise sessions into groups. VS Code gets the change the next time it is closed. */
export async function changeGroups(server: string, project: string, change: GroupChange): Promise<void> {
  const r = await fetch(`/api/servers/${server}/groups`, {
    method: 'POST',
    headers: { ...HDR, 'content-type': 'application/json' },
    body: JSON.stringify({ project, change }),
  });
  if (!r.ok) throw new Error(await readError(r, 'Could not change groups.'));
}

/** Start a deploy; `token` must come from stepUp({ verb: 'deploy', server, target: project, arg: branch }). */
export async function startDeploy(server: string, project: string, branch: string, token?: string): Promise<{ jobId: string }> {
  const r = await fetch('/api/deploy', {
    method: 'POST',
    headers: { ...HDR, 'content-type': 'application/json', ...(token ? { 'x-step-up': token } : {}) },
    body: JSON.stringify({ server, project, branch }),
  });
  const j = (await r.json()) as { jobId?: string; error?: string };
  if (r.status === 409 && j.jobId) return { jobId: j.jobId }; // already running: just watch it
  if (!r.ok || !j.jobId) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { jobId: j.jobId };
}

/** Run one shell command on a server. `project` picks its folder; without it, the home folder. */
export async function runCommand(server: string, project: string | undefined, command: string): Promise<{ jobId: string }> {
  // The Face ID token is bound to the command's hash, so it cannot be reused for a different command.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(command));
  const arg = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const token = await stepUp({ verb: 'run-command', server, target: project, arg });
  const r = await fetch('/api/run', {
    method: 'POST',
    headers: { ...HDR, 'content-type': 'application/json', ...(token ? { 'x-step-up': token } : {}) },
    body: JSON.stringify({ server, project, command }),
  });
  const j = (await r.json()) as { jobId?: string; error?: string };
  if (!r.ok || !j.jobId) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { jobId: j.jobId };
}

/** Add a folder to a server's projects, or take a project off the list. */
export async function changeProject(server: string, what: { add: string } | { remove: string }): Promise<void> {
  const adding = 'add' in what;
  const arg = adding ? what.add : what.remove;
  const token = await stepUp({ verb: adding ? 'project-add' : 'project-remove', server, arg });
  const r = await fetch(`/api/servers/${server}/projects`, {
    method: adding ? 'POST' : 'DELETE',
    headers: { ...HDR, 'content-type': 'application/json', ...(token ? { 'x-step-up': token } : {}) },
    body: JSON.stringify(adding ? { dir: arg } : { name: arg }),
  });
  if (!r.ok) throw new Error(await readError(r, 'Could not change the project list.'));
}

export async function stopCommand(jobId: string): Promise<void> {
  const r = await fetch(`/api/run/${jobId}/stop`, { method: 'POST', headers: HDR });
  if (!r.ok) throw new Error(await readError(r, 'Could not stop the command.'));
}
