'use client';

// Browser-side helpers: the CSRF header, the Face ID step-up flow, passkey registration.
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { CSRF_HEADER, CSRF_VALUE, type StepUpVerb } from '@/lib/policy';

export const HDR: Record<string, string> = { [CSRF_HEADER]: CSRF_VALUE };

export interface ClientAction {
  verb: StepUpVerb;
  server?: string;
  project?: string;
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

/** Face ID → single-use token for exactly this action. Throws PasskeyRequiredError if none is enrolled. */
export async function stepUp(action: ClientAction): Promise<string> {
  const o = await fetch(`/api/passkey/assert?${qs(action)}`, { headers: HDR, cache: 'no-store' });
  if (o.status === 428) throw new PasskeyRequiredError();
  if (!o.ok) throw new Error(await readError(o, 'Could not start Face ID.'));
  const optionsJSON = await o.json();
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
  project: string;
  output?: string;
  link?: string;
  error?: string;
  ms: number;
}

/** Start a deploy; `token` must come from stepUp({ verb: 'deploy', server, project, arg: branch }). */
export async function startDeploy(server: string, project: string, branch: string, token: string): Promise<{ jobId: string }> {
  const r = await fetch('/api/deploy', {
    method: 'POST',
    headers: { ...HDR, 'content-type': 'application/json', 'x-step-up': token },
    body: JSON.stringify({ server, project, branch }),
  });
  const j = (await r.json()) as { jobId?: string; error?: string };
  if (r.status === 409 && j.jobId) return { jobId: j.jobId }; // already running: just watch it
  if (!r.ok || !j.jobId) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { jobId: j.jobId };
}

export async function performAction(action: ClientAction, token?: string): Promise<ActionResponse> {
  const h: Record<string, string> = { ...HDR, 'content-type': 'application/json' };
  if (token) h['x-step-up'] = token;
  const r = await fetch('/api/action', { method: 'POST', headers: h, body: JSON.stringify(action) });
  const j = (await r.json()) as Partial<ActionResponse> & { error?: string };
  // Policy failures (401/403/400) carry only { error }; wrapper failures carry a full result with ok:false.
  if (!r.ok && typeof j.verb !== 'string') throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as ActionResponse;
}
