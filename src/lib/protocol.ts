// The only module that turns an intent into an SSH command string.
//
// The dashboard never sends shell. It sends a verb plus arguments that are either
//   - a project DIRECTORY taken from the registry (never from a request), or
//   - a pm2 process NAME, which the wrapper checks against the live `pm2 jlist`, or
//   - a bounded literal (new | latest | a session UUID | an allowlisted branch).
// server/deploy-wrapper.sh re-validates every one of these independently.

import { getProject, type Project, type Server } from './inventory';
import { LOGIN_CODE_RE } from './login-code';

export type Verb =
  | 'pm2-list'
  | 'pm2-restart'
  | 'pm2-logs'
  | 'pm2-tail'
  | 'git-status'
  | 'git-log'
  | 'git-branches'
  | 'git-fetch'
  | 'git-pull'
  | 'git-checkout'
  | 'claude-sessions'
  | 'claude-rename'
  | 'claude-check'
  | 'claude-login-start'
  | 'claude-login-code'
  | 'claude-login-cancel'
  | 'rc-status'
  | 'rc-diagnose'
  | 'rc-start'
  | 'rc-link'
  | 'rc-stop'
  | 'deploy-branches'
  | 'deploy'
  | 'run-command'
  | 'list-folders'
  | 'host-info'
  | 'claude-auth'
  | 'file-list'
  | 'file-send'
  | 'file-receive'
  | 'share-wait'
  | 'share-take'
  | 'share-give'
  | 'share-answer';

export interface Command {
  readonly verb: Verb;
  /** Exact string sent as the SSH command. */
  readonly text: string;
  /** True if the verb changes state on the server (audited, may need step-up). */
  readonly mutating: boolean;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const PM2_NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export const DIR_RE = /^\/[A-Za-z0-9._\/-]+$/;
export const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,128}$/;
export { LOGIN_CODE_RE };

/** Passed to `claude auth login --email`; the wrapper checks the same shape. */
export const LOGIN_EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}$/;
const REQUEST_ID_RE = /^[0-9a-f]{16}$/;

export const MAX_COMMAND_CHARS = 8000;
export const MAX_SESSION_NAME = 100;

export type SessionChoice = 'new' | 'latest' | string;

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

/** A project's directory, looked up in the registry by identity — never taken from a request. */
function dirOf(server: Server, projectName: string): string {
  const p = getProject(server, projectName);
  if (!p) throw new ProtocolError(`unknown project "${projectName}" on ${server.id}`);
  if (!DIR_RE.test(p.dir) || p.dir.includes('..')) throw new ProtocolError(`invalid directory for "${projectName}"`);
  return p.dir;
}

function projectOf(server: Server, projectName: string): Project {
  const p = getProject(server, projectName);
  if (!p) throw new ProtocolError(`unknown project "${projectName}" on ${server.id}`);
  return p;
}

function pm2Name(name: string): string {
  if (!PM2_NAME_RE.test(name)) throw new ProtocolError(`invalid pm2 process name "${name}"`);
  return name;
}

function make(verb: Verb, parts: string[], mutating: boolean): Command {
  return Object.freeze({ verb, text: [verb, ...parts].join(' '), mutating });
}

/** A path below a project's folder, as typed on the phone. The server checks where it really leads. */
function relPath(p: string): string {
  if (p.length > 1000 || p.startsWith('/') || p.includes('\0') || p.split('/').includes('..')) throw new ProtocolError('invalid path');
  return p;
}

const encode = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');

function requestId(id: string): string {
  if (!REQUEST_ID_RE.test(id)) throw new ProtocolError('invalid request id');
  return id;
}

/** What a server needs to know to accept one shared item. */
export interface GiveMeta {
  name: string;
  kind: 'file' | 'folder';
  bytes: number;
  rawBytes: number;
  sha256: string;
  exec?: boolean;
  ifExists?: 'ask' | 'both' | 'replace';
}

export const cmd = {
  // --- server-wide ---
  hostInfo(_server: Server): Command {
    return make('host-info', [], false);
  },
  /** Git folders the wrapper would accept, for the "add a folder" list. */
  listFolders(_server: Server): Command {
    return make('list-folders', [], false);
  },
  pm2List(_server: Server): Command {
    return make('pm2-list', [], false);
  },
  /** Any process pm2 currently runs — the wrapper rejects a name that is not in `pm2 jlist`. */
  pm2Restart(_server: Server, process: string): Command {
    return make('pm2-restart', [pm2Name(process)], true);
  },
  pm2Logs(_server: Server, process: string): Command {
    return make('pm2-logs', [pm2Name(process)], false);
  },
  pm2Tail(_server: Server, process: string): Command {
    return make('pm2-tail', [pm2Name(process)], false);
  },

  // --- per registered project ---
  gitStatus(server: Server, project: string): Command {
    return make('git-status', [dirOf(server, project)], false);
  },
  gitLog(server: Server, project: string): Command {
    return make('git-log', [dirOf(server, project)], false);
  },
  gitBranches(server: Server, project: string): Command {
    return make('git-branches', [dirOf(server, project)], false);
  },
  gitFetch(server: Server, project: string): Command {
    return make('git-fetch', [dirOf(server, project)], true);
  },
  /**
   * Fast-forward the current branch to its upstream. Like checkout, this changes files on disk but
   * installs, builds and restarts nothing — so it is not limited to `deployBranches`.
   */
  gitPull(server: Server, project: string): Command {
    return make('git-pull', [dirOf(server, project)], true);
  },
  /**
   * Switch the working tree to an existing branch. Deliberately NOT limited to `deployBranches`:
   * checkout installs nothing, builds nothing and restarts nothing, so it cannot run build scripts
   * from a branch. The wrapper additionally refuses a ref that does not already exist locally or on
   * origin, and git itself refuses when the switch would discard uncommitted work.
   */
  gitCheckout(server: Server, project: string, branch: string): Command {
    const dir = dirOf(server, project);
    if (!BRANCH_RE.test(branch)) throw new ProtocolError(`invalid branch name "${branch}"`);
    return make('git-checkout', [dir, branch], true);
  },
  claudeSessions(server: Server, project: string): Command {
    return make('claude-sessions', [dirOf(server, project)], false);
  },
  /** Name a session. Base64, because a name is free text. */
  claudeRename(server: Server, project: string, session: string, title: string): Command {
    const dir = dirOf(server, project);
    if (!UUID_RE.test(session)) throw new ProtocolError('invalid session id');
    const clean = title.replace(/\s+/g, ' ').trim();
    if (!clean || [...clean].length > MAX_SESSION_NAME) throw new ProtocolError(`a name must be 1 to ${MAX_SESSION_NAME} characters`);
    return make('claude-rename', [dir, session, Buffer.from(clean, 'utf8').toString('base64')], true);
  },
  /** Why Remote Control would fail here: binary, login, or directory trust. */
  claudeCheck(server: Server, project: string): Command {
    return make('claude-check', [dirOf(server, project)], false);
  },
  /** Server-wide login, not per project. Returns the authorize URL to open on the phone. */
  claudeLoginStart(_server: Server, email?: string): Command {
    if (email !== undefined && !LOGIN_EMAIL_RE.test(email)) throw new ProtocolError('invalid email address');
    return make('claude-login-start', email ? [email] : [], true);
  },
  claudeLoginCode(_server: Server, code: string): Command {
    if (!LOGIN_CODE_RE.test(code)) throw new ProtocolError('that does not look like a login code');
    return make('claude-login-code', [code], true);
  },
  claudeLoginCancel(_server: Server): Command {
    return make('claude-login-cancel', [], true);
  },

  /** Is this server signed in to Claude, and as whom? Not tied to a project. */
  claudeAuth(_server: Server): Command {
    return make('claude-auth', [], false);
  },

  // --- file sharing: paths travel base64-encoded, so spaces and accents in names are fine ---
  fileList(server: Server, project: string, path: string): Command {
    return make('file-list', [dirOf(server, project), encode({ path: relPath(path) })], false);
  },
  fileSend(server: Server, project: string, path: string): Command {
    return make('file-send', [dirOf(server, project), encode({ path: relPath(path) })], false);
  },
  fileReceive(server: Server, project: string, folder: string, meta: GiveMeta): Command {
    return make('file-receive', [dirOf(server, project), encode({ ...meta, folder: relPath(folder) })], true);
  },
  shareWait(_server: Server): Command {
    return make('share-wait', [], false);
  },
  shareTake(_server: Server, id: string): Command {
    return make('share-take', [requestId(id)], false);
  },
  shareGive(_server: Server, id: string, meta: GiveMeta): Command {
    return make('share-give', [requestId(id), encode(meta)], true);
  },
  shareAnswer(_server: Server, id: string): Command {
    return make('share-answer', [requestId(id)], false);
  },

  rcDiagnose(server: Server, project: string): Command {
    return make('rc-diagnose', [dirOf(server, project)], false);
  },
  rcStatus(server: Server, project: string): Command {
    return make('rc-status', [dirOf(server, project)], false);
  },
  rcStart(server: Server, project: string, session: SessionChoice = 'new'): Command {
    const dir = dirOf(server, project);
    if (session !== 'new' && session !== 'latest' && !UUID_RE.test(session)) {
      throw new ProtocolError('session must be "new", "latest", or a session UUID');
    }
    return make('rc-start', [dir, session], true);
  },
  rcLink(server: Server, project: string): Command {
    return make('rc-link', [dirOf(server, project)], true); // reveals a credential: audited
  },
  rcStop(server: Server, project: string): Command {
    return make('rc-stop', [dirOf(server, project)], true);
  },

  /**
   * The one verb that carries free text: a command the user typed, run by bash on the server. It
   * travels base64-encoded so nothing in it is interpreted on the way. The wrapper refuses it unless
   * that server has been opted in (/etc/server-control/allow-run).
   */
  runCommand(server: Server, project: string | undefined, command: string): Command {
    if (!command.trim() || command.length > MAX_COMMAND_CHARS || command.includes('\0')) {
      throw new ProtocolError(`command must be 1 to ${MAX_COMMAND_CHARS} characters`);
    }
    const text = Buffer.from(command.replace(/\r\n?/g, '\n'), 'utf8').toString('base64');
    return make('run-command', [text, project === undefined ? '-' : dirOf(server, project)], true);
  },

  // --- deploy: allowlisted in the registry AND in the server's wrapper ---
  deployBranches(server: Server, project: string): Command {
    return make('deploy-branches', [dirOf(server, project)], false);
  },
  deploy(server: Server, project: string, branch: string): Command {
    const p = projectOf(server, project);
    if (!p.deployBranches.includes(branch)) {
      throw new ProtocolError(`branch "${branch}" is not allowed for ${server.id}/${p.name}`);
    }
    return make('deploy', [dirOf(server, project), branch], true);
  },
} as const;
