import { z } from 'zod';

export const claudeCheckSchema = z.object({
  installed: z.boolean(),
  version: z.string().max(80).nullable().default(null),
  loggedIn: z.boolean().default(false),
  authMethod: z.string().max(40).nullable().default(null),
  /** Which Claude account the server is signed in as. A Remote Control link only opens for it. */
  email: z.string().max(200).nullable().default(null),
  plan: z.string().max(40).nullable().default(null),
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
