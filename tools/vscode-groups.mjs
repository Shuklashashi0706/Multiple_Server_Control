#!/usr/bin/env node
// Keeps Claude session groups the same in VS Code on this computer and in the dashboard.
//
//   node vscode-groups.mjs --print    show what would be sent, change nothing
//   node vscode-groups.mjs --watch    keep both sides in step
//
// VS Code -> dashboard: on every change, and once an hour. Only groups of folders on servers are sent
// (group names and session ids); folders on this computer and every other setting stay here.
//
// Dashboard -> VS Code: changes made on the phone wait until VS Code is completely closed, because it
// keeps its storage in memory and would overwrite them. The storage file is backed up first, and only
// the sessionGroups entries of the folders concerned are changed.
//
// This uses the extension's private storage, so an extension update can break it.

import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyEdit, validEdit } from './group-edits.mjs';

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const HOST = arg('--host') ?? 'root@srvr-a-65-109-28-34';
const REMOTE = '/root/server-control/data';
const CODE = join(process.env.APPDATA ?? join(homedir(), '.config'), 'Code');
const DB = arg('--db') ?? join(CODE, 'User', 'globalStorage', 'state.vscdb');
const HOME = arg('--home') ?? join(process.env.LOCALAPPDATA ?? homedir(), 'server-control');
const APPLIED = join(HOME, 'applied.json');
const KEY = 'Anthropic.claude-code';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CHECK_MS = 10_000;
const RESEND_MS = 60 * 60 * 1000;
const FETCH_CLOSED_MS = 60_000;
const FETCH_OPEN_MS = 5 * 60_000;
const BACKUPS = 5;

const isGroup = (g) => g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.sessionIds);

function readState(db) {
  const row = db.prepare('select value from ItemTable where key = ?').get(KEY);
  if (!row) throw new Error('no Claude Code data in VS Code');
  const state = JSON.parse(Buffer.from(row.value).toString('utf8'));
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('unexpected Claude Code data in VS Code');
  return state;
}

function readFolders() {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const folders = {};
    for (const [key, groups] of Object.entries(readState(db))) {
      const dir = key.startsWith('sessionGroups:/') ? key.slice('sessionGroups:'.length) : null;
      if (!dir || !Array.isArray(groups)) continue;
      folders[dir] = groups.filter(isGroup)
        .map((g) => ({ id: g.id.slice(0, 200), name: g.name.slice(0, 200), sessionIds: g.sessionIds.filter((s) => UUID.test(s)) }));
    }
    return folders;
  } finally {
    db.close();
  }
}

/** Quick check, made often: is the process named in VS Code's lock file alive? */
function lockHeld() {
  try {
    process.kill(Number(readFileSync(join(CODE, 'code.lock'), 'utf8')), 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** Careful check, made before and after writing. Anything unclear counts as running. */
function vscodeRunning() {
  if (lockHeld()) return true;
  if (process.platform !== 'win32') return true;
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tasklist.exe');
  const r = spawnSync(exe, ['/FI', 'IMAGENAME eq Code.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  return r.status !== 0 || /"Code\.exe"/i.test(r.stdout);
}

function backUp() {
  const dir = join(HOME, 'backups');
  mkdirSync(dir, { recursive: true });
  copyFileSync(DB, join(dir, `state-${new Date().toISOString().replace(/[:.]/g, '-')}.vscdb`));
  // Only files this function made: the name pattern is ours.
  const mine = readdirSync(dir).filter((f) => /^state-[\dTZ-]+\.vscdb$/.test(f)).sort();
  for (const f of mine.slice(0, -BACKUPS)) unlinkSync(join(dir, f));
}

/** Write the changes into VS Code's storage. Returns how many of them changed something. */
function applyToStorage(edits) {
  backUp();
  const db = new DatabaseSync(DB);
  try {
    db.exec('pragma busy_timeout = 2000; begin immediate');
    const state = readState(db);
    const touched = new Set();
    let changed = 0;
    for (const e of edits) {
      const key = `sessionGroups:${e.dir}`;
      const groups = state[key] ?? [];
      // Never rewrite a list whose shape we do not recognise.
      if (!Array.isArray(groups) || !groups.every(isGroup)) throw new Error(`groups of ${e.dir} are stored in a new way; not touching them`);
      const next = applyEdit(groups, e);
      if (next !== groups) { state[key] = next; touched.add(key); changed++; }
    }
    if (touched.size > 0) {
      const text = JSON.stringify(state);
      db.prepare('update ItemTable set value = ? where key = ?').run(text, KEY);
      if (JSON.stringify(readState(db)) !== text) throw new Error('the written groups did not read back the same');
    }
    db.exec('commit');
    return changed;
  } catch (e) {
    try { db.exec('rollback'); } catch { /* nothing was started */ }
    throw e;
  } finally {
    db.close();
  }
}

/** Send `body` if given, and return the changes waiting on the dashboard. */
function exchange(body) {
  const ssh = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe') : 'ssh';
  const file = `${REMOTE}/session-groups.json`;
  // Written to a temporary file first, so the dashboard never reads half a file.
  const put = body ? `umask 077 && cat > ${file}.tmp && tail -c 2 ${file}.tmp | grep -q '}' && mv ${file}.tmp ${file} && ` : '';
  const get = `if [ -e ${REMOTE}/group-edits.json ]; then cat ${REMOTE}/group-edits.json; else echo '{"edits":[]}'; fi`;
  const r = spawnSync(ssh, ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=5', HOST, put + get], {
    input: body ?? '', encoding: 'utf8', timeout: 40_000, windowsHide: true,
  });
  if (r.status !== 0) throw new Error((r.stderr || r.error?.message || `ssh exited ${r.status}`).trim().split('\n').pop());
  const edits = JSON.parse(r.stdout).edits;
  return Array.isArray(edits) ? edits.filter(validEdit) : [];
}

const log = (text) => {
  console.log(text);
  const file = join(HOME, 'groups.log');
  mkdirSync(HOME, { recursive: true });
  if (existsSync(file) && statSync(file).size > 200_000) writeFileSync(file, '');
  appendFileSync(file, `${new Date().toISOString()} ${text}\n`);
};

function loadApplied() {
  try { return new Set(JSON.parse(readFileSync(APPLIED, 'utf8'))); } catch { return new Set(); }
}
function saveApplied(ids) {
  mkdirSync(HOME, { recursive: true });
  writeFileSync(`${APPLIED}.tmp`, JSON.stringify([...ids].slice(-2000)));
  renameSync(`${APPLIED}.tmp`, APPLIED);
}

if (process.argv.includes('--print')) {
  console.log(JSON.stringify(readFolders(), null, 1));
} else if (arg('--apply-file') && arg('--db')) {
  // For tests: apply a file of changes to a COPY of the storage. Refused without --db.
  console.log(applyToStorage(JSON.parse(readFileSync(arg('--apply-file'), 'utf8')).filter(validEdit)));
} else if (process.argv.includes('--watch')) {
  const applied = loadApplied();
  let waiting = [];
  let seen = '';
  let sent = '';
  let sentAt = 0;
  let fetchedAt = 0;
  let wasOpen = true;
  let lastError = '';
  const stamp = () => [DB, `${DB}-wal`].map((f) => (existsSync(f) ? `${statSync(f).mtimeMs}:${statSync(f).size}` : '-')).join('|');

  const sync = (force) => {
    const now = stamp();
    const due = force || Date.now() - sentAt > RESEND_MS;
    if (now === seen && !due) return;
    const folders = readFolders();
    // Which waiting changes are now in VS Code, so the dashboard can stop showing them as waiting.
    const done = waiting.filter((e) => applied.has(e.id)).map((e) => e.id);
    const text = JSON.stringify([folders, done]);
    if (text !== sent || due) {
      waiting = exchange(`${JSON.stringify({ version: 1, sentAt: new Date().toISOString(), applied: done, folders }, null, 1)}\n`);
      sent = text;
      sentAt = fetchedAt = Date.now();
      log(`sent ${Object.values(folders).flat().length} groups`);
    }
    seen = now;
  };

  const applyWaiting = () => {
    const todo = waiting.filter((e) => !applied.has(e.id));
    if (todo.length === 0 || vscodeRunning()) return false;
    const changed = applyToStorage(todo);
    // Started in the meantime: it may have read the old groups, so do this again next time.
    if (vscodeRunning()) { log('VS Code started while groups were being written; will repeat'); return false; }
    for (const e of todo) applied.add(e.id);
    saveApplied(applied);
    log(`applied ${todo.length} changes from the phone (${changed} changed something)`);
    return true;
  };

  for (;;) {
    try {
      const open = lockHeld();
      // Just closed: use what is already known first, in case it is opened again quickly.
      if (!open && applyWaiting()) sync(true);
      if (Date.now() - fetchedAt > (open ? FETCH_OPEN_MS : FETCH_CLOSED_MS) || (wasOpen && !open)) {
        waiting = exchange(null);
        fetchedAt = Date.now();
        if (!open && applyWaiting()) sync(true);
      }
      wasOpen = open;
      sync(false);
      lastError = '';
    } catch (e) {
      // Retried on the next check; logged once so a laptop that is offline does not fill the log.
      if (e.message !== lastError) log(`not synced: ${e.message}`);
      lastError = e.message;
    }
    await new Promise((r) => setTimeout(r, CHECK_MS));
  }
} else {
  console.log('usage: vscode-groups.mjs --print | --watch');
  process.exitCode = 2;
}
