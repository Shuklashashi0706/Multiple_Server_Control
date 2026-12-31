import { z } from 'zod';

export const claudeCheckSchema = z.object({
  installed: z.boolean(),
  version: z.string().max(80).nullable().default(null),
  loggedIn: z.boolean().default(false),
  authMethod: z.string().max(40).nullable().default(null),
  /** Which Claude account the server is signed in as. A Remote Control link only opens for it. */
  email: z.string().max(200).nullable().default(null),
  plan: z.string().max(40).nullable().default(null),
  /** When the sign-in ends (Claude Code 2.1.318+); null when the server does not say. */
  loginExpiresAt: z.string().max(40).nullable().default(null),
  /** Whether `claude remote-control` can run at all on this build. */
  remoteControl: z.boolean().default(true),
  /** Claude's own words when it cannot — passed through, never paraphrased. */
  remoteControlError: z.string().max(400).nullable().default(null),
  trusted: z.boolean().default(false),
});

export type ClaudeCheck = z.infer<typeof claudeCheckSchema>;

/** Parse the JSON printed by the wrapper's `claude-check` verb. */
export function parseClaudeCheck(stdout: string): ClaudeCheck {
  const t = stdout.trim();
  if (!t) throw new Error('claude-check returned nothing');
  return claudeCheckSchema.parse(JSON.parse(t.slice(t.indexOf('{'))));
}

export interface ClaudeAuth {
  installed: boolean;
  loggedIn: boolean;
  email: string | null;
  loginExpiresAt: string | null;
}

/** Parse the `claude-auth` verb. Throws when the answer is not a clear yes or no. */
export function parseClaudeAuth(stdout: string): ClaudeAuth {
  const i = stdout.indexOf('{');
  const j = (i === -1 ? {} : JSON.parse(stdout.slice(i))) as Record<string, unknown>;
  if (j.installed === false) return { installed: false, loggedIn: false, email: null, loginExpiresAt: null };
  if (typeof j.loggedIn !== 'boolean') throw new Error('Claude did not say whether it is signed in');
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : null);
  return { installed: true, loggedIn: j.loggedIn, email: str(j.email), loginExpiresAt: str(j.loginExpiresAt) };
}

/** The sign-in link Claude prints. Its host has moved between claude.com and claude.ai. */
export function isLoginUrl(url: string): boolean {
  return /^https:\/\/claude\.(ai|com)\/[A-Za-z0-9./_-]*oauth\/authorize\?\S+$/.test(url);
}

/** Parse `claude auth status --json`, which the wrapper echoes after a login attempt. */
export function parseAuthStatus(stdout: string): { loggedIn: boolean; authMethod: string | null } {
  const i = stdout.indexOf('{');
  if (i === -1) return { loggedIn: false, authMethod: null };
  try {
    const j = JSON.parse(stdout.slice(i)) as { loggedIn?: unknown; authMethod?: unknown };
    return {
      loggedIn: j.loggedIn === true,
      authMethod: typeof j.authMethod === 'string' ? j.authMethod : null,
    };
  } catch {
    return { loggedIn: false, authMethod: null };
  }
}

const WARN_DAYS = 7;

/** A warning when the server's Claude sign-in has ended or ends within a week, else null. */
export function loginExpiryWarning(c: Pick<ClaudeCheck, 'loggedIn' | 'loginExpiresAt'>, now: number = Date.now()): string | null {
  if (!c.loggedIn || !c.loginExpiresAt) return null;
  const at = Date.parse(c.loginExpiresAt);
  if (Number.isNaN(at)) return null;
  const day = new Date(at).toISOString().slice(0, 10);
  if (at <= now) return `Claude reports that this server's sign-in ended on ${day}. Sign in again.`;
  const days = Math.ceil((at - now) / 86_400_000);
  return days <= WARN_DAYS ? `This server's Claude sign-in ends in ${days} day${days === 1 ? '' : 's'} (${day}). Sign in again before then.` : null;
}

/**
 * Turn a check into the sentence the dashboard should show, or null when Remote Control should work.
 * Says what to do, not just what is wrong.
 */
export function claudeBlocker(c: ClaudeCheck, dir: string): string | null {
  if (!c.installed) return 'Claude Code is not installed on this server.';
  // Claude's own message wins over anything we could infer — it names the real cause and the fix.
  if (!c.remoteControl && c.remoteControlError) return c.remoteControlError;
  if (!c.remoteControl) return 'Claude Code on this server cannot run Remote Control, and gave no reason.';
  if (!c.loggedIn) return 'Claude Code is not logged in on this server.';
  if (!c.trusted) return `Claude Code has not been trusted for this directory. Run once on the server: cd ${dir} && claude`;
  return null;
}
