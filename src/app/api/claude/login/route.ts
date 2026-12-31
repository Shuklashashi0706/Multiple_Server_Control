import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkStepUp, guard, jsonError } from '@/lib/http';
import { getServer } from '@/lib/inventory';
import { adapterFor } from '@/lib/adapter';
import { isLoginUrl } from '@/lib/parse/claude';
import { LOGIN_CODE_RE, ProtocolError } from '@/lib/protocol';
import { audit } from '@/lib/audit';
import { forgetLogins, usualAccount } from '@/lib/logins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.discriminatedUnion('step', [
  z.object({ step: z.literal('start'), server: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), other: z.boolean().default(false) }),
  z.object({ step: z.literal('code'), server: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), code: z.string().regex(LOGIN_CODE_RE) }),
  z.object({ step: z.literal('cancel'), server: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/) }),
]);

/**
 * Three-step Claude Code login for one server, driven from the phone:
 *   start  -> the server runs `claude auth login` in tmux and we return the authorize URL
 *   code   -> we paste the code back into that session and report whether it worked
 *   cancel -> kill the pending session
 * Face ID is required for start and code; the code never reaches a shell (tmux send-keys -l).
 */
export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;

  let body: unknown;
  try { body = await req.json(); } catch { return jsonError(400, 'invalid JSON'); }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, 'That does not look like a login code — copy the whole code from the Claude page.');
  }
  const input = parsed.data;
  const server = getServer(input.server);
  if (!server) return jsonError(400, `unknown server "${input.server}"`);

  if (input.step !== 'cancel') {
    const verb = input.step === 'start' ? 'claude-login-start' : 'claude-login-code';
    const check = checkStepUp(req, g.user, { verb, server: input.server });
    if (!check.ok) {
      await audit({ email: g.user.email, verb, server: input.server, ok: false, detail: `step-up ${check.reason}` });
      return jsonError(403, `Face ID required (${check.reason})`);
    }
  }

  const a = adapterFor(server);
  try {
    if (input.step === 'start') {
      // Fill in the account this server normally uses, unless the user asked for a different one.
      const account = input.other ? undefined : await usualAccount(input.server);
      const url = await a.claudeLoginStart(account);
      const ok = isLoginUrl(url);
      // The URL is a one-time authorize link, not a credential: recorded as an event, not a value.
      await audit({ email: g.user.email, verb: 'claude-login-start', server: input.server, ok, detail: ok ? 'authorize url issued' : 'no url printed' });
      if (!ok) return jsonError(502, 'The server did not print a login URL. Is Claude Code installed there?');
      return NextResponse.json({ url, account }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (input.step === 'code') {
      const status = await a.claudeLoginCode(input.code);
      forgetLogins();
      await audit({ email: g.user.email, verb: 'claude-login-code', server: input.server, ok: status.loggedIn, detail: status.loggedIn ? `logged in (${status.authMethod ?? 'unknown'})` : 'code rejected' });
      return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
    }
    await a.claudeLoginCancel();
    return NextResponse.json({ cancelled: true });
  } catch (e) {
    if (e instanceof ProtocolError) return jsonError(400, e.message);
    return jsonError(502, e instanceof Error ? e.message : 'login failed');
  }
}
