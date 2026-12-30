import { NextResponse } from 'next/server';
import { z } from 'zod';
import { guard, isUnlocked, jsonError } from '@/lib/http';
import { STEP_UP_VERBS } from '@/lib/policy';
import { authenticationOptions, finishAuthentication, NoPasskeyError } from '@/lib/passkeys';
import { mintStepUp, mintUnlock, UNLOCK_COOKIE, UNLOCK_MS, type StepUpAction } from '@/lib/stepup';
import { UUID_RE } from '@/lib/protocol';
import { audit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ids = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const actionSchema = z.object({
  verb: z.enum(STEP_UP_VERBS),
  server: ids.optional(),
  // A project name, or a pm2 process name for pm2 verbs.
  target: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/).optional(),
  arg: z.string().regex(/^(new|latest|[A-Za-z0-9._\/-]{1,128})$/).optional(),
}).refine((a) => a.arg === undefined || a.verb !== 'rc-start' || a.arg === 'new' || a.arg === 'latest' || UUID_RE.test(a.arg), 'bad session id');

function toAction(a: z.infer<typeof actionSchema>): StepUpAction {
  return { verb: a.verb, server: a.server, target: a.target, arg: a.arg };
}

/** GET ?verb=…&server=…&project=…&arg=… → WebAuthn request options bound to that action. */
export async function GET(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const q = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = actionSchema.safeParse(q);
  if (!parsed.success) return jsonError(400, 'invalid action');
  // Already passed Face ID during this sign-in. Enrolling another passkey always asks again.
  if (parsed.data.verb !== 'passkey-register' && isUnlocked(req, g.user)) {
    return NextResponse.json({ unlocked: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const options = await authenticationOptions(g.user.email, toAction(parsed.data));
    return NextResponse.json(options, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof NoPasskeyError) return jsonError(428, 'no passkey registered');
    return jsonError(500, e instanceof Error ? e.message : 'could not start');
  }
}

/** POST { response, action } → { token } usable once, within 60 s, for exactly that action. */
export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  let body: { response?: unknown; action?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonError(400, 'invalid JSON');
  }
  const parsed = actionSchema.safeParse(body.action);
  if (!parsed.success || !body.response) return jsonError(400, 'invalid request');
  const requested = toAction(parsed.data);
  try {
    // finishAuthentication returns the action the challenge was issued for; it must be the same one.
    const bound = await finishAuthentication(g.user.email, body.response as never);
    if (JSON.stringify(bound) !== JSON.stringify(requested)) return jsonError(400, 'action mismatch');
    const token = mintStepUp(g.user.email, bound);
    await audit({ email: g.user.email, verb: 'step-up', server: bound.server, project: bound.target, arg: bound.arg, ok: true, detail: `for ${bound.verb}` });
    const res = NextResponse.json({ token }, { headers: { 'Cache-Control': 'no-store' } });
    if (g.user.sid) {
      res.cookies.set(UNLOCK_COOKIE, mintUnlock(g.user.email, g.user.sid), {
        httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api', maxAge: UNLOCK_MS / 1000,
      });
    }
    return res;
  } catch (e) {
    await audit({ email: g.user.email, verb: 'step-up', server: requested.server, project: requested.target, ok: false, detail: (e as Error).message.slice(0, 120) });
    return jsonError(401, e instanceof Error ? e.message : 'Face ID failed');
  }
}
