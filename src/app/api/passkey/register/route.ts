import { NextResponse } from 'next/server';
import { guard, jsonError } from '@/lib/http';
import { finishRegistration, hasPasskey, registrationOptions } from '@/lib/passkeys';
import { verifyStepUp } from '@/lib/stepup';
import { audit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The first passkey needs only a signed-in session. Adding another needs Face ID with an
 * existing one, so a hijacked session cannot enrol an attacker's device.
 */
async function allowed(email: string, token: string | null): Promise<NextResponse | null> {
  if (!(await hasPasskey(email))) return null;
  const check = verifyStepUp(token, email, { verb: 'passkey-register' });
  return check.ok ? null : jsonError(403, `Face ID required (${check.reason})`);
}

export async function GET(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const denied = await allowed(g.user.email, req.headers.get('x-step-up'));
  if (denied) return denied;
  try {
    return NextResponse.json(await registrationOptions(g.user.email), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return jsonError(500, e instanceof Error ? e.message : 'could not start registration');
  }
}

export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const denied = await allowed(g.user.email, req.headers.get('x-step-up'));
  if (denied) return denied;
  let body: { response?: unknown; label?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonError(400, 'invalid JSON');
  }
  if (!body.response) return jsonError(400, 'missing response');
  const label = typeof body.label === 'string' ? body.label : 'passkey';
  try {
    const cred = await finishRegistration(g.user.email, body.response as never, label);
    await audit({ email: g.user.email, verb: 'passkey-register', ok: true, detail: `${cred.label} (${cred.deviceType}${cred.backedUp ? ', synced' : ''})` });
    return NextResponse.json({ id: cred.id, label: cred.label });
  } catch (e) {
    await audit({ email: g.user.email, verb: 'passkey-register', ok: false, detail: (e as Error).message.slice(0, 120) });
    return jsonError(400, e instanceof Error ? e.message : 'registration failed');
  }
}
