// Which servers are signed in to Claude, for the home page, and which account each one uses.

import { adapterFor } from './adapter';
import { dataPath, readJson, writeJsonAtomic } from './data';
import { serverLabel, servers } from './inventory';
import { loginExpiryWarning } from './parse/claude';
import { LOGIN_EMAIL_RE } from './protocol';

export interface LoginState {
  server: string;
  label: string;
  /** unknown: the server could not be asked. Never shown as signed out. */
  state: 'in' | 'out' | 'unknown';
  warning: string | null;
}

const FILE = 'claude-accounts.json';
const FRESH_MS = 120_000;
const g = globalThis as unknown as { __logins?: { at: number; data: Promise<LoginState[]> } | null };

export function forgetLogins(): void {
  g.__logins = null;
}

async function check(): Promise<LoginState[]> {
  const known = await readJson<Record<string, string>>(dataPath(FILE), {});
  const next = { ...known };
  const out = await Promise.all(servers().map(async (s): Promise<LoginState> => {
    const row = { server: s.id, label: serverLabel(s) };
    try {
      const a = await adapterFor(s).claudeAuth();
      if (!a.installed) return { ...row, state: 'unknown', warning: null };
      if (a.loggedIn && a.email && LOGIN_EMAIL_RE.test(a.email)) next[s.id] = a.email;
      return { ...row, state: a.loggedIn ? 'in' : 'out', warning: loginExpiryWarning(a) };
    } catch {
      return { ...row, state: 'unknown', warning: null };
    }
  }));
  if (JSON.stringify(next) !== JSON.stringify(known)) await writeJsonAtomic(dataPath(FILE), next);
  return out;
}

export function claudeLogins(): Promise<LoginState[]> {
  if (g.__logins && Date.now() - g.__logins.at < FRESH_MS) return g.__logins.data;
  const data = check();
  g.__logins = { at: Date.now(), data };
  data.catch(forgetLogins);
  return data;
}

/** The account this server last used; else the one every other server uses, if they all agree. */
export async function usualAccount(serverId: string): Promise<string | undefined> {
  const known = await readJson<Record<string, string>>(dataPath(FILE), {});
  if (known[serverId]) return known[serverId];
  const all = new Set(Object.values(known));
  return all.size === 1 ? [...all][0] : undefined;
}
