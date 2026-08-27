import { FakeTransport } from './fake';
import { SshPool } from './pool';
import type { Transport } from './transport';

export type { Transport, ExecResult } from './transport';
export { TransportError } from './transport';

// One transport per process. Stored on globalThis so Next's dev-mode module reloads
// don't leak a fresh SSH connection pool on every edit.
const g = globalThis as unknown as { __serverControlTransport?: Transport };

export function getTransport(): Transport {
  if (g.__serverControlTransport) return g.__serverControlTransport;
  let t: Transport;
  if (process.env.SSH_FAKE === '1') {
    if (process.env.NODE_ENV === 'production') throw new Error('SSH_FAKE=1 is not allowed in production');
    t = new FakeTransport();
  } else {
    const keyPath = process.env.SSH_KEY_PATH;
    if (!keyPath) throw new Error('SSH_KEY_PATH is not set (or set SSH_FAKE=1 for development)');
    t = new SshPool(keyPath);
  }
  g.__serverControlTransport = t;
  return t;
}
