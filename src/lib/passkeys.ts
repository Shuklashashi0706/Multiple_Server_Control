// Passkeys (WebAuthn) for the Face ID step-up. One user, possibly several credentials
// (phone, laptop). Public keys live in DATA_DIR/passkeys.json; challenges live in memory.

import { createHash } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { dataPath, readJson, writeJsonAtomic } from './data';
import type { StepUpAction } from './stepup';

export interface StoredCredential {
  id: string; // base64url credential id
  publicKey: string; // base64url COSE key
  counter: number;
  transports?: AuthenticatorTransportFuture[];
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  label: string;
}

type Store = Record<string, StoredCredential[]>; // email -> credentials

const FILE = 'passkeys.json';
const CHALLENGE_TTL_MS = 120_000;

interface PendingChallenge {
  challenge: string;
  action?: StepUpAction;
  exp: number;
}
const pending = new Map<string, PendingChallenge>(); // key: `${kind}:${email}`

function rp(): { rpID: string; origin: string; rpName: string } {
  const rpID = process.env.WEBAUTHN_RP_ID;
  const origin = process.env.WEBAUTHN_ORIGIN;
  if (!rpID || !origin) throw new Error('WEBAUTHN_RP_ID / WEBAUTHN_ORIGIN are not set');
  return { rpID, origin, rpName: process.env.WEBAUTHN_RP_NAME || 'Server Control' };
}

function userId(email: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(createHash('sha256').update(email.toLowerCase()).digest());
}

async function load(): Promise<Store> {
  return readJson<Store>(dataPath(FILE), {});
}

export async function listCredentials(email: string): Promise<StoredCredential[]> {
  return (await load())[email.toLowerCase()] ?? [];
}

export async function hasPasskey(email: string): Promise<boolean> {
  return (await listCredentials(email)).length > 0;
}

function remember(kind: 'reg' | 'auth', email: string, challenge: string, action?: StepUpAction): void {
  for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k);
  pending.set(`${kind}:${email.toLowerCase()}`, { challenge, action, exp: Date.now() + CHALLENGE_TTL_MS });
}

function take(kind: 'reg' | 'auth', email: string): PendingChallenge | null {
  const key = `${kind}:${email.toLowerCase()}`;
  const v = pending.get(key);
  pending.delete(key);
  if (!v || v.exp < Date.now()) return null;
  return v;
}

export async function registrationOptions(email: string): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const { rpID, rpName } = rp();
  const existing = await listCredentials(email);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: userId(email),
    userName: email,
    userDisplayName: email,
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  remember('reg', email, options.challenge);
  return options;
}

export async function finishRegistration(email: string, response: RegistrationResponseJSON, label: string): Promise<StoredCredential> {
  const { rpID, origin } = rp();
  const p = take('reg', email);
  if (!p) throw new Error('no registration in progress (or it expired) — start again');
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: p.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
  if (!result.verified || !result.registrationInfo) throw new Error('passkey registration could not be verified');
  const info = result.registrationInfo;
  const cred: StoredCredential = {
    id: info.credential.id,
    publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
    counter: info.credential.counter,
    transports: info.credential.transports,
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
    createdAt: new Date().toISOString(),
    label: label.slice(0, 60) || 'passkey',
  };
  const store = await load();
  const key = email.toLowerCase();
  store[key] = [...(store[key] ?? []).filter((c) => c.id !== cred.id), cred];
  await writeJsonAtomic(dataPath(FILE), store);
  return cred;
}

export async function authenticationOptions(email: string, action: StepUpAction): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const creds = await listCredentials(email);
  if (creds.length === 0) throw new NoPasskeyError();
  const { rpID } = rp();
  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials: creds.map((c) => ({ id: c.id, transports: c.transports })),
    userVerification: 'required',
  });
  remember('auth', email, options.challenge, action);
  return options;
}

/** Verifies the assertion and returns the action the challenge was issued for. */
export async function finishAuthentication(email: string, response: AuthenticationResponseJSON): Promise<StepUpAction> {
  const { rpID, origin } = rp();
  const p = take('auth', email);
  if (!p || !p.action) throw new Error('no authentication in progress (or it expired) — try again');
  const creds = await listCredentials(email);
  const cred = creds.find((c) => c.id === response.id);
  if (!cred) throw new Error('unknown passkey');
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: p.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: {
      id: cred.id,
      publicKey: Uint8Array.from(Buffer.from(cred.publicKey, 'base64url')),
      counter: cred.counter,
      transports: cred.transports,
    },
  });
  if (!result.verified) throw new Error('passkey assertion failed');
  cred.counter = result.authenticationInfo.newCounter;
  const store = await load();
  store[email.toLowerCase()] = creds;
  await writeJsonAtomic(dataPath(FILE), store);
  return p.action;
}

export class NoPasskeyError extends Error {
  constructor() {
    super('no passkey registered');
    this.name = 'NoPasskeyError';
  }
}
