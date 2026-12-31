// Files shared between servers.
//
// Servers cannot reach each other: the tailnet only lets the dashboard host reach them. So every copy
// goes server -> here -> server over the SSH connections the dashboard already has. An item is a folder
// SHARE_DIR/<id>/ holding `data` (a file as it is, or a folder as tar.gz) and `meta.json`.

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { ActionError } from './actions';
import { audit } from './audit';
import { dataPath, writeJsonAtomic } from './data';
import { getProject, getServer, serverLabel, type Server } from './inventory';
import { cmd, type Command, type GiveMeta } from './protocol';
import { getTransport } from './ssh';

const GB = 1024 ** 3;
const DAY = 86_400_000;
export const ITEM_LIMIT = 5 * GB;
export const TOTAL_LIMIT = 50 * GB;
export const KEEP_DAYS = 7;
/** Stop accepting files when the dashboard's own disk gets this low. */
const FREE_RESERVE = 20 * GB;
const EXISTS_CODE = 17;
const ID_RE = /^[0-9a-f]{16}$/;

export interface SharedItem {
  id: string;
  name: string;
  kind: 'file' | 'folder';
  bytes: number;
  rawBytes: number;
  files: number;
  sha256: string;
  exec: boolean;
  /** Server id, or null for an upload from the phone. */
  from: string | null;
  fromPath: string;
  createdAt: string;
  expiresAt: string;
  /** Delete after the first complete pickup. */
  once: boolean;
  pickups: Array<{ server: string; path: string; at: string }>;
  /** Names left out of a folder: secrets, links, .git, node_modules… */
  skipped: string[];
  skippedCount: number;
  entries: string[];
}

export interface Place { server: string; project: string; path: string }
export type IfExists = 'ask' | 'both' | 'replace';

export interface Job {
  id: string;
  title: string;
  state: 'running' | 'done' | 'failed' | 'exists';
  detail: string;
  bytes: number;
  total: number | null;
  /** Set once the item is in the shared files, so a name clash can be settled without reading it again. */
  item?: string;
  to?: Place;
  /** The shared copy exists only for this copy, so giving up should delete it. */
  temporary: boolean;
  startedAt: string;
  endedAt?: string;
}

// On globalThis because Next bundles the API routes and the background watcher separately.
const g = globalThis as unknown as { __files?: { jobs: Map<string, Job>; busy: Map<string, number>; incoming: Map<string, number>; lock: Promise<unknown> } };
const state = (g.__files ??= { jobs: new Map(), busy: new Map(), incoming: new Map(), lock: Promise.resolve() });

export function shareDir(): string {
  return process.env.SHARE_DIR || dataPath('shared');
}

/** One change to the list at a time, so two copies never get the same name or undo each other. */
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = state.lock.then(fn, fn);
  state.lock = run.catch(() => {});
  return run;
}

function itemDir(id: string): string {
  if (!ID_RE.test(id)) throw new ActionError('That item is not in the shared files.', 404);
  return join(shareDir(), id);
}

export async function listItems(): Promise<SharedItem[]> {
  let names: string[];
  try { names = await readdir(shareDir()); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const items = await Promise.all(names.filter((n) => ID_RE.test(n)).map(async (n) => {
    try { return JSON.parse(await readFile(join(shareDir(), n, 'meta.json'), 'utf8')) as SharedItem; } catch { return null; }
  }));
  return items.filter((i): i is SharedItem => i !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getItem(id: string): Promise<SharedItem> {
  try { return JSON.parse(await readFile(join(itemDir(id), 'meta.json'), 'utf8')) as SharedItem; } catch {
    throw new ActionError('That item is no longer in the shared files.', 404);
  }
}

export function openItem(id: string): Readable {
  return createReadStream(join(itemDir(id), 'data'));
}

/** Keep an item from being deleted while its bytes are being read. */
export function hold(id: string): () => void {
  state.busy.set(id, (state.busy.get(id) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const n = (state.busy.get(id) ?? 1) - 1;
    if (n > 0) state.busy.set(id, n); else state.busy.delete(id);
  };
}

const reportSchema = z.object({
  name: z.string(),
  kind: z.enum(['file', 'folder']),
  bytes: z.number().int().nonnegative(),
  rawBytes: z.number().int().nonnegative().max(ITEM_LIMIT),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  files: z.number().int().nonnegative().default(1),
  exec: z.boolean().default(false),
  skipped: z.array(z.string()).max(20).default([]),
  skippedCount: z.number().int().nonnegative().default(0),
  entries: z.array(z.string()).max(500).default([]),
});
export type Report = z.input<typeof reportSchema>;

/** The last line `file-send` prints on stderr, after the last byte. */
export function parseReport(stderr: string): Report {
  const line = stderr.split('\n').reverse().find((l) => l.startsWith('SHARE '));
  if (!line) throw new Error('the connection ended before the server said what it had sent');
  return JSON.parse(line.slice(6)) as Report;
}

export function isSecretName(name: string): boolean {
  const n = name.toLowerCase();
  if (n === '.env' || n.startsWith('.env.')) return !['.env.example', '.env.sample', '.env.template'].includes(n);
  return /\.(pem|key|p12|pfx)$/.test(n) || ['.credentials.json', '.netrc', '.git-credentials', '.npmrc', '.pgpass'].includes(n)
    || (/^id_(rsa|ed25519|ecdsa)/.test(n) && !n.endsWith('.pub'));
}

export function isGoodName(name: string): boolean {
  return name.length > 0 && !['.', '..', '.git'].includes(name) && !/[/\p{C}]/u.test(name) && Buffer.byteLength(name) <= 200;
}

/** "report.md" -> "report-2.md" when that name is taken. */
export function uniqueName(name: string, kind: 'file' | 'folder', taken: string[]): string {
  if (!taken.includes(name)) return name;
  const dot = kind === 'file' ? name.lastIndexOf('.') : -1;
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 2; ; i++) if (!taken.includes(`${stem}-${i}${ext}`)) return `${stem}-${i}${ext}`;
}

/**
 * Take one item in. `fill` writes the bytes and returns what the sender says it sent; the item appears
 * in the list only if that matches what arrived.
 */
async function takeIn(o: { from: string | null; fromPath: string; once: boolean; fill: (out: Writable) => Promise<Report | null>; name?: string; onBytes?: (n: number) => void }): Promise<SharedItem> {
  const id = randomBytes(8).toString('hex');
  await mkdir(shareDir(), { recursive: true, mode: 0o700 });
  const used = (await listItems()).reduce((n, i) => n + i.bytes, 0);
  const disk = await statfs(shareDir());
  const room = Math.min(TOTAL_LIMIT - used, disk.bavail * disk.bsize - FREE_RESERVE);
  if (room <= 0) throw new ActionError('The shared files are full. Delete something first.', 507);

  const tmp = join(shareDir(), `.in-${id}`);
  await mkdir(tmp, { mode: 0o700 });
  const sha = createHash('sha256');
  let bytes = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      state.incoming.set(id, bytes);
      const all = [...state.incoming.values()].reduce((a, b) => a + b, 0);
      if (all > room) return cb(new Error('the shared files are full; delete something first'));
      if (bytes > ITEM_LIMIT * 1.05) return cb(new Error('that is larger than 5 GB'));
      sha.update(chunk);
      o.onBytes?.(bytes);
      cb(null, chunk);
    },
  });
  try {
    const saved = pipeline(count, createWriteStream(join(tmp, 'data'), { mode: 0o600 }));
    saved.catch(() => {});
    const said = await o.fill(count);
    if (!count.writableEnded) count.end();
    await saved;
    const sha256 = sha.digest('hex');
    if (said && (said.sha256 !== sha256 || said.bytes !== bytes)) throw new Error('the copy did not match the original; try again');
    const r = reportSchema.parse(said ?? { name: o.name, kind: 'file', bytes, rawBytes: bytes, sha256 });
    if (!isGoodName(r.name)) throw new Error('that name cannot be shared');
    if (isSecretName(r.name)) throw new Error('that looks like a password or key file, so it is not shared');
    return await locked(async () => {
      const now = Date.now();
      const item: SharedItem = {
        ...r, exec: r.exec ?? false, id, from: o.from, fromPath: o.fromPath, once: o.once, pickups: [],
        name: uniqueName(r.name, r.kind, (await listItems()).map((i) => i.name)),
        createdAt: new Date(now).toISOString(), expiresAt: new Date(now + KEEP_DAYS * DAY).toISOString(),
      };
      await writeFile(join(tmp, 'meta.json'), JSON.stringify(item), { mode: 0o600 });
      await rename(tmp, itemDir(id));
      return item;
    });
  } finally {
    count.destroy();
    state.incoming.delete(id);
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Read one item from a server with a verb that sends it (`file-send` or `share-take`). */
export async function takeFrom(server: Server, command: Command, fromPath: string, once: boolean, email: string, onBytes?: (n: number) => void): Promise<SharedItem> {
  const log = { email, verb: 'file-share', server: server.id };
  const t0 = Date.now();
  try {
    const item = await takeIn({
      from: server.id, fromPath, once, onBytes,
      fill: async (out) => {
        const r = await getTransport().stream(server, command, { output: out });
        if (r.code !== 0) throw new Error(lastLine(r.stderr) || (r.code === null ? 'the connection dropped during the copy' : 'the server could not send it'));
        return parseReport(r.stderr);
      },
    });
    await audit({ ...log, ok: true, ms: Date.now() - t0, detail: `${item.name} from ${fromPath}`.slice(0, 200) });
    return item;
  } catch (e) {
    const message = (e as Error).message;
    await audit({ ...log, ok: false, detail: `${fromPath}: ${message}`.slice(0, 200) });
    throw new ActionError(message, 502);
  }
}

export async function takeUpload(name: string, body: Readable, email: string): Promise<SharedItem> {
  if (!isGoodName(name)) throw new ActionError('That file name cannot be used.', 400);
  if (isSecretName(name)) throw new ActionError('That looks like a password or key file, so it is not shared.', 400);
  const item = await takeIn({ from: null, fromPath: 'uploaded', once: false, name, fill: async (out) => { await pipeline(body, out); return null; } });
  await audit({ email, verb: 'file-upload', ok: true, detail: item.name });
  return item;
}

export class NameTaken extends Error {}

/** Send one item to a server with a verb that receives it (`file-receive` or `share-give`). */
export async function giveTo(server: Server, item: SharedItem, make: (meta: GiveMeta) => Command, ifExists: IfExists, email: string, onBytes?: (n: number) => void): Promise<string> {
  const release = hold(item.id);
  const log = { email, verb: 'file-copy', server: server.id };
  const t0 = Date.now();
  const input = openItem(item.id);
  input.on('error', () => {}); // reported by the copy itself
  try {
    let sent = 0;
    input.on('data', (c) => { sent += c.length; onBytes?.(sent); });
    input.pause();
    const { name, kind, bytes, rawBytes, sha256, exec } = item;
    const r = await getTransport().stream(server, make({ name, kind, bytes, rawBytes, sha256, exec, ifExists }), { input });
    if (r.code === EXISTS_CODE) throw new NameTaken(`There is already something called ${name} there.`);
    if (r.code !== 0) throw new Error(lastLine(r.stderr) || (r.code === null ? 'the connection dropped during the copy' : 'the server did not confirm the copy'));
    const { path } = JSON.parse(r.stdout) as { path: string };
    await locked(async () => {
      const now = await getItem(item.id);
      now.pickups = [...now.pickups, { server: server.id, path, at: new Date().toISOString() }].slice(-50);
      await writeJsonAtomic(join(itemDir(item.id), 'meta.json'), now);
    });
    await audit({ ...log, ok: true, ms: Date.now() - t0, detail: `${item.name} to ${path}${ifExists === 'replace' ? ' (replaced)' : ''}`.slice(0, 200) });
    release();
    if (item.once) await deleteItems([item.id], email, 'after pickup');
    return path;
  } catch (e) {
    if (e instanceof NameTaken) throw e;
    const message = (e as Error).message;
    await audit({ ...log, ok: false, detail: `${item.name}: ${message}`.slice(0, 200) });
    throw new ActionError(message, 502);
  } finally {
    input.destroy();
    release();
  }
}

function lastLine(s: string): string {
  return s.trim().split('\n').pop()?.slice(0, 300) ?? '';
}

/** Delete shared copies. The originals, and copies already picked up, are never touched. */
export async function deleteItems(ids: string[], email: string, why = ''): Promise<number> {
  return locked(async () => {
    let n = 0;
    for (const id of ids) {
      if (state.busy.has(id)) throw new ActionError('One of those is being copied right now. Try again when it is done.', 409);
    }
    for (const id of ids) {
      const item = await getItem(id).catch(() => null);
      if (!item) continue; // already gone: that is what was wanted
      await rm(itemDir(id), { recursive: true, force: true });
      await audit({ email, verb: 'file-delete', server: item.from ?? undefined, ok: true, detail: `${item.name}${why && ` (${why})`}` });
      n++;
    }
    return n;
  });
}

export async function extendItem(id: string, email: string): Promise<SharedItem> {
  return locked(async () => {
    const item = await getItem(id);
    item.expiresAt = new Date(Math.max(Date.now(), Date.parse(item.expiresAt)) + KEEP_DAYS * DAY).toISOString();
    await writeJsonAtomic(join(itemDir(id), 'meta.json'), item);
    await audit({ email, verb: 'file-extend', ok: true, detail: item.name });
    return item;
  });
}

/** Remove what has passed its last day, and pieces left by a copy that a restart cut off. */
export async function sweep(now = Date.now()): Promise<void> {
  const old = (await listItems()).filter((i) => Date.parse(i.expiresAt) <= now && !state.busy.has(i.id));
  if (old.length) await deleteItems(old.map((i) => i.id), 'automatic', `${KEEP_DAYS} days passed`);
  for (const n of await readdir(shareDir()).catch(() => [] as string[])) {
    if (!/^\.in-[0-9a-f]{16}$/.test(n) || state.incoming.has(n.slice(4))) continue;
    const at = await stat(join(shareDir(), n)).catch(() => null);
    if (at && now - at.mtimeMs > 2 * 3_600_000) await rm(join(shareDir(), n), { recursive: true, force: true });
  }
}

// --- jobs: a copy goes on when the phone locks, and the page can look again later -----------------

function mustPlace(p: Place): Server {
  const server = getServer(p.server);
  if (!server || !getProject(server, p.project)) throw new ActionError('That project is not in the list.', 404);
  return server;
}

const where = (s: Server, p: Place) => `${serverLabel(s)} · ${p.project}${p.path ? `/${p.path}` : ''}`;

function startJob(title: string, temporary: boolean, run: (job: Job) => Promise<string>, extra: Partial<Job> = {}): Job {
  for (const [id, j] of state.jobs) if (j.endedAt && Date.now() - Date.parse(j.endedAt) > 3_600_000) state.jobs.delete(id);
  if ([...state.jobs.values()].filter((j) => j.state === 'running').length >= 6) throw new ActionError('Six copies are already running. Wait for one to finish.', 429);
  const job: Job = { id: randomBytes(8).toString('hex'), title, state: 'running', detail: 'Starting…', bytes: 0, total: null, temporary, startedAt: new Date().toISOString(), ...extra };
  state.jobs.set(job.id, job);
  void run(job).then(
    (detail) => { job.state = 'done'; job.detail = detail; },
    (e: unknown) => { job.state = e instanceof NameTaken ? 'exists' : 'failed'; job.detail = e instanceof Error ? e.message : String(e); },
  ).finally(() => { job.endedAt = new Date().toISOString(); });
  return job;
}

export function jobs(): Job[] {
  return [...state.jobs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function dismissJob(id: string): void {
  if (state.jobs.get(id)?.state !== 'running') state.jobs.delete(id);
}

async function deliver(job: Job, item: SharedItem, to: Place, ifExists: IfExists, email: string): Promise<string> {
  const server = mustPlace(to);
  Object.assign(job, { item: item.id, to, bytes: 0, total: item.bytes, detail: `Copying to ${where(server, to)}` });
  const path = await giveTo(server, item, (m) => cmd.fileReceive(server, to.project, to.path, m), ifExists, email, (n) => { job.bytes = n; });
  const left = item.skippedCount ? ` Left out: ${item.skipped.join(', ')}${item.skippedCount > item.skipped.length ? '…' : ''}` : '';
  return `Copied to ${serverLabel(server)}: ${path}.${left}`;
}

async function collect(job: Job, from: Place, once: boolean, email: string): Promise<SharedItem> {
  const server = mustPlace(from);
  job.detail = `Reading from ${where(server, from)}`;
  const command = cmd.fileSend(server, from.project, from.path);
  return takeFrom(server, command, `${getProject(server, from.project)!.dir}${from.path ? `/${from.path}` : ''}`, once, email, (n) => { job.bytes = n; });
}

const nameOf = (p: Place) => p.path.split('/').pop() || p.project;

/** Repo to repo. The copy held here is deleted as soon as the other server has it. */
export function startCopy(from: Place, to: Place, email: string): Job {
  mustPlace(from); mustPlace(to);
  return startJob(nameOf(from), true, async (job) => deliver(job, await collect(job, from, true, email), to, 'ask', email));
}

export function startShare(from: Place, once: boolean, email: string): Job {
  mustPlace(from);
  return startJob(nameOf(from), false, async (job) => {
    const item = await collect(job, from, once, email);
    return `In the shared files as ${item.name}.${item.skippedCount ? ` Left out: ${item.skipped.join(', ')}` : ''}`;
  });
}

export async function startDeliver(id: string, to: Place, ifExists: IfExists, email: string): Promise<Job> {
  mustPlace(to);
  const item = await getItem(id);
  // Settling a name clash takes over from the job that ran into it.
  const before = [...state.jobs.values()].find((j) => j.item === id && j.state === 'exists');
  if (before) state.jobs.delete(before.id);
  return startJob(item.name, before?.temporary ?? false, (job) => deliver(job, item, to, ifExists, email));
}

// --- looking into a project -----------------------------------------------------------------------

const entry = z.object({ name: z.string(), dir: z.boolean(), bytes: z.number().nullable(), at: z.number() });
const listingSchema = z.object({ entries: z.array(entry), more: z.number(), recent: z.array(entry) });
export type Listing = z.infer<typeof listingSchema>;

export async function browse(p: Place): Promise<Listing> {
  const server = mustPlace(p);
  const r = await getTransport().exec(server, cmd.fileList(server, p.project, p.path), { timeoutMs: 20_000 });
  if (r.code !== 0) throw new ActionError(lastLine(r.stderr) === 'denied' ? 'File sharing is not installed on this server yet.' : lastLine(r.stderr) || 'could not list files', 502);
  return listingSchema.parse(JSON.parse(r.stdout));
}
