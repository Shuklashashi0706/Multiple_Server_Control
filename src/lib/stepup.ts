// Step-up tokens: proof that a passkey assertion happened, bound to ONE action, valid for 60 s,
// usable once. Minted after a successful WebAuthn assertion, checked by the acting route.
//
// The same assertion also mints an UNLOCK: a longer-lived proof, kept in an HttpOnly cookie, that
// this sign-in has passed Face ID. While it is valid, actions need no further prompt. It is bound to
// the user and to one sign-in (sid), so signing out ends it.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { StepUpVerb } from './policy';

export { needsStepUp } from './policy';

export interface StepUpAction {
  verb: StepUpVerb;
  server?: string;
  /** What the verb acts on: a project name, or a pm2 process name for pm2 verbs. */
  target?: string;
  arg?: string;
}

const TTL_MS = 60_000;
export const UNLOCK_MS = 12 * 60 * 60 * 1000;
export const UNLOCK_COOKIE = 'sc-unlock';
const usedNonces = new Map<string, number>(); // nonce -> expiry

function secret(): Buffer {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET is not set');
  return Buffer.from(s, 'utf8');
}

function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('base64url');
}

function canonical(email: string, a: StepUpAction, exp: number, nonce: string): string {
  return JSON.stringify([email.toLowerCase(), a.verb, a.server ?? '', a.target ?? '', a.arg ?? '', exp, nonce]);
}

export function mintStepUp(email: string, action: StepUpAction, now = Date.now()): string {
  const exp = now + TTL_MS;
  const nonce = randomBytes(12).toString('base64url');
  const payload = Buffer.from(canonical(email, action, exp, nonce)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function mintUnlock(email: string, sid: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify(['unlock', email.toLowerCase(), sid, now + UNLOCK_MS])).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** Has this sign-in already passed Face ID? False for a missing, forged, expired or foreign cookie. */
export function verifyUnlock(token: string | null | undefined, email: string, sid: string | null | undefined, now = Date.now()): boolean {
  if (!token || !sid) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expected = sign(payload);
  if (expected.length !== sig.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return false;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
    return Array.isArray(p) && p.length === 4 && p[0] === 'unlock' && p[1] === email.toLowerCase()
      && p[2] === sid && typeof p[3] === 'number' && now <= p[3];
  } catch {
    return false;
  }
}

export type StepUpCheck = { ok: true } | { ok: false; reason: string };

/** Verify a token against the action actually being performed. Consumes the nonce on success. */
export function verifyStepUp(token: string | null | undefined, email: string, action: StepUpAction, now = Date.now()): StepUpCheck {
  if (!token) return { ok: false, reason: 'missing' };
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return { ok: false, reason: 'malformed' };
  const expected = sign(payload);
  if (expected.length !== sig.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
    return { ok: false, reason: 'bad signature' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!Array.isArray(parsed) || parsed.length !== 7) return { ok: false, reason: 'malformed' };
  const [pEmail, pVerb, pServer, pTarget, pArg, exp, nonce] = parsed as [string, string, string, string, string, number, string];
  if (pEmail !== email.toLowerCase()) return { ok: false, reason: 'wrong user' };
  if (pVerb !== action.verb || pServer !== (action.server ?? '') || pTarget !== (action.target ?? '') || pArg !== (action.arg ?? '')) {
    return { ok: false, reason: 'token is for a different action' };
  }
  if (typeof exp !== 'number' || now > exp) return { ok: false, reason: 'expired' };
  for (const [n, e] of usedNonces) if (e < now) usedNonces.delete(n);
  if (usedNonces.has(nonce)) return { ok: false, reason: 'already used' };
  usedNonces.set(nonce, exp);
  return { ok: true };
}
