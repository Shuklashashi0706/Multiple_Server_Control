// The only module that turns an intent into an SSH command string.
//
// The dashboard never sends shell. It sends one of twelve verbs, and every argument is a value
// that exists in the validated inventory (matched by identity), except a Claude session id, which
// must match UUID_RE here and must exist as a transcript on the server (checked by the wrapper).
// The forced-command wrapper on each server (server/deploy-wrapper.sh) re-validates everything.

import { getProject, type Project, type Server } from './inventory';

export type Verb =
  | 'pm2-list'
  | 'git-status'
  | 'git-log'
  | 'git-fetch'
  | 'pm2-restart'
  | 'pm2-logs'
  | 'pm2-tail'
  | 'claude-sessions'
  | 'rc-status'
  | 'rc-start'
  | 'rc-link'
  | 'rc-stop'
  | 'deploy';

export interface Command {
  readonly verb: Verb;
  /** Exact string sent as the SSH command. */
  readonly text: string;
  /** True if the verb changes state on the server (audited, may need step-up). */
  readonly mutating: boolean;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type SessionChoice = 'new' | 'latest' | string;

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

function projectOf(server: Server, projectName: string): Project {
  const p = getProject(server, projectName);
  if (!p) throw new ProtocolError(`unknown project "${projectName}" on ${server.id}`);
  return p;
}

function make(verb: Verb, parts: string[], mutating: boolean): Command {
  return Object.freeze({ verb, text: [verb, ...parts].join(' '), mutating });
}

export const cmd = {
  pm2List(_server: Server): Command {
    return make('pm2-list', [], false);
  },
  gitStatus(server: Server, project: string): Command {
    return make('git-status', [projectOf(server, project).name], false);
  },
  gitLog(server: Server, project: string): Command {
    return make('git-log', [projectOf(server, project).name], false);
  },
  gitFetch(server: Server, project: string): Command {
    return make('git-fetch', [projectOf(server, project).name], true);
  },
  pm2Restart(server: Server, project: string): Command {
    return make('pm2-restart', [projectOf(server, project).name], true);
  },
  pm2Logs(server: Server, project: string): Command {
    return make('pm2-logs', [projectOf(server, project).name], false);
  },
  /** Live tail; the wrapper caps it at 10 minutes, the caller closes it sooner. */
  pm2Tail(server: Server, project: string): Command {
    return make('pm2-tail', [projectOf(server, project).name], false);
  },
  claudeSessions(server: Server, project: string): Command {
    return make('claude-sessions', [projectOf(server, project).name], false);
  },
  rcStatus(server: Server, project: string): Command {
    return make('rc-status', [projectOf(server, project).name], false);
  },
  rcStart(server: Server, project: string, session: SessionChoice = 'new'): Command {
    const p = projectOf(server, project);
    if (session !== 'new' && session !== 'latest' && !UUID_RE.test(session)) {
      throw new ProtocolError('session must be "new", "latest", or a session UUID');
    }
    return make('rc-start', [p.name, session], true);
  },
  rcLink(server: Server, project: string): Command {
    return make('rc-link', [projectOf(server, project).name], true); // reveals a credential: audited
  },
  rcStop(server: Server, project: string): Command {
    return make('rc-stop', [projectOf(server, project).name], true);
  },
  deploy(server: Server, project: string, branch: string): Command {
    const p = projectOf(server, project);
    if (!p.branches.includes(branch)) {
      throw new ProtocolError(`branch "${branch}" is not allowed for ${server.id}/${p.name}`);
    }
    return make('deploy', [p.name, branch], true);
  },
} as const;
