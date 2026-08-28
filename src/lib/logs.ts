// pm2 log access: a redacted snapshot, and a redacted live tail that stops when the caller goes away.
// Keyed by pm2 process name (the wrapper checks it against the live `pm2 jlist`), so logs work for
// every process on a server, not only the ones belonging to a registered project.

import type { Server } from './inventory';
import { cmd } from './protocol';
import { getTransport } from './ssh';
import { redactLine, redactLines } from './redact';

export const TAIL_MAX_MS = 10 * 60 * 1000; // hard cap per tail, mirrored by `timeout 600` in the wrapper

export interface LogSnapshot {
  lines: string[];
  redacted: number;
  truncated: boolean;
}

const MAX_SNAPSHOT_LINES = 400;

/** Drop pm2's own chatter ("[TAILING] …", "/root/.pm2/logs/… last 100 lines:") and blank lines. */
function isNoise(line: string): boolean {
  return /^\[TAILING\]/.test(line) || /^\/.*\.log last \d+ lines:$/.test(line) || line.trim() === '';
}

export async function logSnapshot(server: Server, process: string): Promise<LogSnapshot> {
  const r = await getTransport().exec(server, cmd.pm2Logs(server, process), { timeoutMs: 20_000 });
  if (r.code !== 0) throw new Error(`pm2-logs exited ${r.code}: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
  // pm2 prints the error log to stderr; some runtimes end lines with a bare \r.
  const raw = (r.stdout + r.stderr).replace(/\r\n?/g, '\n').split('\n').filter((l) => !isNoise(l));
  const truncated = raw.length > MAX_SNAPSHOT_LINES;
  const { lines, hits: redacted } = redactLines(truncated ? raw.slice(-MAX_SNAPSHOT_LINES) : raw);
  return { lines, redacted, truncated };
}

/**
 * Stream redacted lines until `signal` aborts, the wrapper's own timeout ends it, or TAIL_MAX_MS.
 * Resolves when the remote command ends; the caller decides what to do with that.
 */
export async function logTail(
  server: Server,
  process: string,
  onLine: (line: string, redactedHits: number) => void,
  signal: AbortSignal,
): Promise<void> {
  let partial = '';
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal.addEventListener('abort', stop, { once: true });
  const cap = setTimeout(stop, TAIL_MAX_MS);
  try {
    await getTransport().exec(server, cmd.pm2Tail(server, process), {
      timeoutMs: TAIL_MAX_MS + 5_000,
      signal: ctrl.signal,
      onData: (chunk) => {
        partial += chunk.replace(/\r\n?/g, '\n');
        const parts = partial.split('\n');
        partial = parts.pop() ?? '';
        for (const p of parts) {
          if (isNoise(p)) continue;
          const r = redactLine(p);
          onLine(r.text, r.hits);
        }
      },
    });
    if (partial && !isNoise(partial)) {
      const r = redactLine(partial);
      onLine(r.text, r.hits);
    }
  } finally {
    clearTimeout(cap);
    signal.removeEventListener('abort', stop);
  }
}
