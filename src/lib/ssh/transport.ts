import type { Readable, Writable } from 'node:stream';
import type { Server } from '../inventory';
import type { Command } from '../protocol';

export interface ExecResult {
  stdout: string;
  stderr: string;
  /** Exit code, or null if the channel closed without one. */
  code: number | null;
}

export interface ExecOptions {
  timeoutMs?: number;
  /** Receive output as it arrives (deploy logs). The full result is still returned at the end. */
  onData?: (chunk: string, kind: 'stdout' | 'stderr') => void;
  /** Abort a long-running command (log tail): closes the channel, the remote process gets EOF/SIGPIPE. */
  signal?: AbortSignal;
}

export interface StreamOptions {
  /** Sent to the command's stdin, then stdin is closed. */
  input?: Readable;
  /** Receives stdout as raw bytes. Without it, stdout is returned as text. */
  output?: Writable;
  timeoutMs?: number;
}

/** Something that can run a verb on a server. Real: SshPool. Dev: FakeTransport. */
export interface Transport {
  exec(server: Server, command: Command, opts?: ExecOptions): Promise<ExecResult>;
  /** Like exec, but for files of any size: bytes are passed through, never held in memory. */
  stream(server: Server, command: Command, opts?: StreamOptions): Promise<ExecResult>;
  close(): Promise<void>;
}

export class TransportError extends Error {
  constructor(
    message: string,
    public readonly serverId: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'TransportError';
  }
}
