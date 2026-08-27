'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { registerPasskey, stepUp } from './client-api';
import { relativeTime } from './format';
import { Toast } from './Sheets';

interface Cred { id: string; label: string; createdAt: string; deviceType: string; backedUp: boolean }

function guessLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Android/.test(ua)) return 'Android';
  return 'This device';
}

export function PasskeySetup({ creds }: { creds: Cred[] }) {
  const router = useRouter();
  const [label, setLabel] = useState(guessLabel);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const add = async () => {
    setBusy(true);
    try {
      const token = creds.length > 0 ? await stepUp({ verb: 'passkey-register' }) : undefined;
      const c = await registerPasskey(label.trim() || 'passkey', token);
      setToast({ kind: 'ok', text: `Passkey "${c.label}" added.` });
      router.refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setToast({ kind: 'err', text: /abort|cancel|NotAllowed/i.test(msg) ? 'Cancelled.' : msg });
    } finally {
      setBusy(false);
      setTimeout(() => setToast(null), 4000);
    }
  };

  return (
    <div className="stack">
      {creds.length === 0 ? (
        <div className="callout">
          <strong>No passkey yet.</strong> Restarting production processes, deploying, and opening Claude links require Face ID.
          Add this device to enable them.
        </div>
      ) : (
        <ul className="cred-list">
          {creds.map((c) => (
            <li key={c.id} className="cred">
              <div>
                <div className="cred-label">{c.label}</div>
                <div className="muted small">
                  added {relativeTime(c.createdAt)} · {c.deviceType === 'multiDevice' ? 'synced passkey' : 'device-bound'}{c.backedUp ? ' · backed up' : ''}
                </div>
              </div>
              <span className="mono muted small">{c.id.slice(0, 8)}</span>
            </li>
          ))}
        </ul>
      )}

      <label className="field">
        <span className="small muted">Name for this device</span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} autoCapitalize="words" />
      </label>
      <button type="button" className="btn btn-primary btn-block" onClick={add} disabled={busy}>
        {busy ? 'Waiting for Face ID…' : creds.length === 0 ? 'Add this device' : 'Add another device (needs Face ID)'}
      </button>
      <p className="muted small">
        A passkey is stored in this device's keychain (iCloud Keychain on iPhone). The server keeps only its public key in <code>data/passkeys.json</code>.
      </p>
      <Toast toast={toast} />
    </div>
  );
}
