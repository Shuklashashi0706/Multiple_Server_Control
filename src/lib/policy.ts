// Pure policy, safe to import from client components (no Node APIs).
import type { Verb } from './protocol';

export type StepUpVerb = Verb | 'passkey-register';
export type Env = 'production' | 'staging' | 'development';

/**
 * Which actions need Face ID. Reads never do; `git-fetch` is deliberately excluded because it only
 * downloads refs. `git-pull` and `git-checkout` always need it: they change which code is on disk,
 * so the next restart runs it.
 */
export function needsStepUp(env: Env | null, verb: StepUpVerb): boolean {
  if (verb === 'rc-start' || verb === 'rc-stop' || verb === 'rc-link' || verb === 'deploy' || verb === 'passkey-register') return true;
  if (verb === 'git-checkout' || verb === 'git-pull') return true;
  // Logging a server in to a Claude account is at least as sensitive as starting a session on it.
  if (verb === 'claude-login-start' || verb === 'claude-login-code') return true;
  if (verb === 'pm2-restart') return env === 'production';
  return false;
}

/** The header every mutation must carry; browsers never attach it cross-site. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'server-control';
