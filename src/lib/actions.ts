// Mutations: policy check → protocol → transport → audit. Routes stay thin.

import { z } from 'zod';
import { getServer, type Server } from './inventory';
import { BRANCH_RE, cmd, MAX_SESSION_NAME, PM2_NAME_RE, UUID_RE, type Command, type Verb } from './protocol';
import { adapterFor } from './adapter';
import { claudeBlocker } from './parse/claude';
import { getTransport, TransportError } from './ssh';
import { audit } from './audit';
import { needsStepUp, type StepUpAction, type StepUpCheck } from './stepup';

const ids = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const pm2Name = z.string().regex(PM2_NAME_RE);

export const actionSchema = z.discriminatedUnion('verb', [
  // pm2 verbs act on any process pm2 currently runs, not only registered projects.
  z.object({ verb: z.literal('pm2-restart'), server: ids, process: pm2Name }),
  z.object({ verb: z.literal('git-fetch'), server: ids, project: ids }),
  z.object({ verb: z.literal('git-pull'), server: ids, project: ids }),
  z.object({ verb: z.literal('git-checkout'), server: ids, project: ids, arg: z.string().regex(BRANCH_RE) }),
  z.object({ verb: z.literal('claude-rename'), server: ids, project: ids, arg: z.string().regex(UUID_RE), title: z.string().min(1).max(MAX_SESSION_NAME * 2) }),
  z.object({ verb: z.literal('rc-stop'), server: ids, project: ids }),
  z.object({ verb: z.literal('rc-link'), server: ids, project: ids }),
  z.object({
    verb: z.literal('rc-start'),
    server: ids,
    project: ids,
    arg: z.union([z.literal('new'), z.literal('latest'), z.string().regex(UUID_RE)]).default('new'),
  }),
]);

export type ActionInput = z.infer<typeof actionSchema>;

export interface ActionResult {
  ok: boolean;
  verb: Verb;
  server: string;
  target: string;
  output?: string; // trimmed stdout, safe to show (never a link)
  link?: string; // only for rc-start / rc-link; never audited
  error?: string;
  ms: number;
}

export class ActionError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ActionError';
  }
}

/** What the action acts on: a pm2 process for pm2 verbs, otherwise a registered project. */
function targetOf(a: ActionInput): string {
  return a.verb === 'pm2-restart' ? a.process : a.project;
}

function toCommand(server: Server, a: ActionInput): Command {
  switch (a.verb) {
    case 'pm2-restart': return cmd.pm2Restart(server, a.process);
    case 'git-fetch': return cmd.gitFetch(server, a.project);
    case 'git-pull': return cmd.gitPull(server, a.project);
    case 'git-checkout': return cmd.gitCheckout(server, a.project, a.arg);
    case 'claude-rename': return cmd.claudeRename(server, a.project, a.arg, a.title);
    case 'rc-stop': return cmd.rcStop(server, a.project);
    case 'rc-link': return cmd.rcLink(server, a.project);
    case 'rc-start': return cmd.rcStart(server, a.project, a.arg);
  }
}

const LINK_RE = /^https:\/\/claude\.ai\/code(\/session_[A-Za-z0-9]{24}|\?environment=env_[A-Za-z0-9]{24})$/;

async function execChecked(server: Server, c: Command, timeoutMs?: number): Promise<string> {
  const r = await adapterFor(server).raw(c, { timeoutMs });
  if (r.code !== 0) throw new Error(`${c.verb} exited ${r.code}: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
  return r.stdout.trim();
}

/** Poll rc-link until the CLI has printed a link (it takes a few seconds after start). */
const LINK_TRIES = 15;
const LINK_EVERY_MS = 2000;
export const LINK_WAIT_SECONDS = (LINK_TRIES * LINK_EVERY_MS) / 1000;

async function waitForLink(server: Server, project: string, tries = LINK_TRIES, everyMs = LINK_EVERY_MS): Promise<string | null> {
  for (let i = 0; i < tries; i++) {
    const out = await execChecked(server, cmd.rcLink(server, project));
    if (LINK_RE.test(out)) return out;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return null;
}

/**
 * Explain a missing Remote Control link using only what the server reports: Claude's own refusal if
 * it has one, otherwise the session's actual output. Never infers a cause — a wrong explanation is
 * worse than none, because it sends you to fix something that is not broken.
 */
async function explainNoLink(server: Server, project: string, waitedSeconds: number): Promise<string> {
  const a = adapterFor(server);
  const dir = getServer(server.id)?.projects.find((p) => p.name === project)?.dir ?? project;
  const preamble = `No Remote Control link appeared within ${waitedSeconds} seconds.`;

  // 1. Claude's own words, when it refused outright (too old, device not enrolled, logged out,
  //    directory untrusted). These name both the cause and the fix, so they beat anything inferred.
  try {
    const blocker = claudeBlocker(await a.claudeCheck(project), dir);
    if (blocker) return blocker;
  } catch {
    /* a failed check must never become an invented explanation — fall through to the facts */
  }

  // 2. Otherwise: exactly what the session printed, plus the tmux session's name and state.
  try {
    const printed = (await a.rcDiagnose(project)).trim();
    if (printed) return `${preamble} The session on ${server.id} reports:\n${printed}`;
  } catch (e) {
    return `${preamble} Reading the session's output also failed: ${e instanceof Error ? e.message : String(e)}`;
  }

  // 3. Reached only when the server answered with nothing at all. States that, and nothing more.
  return `${preamble} ${server.id} reported no output for ${project} and gave no reason.`;
}

/**
 * Run one mutation on behalf of `email`. `stepUp` is asked only when the policy requires Face ID. Throws ActionError with an HTTP status for policy failures; transport/wrapper failures
 * are returned as ok:false so the caller can show them.
 */
export async function runAction(email: string, input: ActionInput, stepUp: (action: StepUpAction) => StepUpCheck): Promise<ActionResult> {
  const server = getServer(input.server);
  if (!server) throw new ActionError(`unknown server "${input.server}"`, 400);
  const target = targetOf(input);
  const arg = 'arg' in input ? input.arg : undefined;
  const stepAction: StepUpAction = { verb: input.verb, server: input.server, target, arg };

  if (needsStepUp(server.env, input.verb)) {
    const check = stepUp(stepAction);
    if (!check.ok) {
      await audit({ email, verb: input.verb, server: input.server, project: target, arg, ok: false, detail: `step-up ${check.reason}` });
      throw new ActionError(`Face ID required (${check.reason})`, 403);
    }
  }

  let command: Command;
  try {
    command = toCommand(server, input);
  } catch (e) {
    await audit({ email, verb: input.verb, server: input.server, project: target, arg, ok: false, detail: (e as Error).message });
    throw new ActionError((e as Error).message, 400);
  }

  const started = Date.now();
  const base = { verb: input.verb, server: input.server, target } as const;
  try {
    let output: string | undefined;
    let link: string | undefined;
    if (input.verb === 'rc-start') {
      output = await execChecked(server, command);
      if (output === 'started' || output === 'running') {
        link = (await waitForLink(server, input.project)) ?? undefined;
      }
      if (!link) {
        // Report what the server says, not what we suspect.
        const why = await explainNoLink(server, input.project, LINK_WAIT_SECONDS);
        await audit({ email, verb: input.verb, server: input.server, project: target, arg, ok: false, ms: Date.now() - started, detail: why });
        return { ok: false, ...base, error: why, ms: Date.now() - started };
      }
    } else if (input.verb === 'rc-link') {
      const out = await execChecked(server, command);
      link = LINK_RE.test(out) ? out : undefined;
      if (!link) {
        const why = await explainNoLink(server, input.project, LINK_WAIT_SECONDS);
        await audit({ email, verb: input.verb, server: input.server, project: target, arg, ok: false, ms: Date.now() - started, detail: why });
        return { ok: false, ...base, error: why, ms: Date.now() - started };
      }
    } else {
      output = await execChecked(server, command, 60_000);
    }
    const ms = Date.now() - started;
    await audit({ email, verb: input.verb, server: input.server, project: target, arg, ok: true, ms, detail: link ? 'link revealed' : output?.slice(0, 120) });
    return { ok: true, ...base, output, link, ms };
  } catch (e) {
    const ms = Date.now() - started;
    const error = e instanceof TransportError || e instanceof Error ? e.message : String(e);
    await audit({ email, verb: input.verb, server: input.server, project: target, arg, ok: false, ms, detail: error.slice(0, 200) });
    return { ok: false, ...base, error, ms };
  }
}

export { getTransport };
