// The seam between "what the dashboard needs from a server" and "how we get it".
//
// Today there is one implementation: SshAdapter, which speaks the wrapper's verbs over a pooled
// ssh2 connection. A box that is not pm2/SSH-shaped becomes a second implementation of this
// interface rather than a rewrite of the UI. Capabilities let the UI hide what a server can't do.

import type { Server } from './inventory';
import { cmd, type Command } from './protocol';
import { getTransport, TransportError } from './ssh';
import type { ExecOptions } from './ssh/transport';
import { parsePm2List, type Pm2Process } from './parse/pm2';
import { parseGitLog, parsePorcelainV2, type Commit, type GitStatus } from './parse/git';
import { parseBranches, type Branch } from './parse/branches';
import { parseFolders, type Folder } from './parse/folders';
import { parseClaudeSessions, type ClaudeSession } from './parse/sessions';
import { parseHostInfo, type HostInfo } from './parse/hostinfo';
import { parseAuthStatus, parseClaudeAuth, parseClaudeCheck, type ClaudeAuth, type ClaudeCheck } from './parse/claude';

export type RcState = 'running' | 'stopped' | 'unknown';

export interface Capabilities {
  pm2: boolean;
  git: boolean;
  claude: boolean;
  logs: boolean;
}

export interface ServerAdapter {
  readonly server: Server;
  capabilities(): Capabilities;
  hostInfo(): Promise<HostInfo>;
  listFolders(): Promise<Folder[]>;
  listProcesses(): Promise<Pm2Process[]>;
  restart(process: string): Promise<string>;
  gitStatus(project: string): Promise<GitStatus>;
  gitLog(project: string): Promise<Commit[]>;
  gitBranches(project: string, currentBranch?: string | null): Promise<Branch[]>;
  gitFetch(project: string): Promise<string>;
  claudeSessions(project: string): Promise<ClaudeSession[]>;
  claudeCheck(project: string): Promise<ClaudeCheck>;
  claudeAuth(): Promise<ClaudeAuth>;
  claudeLoginStart(email?: string): Promise<string>;
  claudeLoginCode(code: string): Promise<{ loggedIn: boolean; authMethod: string | null }>;
  claudeLoginCancel(): Promise<void>;
  rcDiagnose(project: string): Promise<string>;
  rcStatus(project: string): Promise<RcState>;
  deployBranches(project: string): Promise<string[]>;
  /** Escape hatch for streaming callers (deploy, log tail) that need the raw exec. */
  raw(command: Command, opts?: ExecOptions): Promise<{ stdout: string; stderr: string; code: number | null }>;
}

export class SshAdapter implements ServerAdapter {
  constructor(readonly server: Server) {}

  capabilities(): Capabilities {
    return { pm2: true, git: true, claude: true, logs: true };
  }

  raw(command: Command, opts: ExecOptions = {}) {
    return getTransport().exec(this.server, command, opts);
  }

  private async run<T>(command: Command, parse: (stdout: string) => T, timeoutMs?: number): Promise<T> {
    const r = await this.raw(command, { timeoutMs });
    if (r.code !== 0) {
      const detail = (r.stderr || r.stdout).trim().slice(0, 200) || 'no output';
      throw new TransportError(`${command.verb} exited ${r.code}: ${detail}`, this.server.id);
    }
    return parse(r.stdout);
  }

  hostInfo() {
    return this.run(cmd.hostInfo(this.server), parseHostInfo);
  }
  listFolders() {
    return this.run(cmd.listFolders(this.server), parseFolders, 30_000);
  }
  listProcesses() {
    return this.run(cmd.pm2List(this.server), (s) => parsePm2List(s));
  }
  restart(process: string) {
    return this.run(cmd.pm2Restart(this.server, process), (s) => s.trim(), 60_000);
  }
  gitStatus(project: string) {
    return this.run(cmd.gitStatus(this.server, project), parsePorcelainV2);
  }
  gitLog(project: string) {
    return this.run(cmd.gitLog(this.server, project), parseGitLog);
  }
  gitBranches(project: string, currentBranch: string | null = null) {
    return this.run(cmd.gitBranches(this.server, project), (s) => parseBranches(s, currentBranch));
  }
  gitFetch(project: string) {
    return this.run(cmd.gitFetch(this.server, project), (s) => s.trim(), 60_000);
  }
  claudeSessions(project: string) {
    return this.run(cmd.claudeSessions(this.server, project), parseClaudeSessions);
  }
  claudeCheck(project: string) {
    return this.run(cmd.claudeCheck(this.server, project), parseClaudeCheck, 40_000);
  }
  claudeAuth() {
    return this.run(cmd.claudeAuth(this.server), parseClaudeAuth, 40_000);
  }
  /** Starts the login on the server and returns the URL to open on the phone. */
  claudeLoginStart(email?: string) {
    return this.run(cmd.claudeLoginStart(this.server, email), (s) => s.trim(), 60_000);
  }
  /** Pastes the code back and reports whether the server is now logged in. */
  claudeLoginCode(code: string) {
    return this.run(cmd.claudeLoginCode(this.server, code), parseAuthStatus, 120_000);
  }
  async claudeLoginCancel() {
    await this.run(cmd.claudeLoginCancel(this.server), () => undefined, 30_000);
  }
  /** Exactly what the session printed. Never interpreted, only relayed. */
  rcDiagnose(project: string) {
    return this.run(cmd.rcDiagnose(this.server, project), (s) => s.trim(), 30_000);
  }
  rcStatus(project: string) {
    return this.run(cmd.rcStatus(this.server, project), (s): RcState => {
      const v = s.trim();
      return v === 'running' ? 'running' : v === 'stopped' ? 'stopped' : 'unknown';
    });
  }
  deployBranches(project: string) {
    return this.run(cmd.deployBranches(this.server, project), (s) =>
      s.split('\n').map((l) => l.trim()).filter(Boolean),
    );
  }
}

export function adapterFor(server: Server): ServerAdapter {
  return new SshAdapter(server);
}
