import { Client } from 'ssh2';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Server } from '../inventory';
import type { Command } from '../protocol';
import { TransportError, type ExecOptions, type ExecResult, type Transport } from './transport';
import { Limiter } from './limiter';

interface Conn {
  client: Client;
  ready: Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const CONNECT_TIMEOUT_MS = 10_000;
const BACKOFF_MS = 5_000;
/** sshd's MaxSessions defaults to 10 channels per connection; stay well under it. */
const MAX_CHANNELS_PER_SERVER = 6;

/** Fingerprint in OpenSSH form (SHA256:base64, no padding) of a raw public key blob. */
export function fingerprintOf(hostKey: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(hostKey).digest('base64').replace(/=+$/, '');
}

function normalizeFp(fp: string): string {
  return fp.replace(/=+$/, '');
}

/**
 * One pooled ssh2 connection per server, host key pinned to the inventory fingerprint.
 * Reconnects lazily on the next exec after a drop, with a short back-off after a failed connect.
 */
export class SshPool implements Transport {
  private conns = new Map<string, Conn>();
  private lastFailure = new Map<string, number>();
  private limiters = new Map<string, Limiter>();
  private key: Buffer | null = null;

  constructor(private readonly keyPath: string) {}

  private limiter(serverId: string): Limiter {
    let l = this.limiters.get(serverId);
    if (!l) {
      l = new Limiter(MAX_CHANNELS_PER_SERVER);
      this.limiters.set(serverId, l);
    }
    return l;
  }

  private async privateKey(): Promise<Buffer> {
    if (!this.key) {
      try {
        this.key = await readFile(this.keyPath);
      } catch (e) {
        throw new Error(`cannot read SSH key at ${this.keyPath}: ${(e as Error).message}`);
      }
    }
    return this.key;
  }

  private async connect(server: Server): Promise<Conn> {
    const existing = this.conns.get(server.id);
    if (existing) return existing;

    const failedAt = this.lastFailure.get(server.id);
    if (failedAt && Date.now() - failedAt < BACKOFF_MS) {
      throw new TransportError('recent connection failure, backing off', server.id);
    }

    const privateKey = await this.privateKey();
    const expected = normalizeFp(server.hostKeyFingerprint);
    const client = new Client();

    const ready = new Promise<void>((resolve, reject) => {
      client.once('ready', () => resolve());
      client.once('error', (err) => reject(err));
      client.connect({
        host: server.host,
        port: server.port,
        username: server.user,
        privateKey,
        readyTimeout: CONNECT_TIMEOUT_MS,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 3,
        // Pin the host key. A mismatch is a hard failure, never a prompt.
        hostVerifier: (hostKey: Buffer) => fingerprintOf(hostKey).replace(/^SHA256:/, '') === expected.replace(/^SHA256:/, ''),
      });
    });

    const conn: Conn = { client, ready };
    this.conns.set(server.id, conn);
    const drop = () => {
      if (this.conns.get(server.id) === conn) this.conns.delete(server.id);
    };
    client.on('close', drop);
    client.on('end', drop);
    client.on('error', drop); // after 'ready', an unhandled error event would throw

    try {
      await ready;
      this.lastFailure.delete(server.id);
      return conn;
    } catch (e) {
      drop();
      this.lastFailure.set(server.id, Date.now());
      client.end();
      const msg = e instanceof Error ? e.message : String(e);
      throw new TransportError(`connect to ${server.host} failed: ${msg}`, server.id, { cause: e });
    }
  }

  async exec(server: Server, command: Command, opts: ExecOptions = {}): Promise<ExecResult> {
    // Queue behind the per-server channel cap; the connection is established inside the slot
    // so a burst of calls against a down server doesn't pile up connection attempts either.
    return this.limiter(server.id).run(() => this.execNow(server, command, opts));
  }

  private async execNow(server: Server, command: Command, opts: ExecOptions): Promise<ExecResult> {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const conn = await this.connect(server);

    return new Promise<ExecResult>((resolve, reject) => {
      conn.client.exec(command.text, (err, stream) => {
        if (err) {
          // A stale connection surfaces here; drop it so the next call reconnects.
          this.conns.delete(server.id);
          reject(new TransportError(`exec ${command.verb} failed: ${err.message}`, server.id, { cause: err }));
          return;
        }
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
          stream.close();
          reject(new TransportError(`${command.verb} timed out after ${timeoutMs} ms`, server.id));
        }, timeoutMs);
        const onAbort = () => { stream.close(); };
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        stream.on('close', () => opts.signal?.removeEventListener('abort', onAbort));
        stream.on('data', (d: Buffer) => { const s = d.toString('utf8'); stdout += s; opts.onData?.(s, 'stdout'); });
        stream.stderr.on('data', (d: Buffer) => { const s = d.toString('utf8'); stderr += s; opts.onData?.(s, 'stderr'); });
        stream.on('error', (e: Error) => {
          clearTimeout(timer);
          reject(new TransportError(`${command.verb} stream error: ${e.message}`, server.id, { cause: e }));
        });
        stream.on('close', (code: number | null) => {
          clearTimeout(timer);
          resolve({ stdout, stderr, code: typeof code === 'number' ? code : null });
        });
      });
    });
  }

  async close(): Promise<void> {
    for (const c of this.conns.values()) c.client.end();
    this.conns.clear();
  }
}
