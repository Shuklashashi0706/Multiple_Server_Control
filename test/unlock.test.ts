import { beforeAll, describe, expect, it } from 'vitest';
import { mintStepUp, mintUnlock, UNLOCK_MS, verifyStepUp, verifyUnlock } from '@/lib/stepup';

beforeAll(() => { process.env.AUTH_SECRET = 'test-secret'; });

describe('unlock (Face ID once per sign-in)', () => {
  const now = 1_800_000_000_000;
  it('works repeatedly for the same user and sign-in, until it expires', () => {
    const t = mintUnlock('Me@x.y', 'sid-1', now);
    expect(verifyUnlock(t, 'me@x.y', 'sid-1', now)).toBe(true);
    expect(verifyUnlock(t, 'me@x.y', 'sid-1', now + UNLOCK_MS)).toBe(true);
    expect(verifyUnlock(t, 'me@x.y', 'sid-1', now + UNLOCK_MS + 1)).toBe(false);
  });
  it('is refused for another sign-in, another user, no sign-in id, or a forged value', () => {
    const t = mintUnlock('me@x.y', 'sid-1', now);
    expect(verifyUnlock(t, 'me@x.y', 'sid-2', now)).toBe(false);
    expect(verifyUnlock(t, 'you@x.y', 'sid-1', now)).toBe(false);
    expect(verifyUnlock(t, 'me@x.y', undefined, now)).toBe(false);
    const [p] = t.split('.');
    expect(verifyUnlock(`${p}.AAAA`, 'me@x.y', 'sid-1', now)).toBe(false);
    expect(verifyUnlock(undefined, 'me@x.y', 'sid-1', now)).toBe(false);
  });
  it('is not interchangeable with a single-action token', () => {
    const action = { verb: 'deploy', server: 's' } as const;
    expect(verifyStepUp(mintUnlock('me@x.y', 'sid-1', now), 'me@x.y', action, now).ok).toBe(false);
    expect(verifyUnlock(mintStepUp('me@x.y', action, now), 'me@x.y', 'sid-1', now)).toBe(false);
  });
});
