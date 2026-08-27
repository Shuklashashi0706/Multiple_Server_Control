import { z } from 'zod';
import { UUID_RE } from '../protocol';

export const claudeSessionSchema = z.object({
  id: z.string().regex(UUID_RE),
  title: z.string().max(200),
  firstPrompt: z.string().max(200).default(''),
  lastAt: z.string().datetime({ offset: true }),
  gitBranch: z.string().max(128).nullable().default(null),
  turns: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});

export type ClaudeSession = z.infer<typeof claudeSessionSchema>;

/** Parse the JSON printed by server/claude-sessions.mjs (via the `claude-sessions` verb). */
export function parseClaudeSessions(stdout: string): ClaudeSession[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  return z.array(claudeSessionSchema).parse(JSON.parse(trimmed));
}
