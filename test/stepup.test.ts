import { beforeAll, describe, expect, it } from 'vitest';
import { mintStepUp, verifyStepUp } from '@/lib/stepup';
import { needsStepUp, STEP_UP_VERBS } from '@/lib/policy';

beforeAll(() => {
  process.env.AUTH_SECRET = 'test-secret-for-stepup';
});

const email = 'Kushal@NFThing.com';
const action = { verb: 'pm2-restart' as const, server: 'srv-a', target: 'api' };

describe('step-up tokens', () => {
  it('accepts a fresh token for the same action and user, once', () => {
    const t = mintStepUp(email, action);
    expect(verifyStepUp(t, 'kushal@nfthing.com', action)).toEqual({ ok: true });
    expect(verifyStepUp(t, 'kushal@nfthing.com', action)).toMatchObject({ ok: false, reason: 'already used' });
  });

  it('rejects a token used for a different action, project or arg', () => {
    const t = mintStepUp(email, { verb: 'rc-start', server: 'srv-a', target: 'api', arg: 'new' });
    expect(verifyStepUp(t, email, { verb: 'rc-stop', server: 'srv-a', target: 'api' })).toMatchObject({ ok: false });
    expect(verifyStepUp(t, email, { verb: 'rc-start', server: 'srv-a', target: 'worker', arg: 'new' })).toMatchObject({ ok: false });
    expect(verifyStepUp(t, email, { verb: 'rc-start', server: 'srv-a', target: 'api', arg: 'latest' })).toMatchObject({ ok: false });
    expect(verifyStepUp(t, email, { verb: 'rc-start', server: 'srv-b', target: 'api', arg: 'new' })).toMatchObject({ ok: false });
  });

  it('rejects another user, expiry, tampering and garbage', () => {
    const now = 1_700_000_000_000;
    const t = mintStepUp(email, action, now);
    expect(verifyStepUp(t, 'other@example.com', action, now)).toMatchObject({ ok: false, reason: 'wrong user' });
    expect(verifyStepUp(t, email, action, now + 61_000)).toMatchObject({ ok: false, reason: 'expired' });
    const [p, s] = t.split('.') as [string, string];
    expect(verifyStepUp(`${p}x.${s}`, email, action, now)).toMatchObject({ ok: false });
    expect(verifyStepUp(`${p}.${s.slice(0, -2)}AA`, email, action, now)).toMatchObject({ ok: false, reason: 'bad signature' });
    expect(verifyStepUp('nonsense', email, action, now)).toMatchObject({ ok: false });
    expect(verifyStepUp(null, email, action, now)).toMatchObject({ ok: false, reason: 'missing' });
  });
});

describe('policy', () => {
  it('requires Face ID for Claude and deploys everywhere, restarts only on production, never for fetch', () => {
    expect(needsStepUp('development', 'rc-start')).toBe(true);
    expect(needsStepUp('development', 'rc-link')).toBe(true);
    expect(needsStepUp('staging', 'deploy')).toBe(true);
    expect(needsStepUp('production', 'pm2-restart')).toBe(true);
    expect(needsStepUp('staging', 'pm2-restart')).toBe(false);
    expect(needsStepUp('production', 'git-fetch')).toBe(false);
    expect(needsStepUp('development', 'git-checkout')).toBe(true); // changes what the next restart runs
    expect(needsStepUp('development', 'git-pull')).toBe(true);
    expect(needsStepUp('development', 'run-command')).toBe(true);
    expect(needsStepUp(null, 'passkey-register')).toBe(true);
    expect(needsStepUp(null, 'claude-login-start')).toBe(true);
    expect(needsStepUp(null, 'claude-login-code')).toBe(true);
  });

  it('every verb that needs step-up is one the passkey route will accept', () => {
    // The route validates against STEP_UP_VERBS, so anything needing Face ID must be in that list —
    // otherwise the phone gets "invalid action" before the prompt even appears.
    for (const verb of ['pm2-restart', 'git-pull', 'git-checkout', 'rc-start', 'rc-stop', 'rc-link',
                        'deploy', 'run-command', 'claude-login-start', 'claude-login-code', 'passkey-register'] as const) {
      expect(STEP_UP_VERBS).toContain(verb);
    }
  });
});
