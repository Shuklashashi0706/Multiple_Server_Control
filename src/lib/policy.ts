// Pure policy, safe to import from client components (no Node APIs).

/**
 * Every verb the Face ID step-up flow can be asked to authorise. The passkey route validates against
 * this exact list, so adding a verb here is the only change needed — they cannot drift apart.
 */
export const STEP_UP_VERBS = [
  'pm2-restart',
  'git-fetch',
  'git-pull',
  'git-checkout',
  'claude-rename',
  'rc-start',
  'rc-stop',
  'rc-link',
  'deploy',
  'run-command',
  'claude-login-start',
  'claude-login-code',
  'project-add',
  'project-remove',
  'files',
  'passkey-register',
] as const;

export type StepUpVerb = (typeof STEP_UP_VERBS)[number];
export type Env = 'production' | 'staging' | 'development';

/**
 * Which actions need Face ID (asked once per sign-in; enrolling another passkey always asks). Reads never do; `git-fetch` is deliberately excluded because it only
 * downloads refs. `git-pull` and `git-checkout` always need it: they change which code is on disk,
 * so the next restart runs it.
 */
export function needsStepUp(env: Env | null, verb: StepUpVerb): boolean {
  if (verb === 'rc-start' || verb === 'rc-stop' || verb === 'rc-link' || verb === 'deploy' || verb === 'run-command' || verb === 'passkey-register') return true;
  if (verb === 'claude-rename') return true;
  if (verb === 'git-checkout' || verb === 'git-pull') return true;
  // Logging a server in to a Claude account is at least as sensitive as starting a session on it.
  if (verb === 'claude-login-start' || verb === 'claude-login-code') return true;
  // Copying files reads from one server and writes to another; `arg` is the hash of the whole request.
  if (verb === 'files') return true;
  if (verb === 'project-add' || verb === 'project-remove') return true;
  if (verb === 'pm2-restart') return env === 'production';
  return false;
}

/** The header every mutation must carry; browsers never attach it cross-site. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'server-control';
