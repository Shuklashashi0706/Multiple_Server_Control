#!/usr/bin/env node
// Copies Claude session groups from VS Code on this computer to the dashboard, one way.
//
//   node vscode-groups.mjs --print    show what would be sent, send nothing
//   node vscode-groups.mjs --once     send once
//   node vscode-groups.mjs --watch    send now, on every change, and once an hour
//
// VS Code is only ever READ: its storage is opened read-only. Only groups of folders on servers are
// sent (group names and session ids); folders on this computer and every other setting stay here.
// This reads the extension's private storage, so an extension update can break it. The dashboard then
// keeps showing the last copy.

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const HOST = arg('--host') ?? 'root@srvr-a-65-109-28-34';
const TARGET = '/root/server-control/data/session-groups.json';
const DB = arg('--db') ?? join(process.env.APPDATA ?? join(homedir(), '.config'), 'Code', 'User', 'globalStorage', 'state.vscdb');
const LOG_DIR = join(process.env.LOCALAPPDATA ?? homedir(), 'server-control');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CHECK_MS = 10_000;
const RESEND_MS = 60 * 60 * 1000;

function readFolders() {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const row = db.prepare("select value from ItemTable where key = 'Anthropic.claude-code'").get();
    if (!row) throw new Error('no Claude Code data in VS Code');
    const state = JSON.parse(Buffer.from(row.value).toString('utf8'));
    const folders = {};
    for (const [key, groups] of Object.entries(state)) {
      const dir = key.startsWith('sessionGroups:/') ? key.slice('sessionGroups:'.length) : null;
      if (!dir || !Array.isArray(groups)) continue;
      folders[dir] = groups
        .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.sessionIds))
        .map((g) => ({ id: g.id.slice(0, 64), name: g.name.slice(0, 200), sessionIds: g.sessionIds.filter((s) => UUID.test(s)) }));
    }
    return folders;
  } finally {
    db.close();
  }
}

function send(folders) {
  const ssh = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe') : 'ssh';
  const body = `${JSON.stringify({ version: 1, sentAt: new Date().toISOString(), folders }, null, 1)}\n`;
  // Written to a temporary file first, so the dashboard never reads half a file.
  const remote = `umask 077 && cat > ${TARGET}.tmp && tail -c 2 ${TARGET}.tmp | grep -q '}' && mv ${TARGET}.tmp ${TARGET}`;
  const r = spawnSync(ssh, ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=5', HOST, remote], {
    input: body, encoding: 'utf8', timeout: 40_000, windowsHide: true,
  });
  if (r.status !== 0) throw new Error((r.stderr || r.error?.message || `ssh exited ${r.status}`).trim().split('\n').pop());
}

const log = (text) => {
  console.log(text);
  if (!process.argv.includes('--watch')) return;
  const file = join(LOG_DIR, 'groups.log');
  mkdirSync(LOG_DIR, { recursive: true });
  if (existsSync(file) && statSync(file).size > 200_000) writeFileSync(file, '');
  appendFileSync(file, `${new Date().toISOString()} ${text}\n`);
};

if (process.argv.includes('--print')) {
  console.log(JSON.stringify(readFolders(), null, 1));
} else if (process.argv.includes('--once')) {
  const folders = readFolders();
  send(folders);
  log(`sent ${Object.values(folders).flat().length} groups`);
} else if (process.argv.includes('--watch')) {
  let seen = '';
  let sent = '';
  let sentAt = 0;
  let lastError = '';
  const stamp = () => [DB, `${DB}-wal`].map((f) => (existsSync(f) ? `${statSync(f).mtimeMs}:${statSync(f).size}` : '-')).join('|');
  for (;;) {
    try {
      const now = stamp();
      const due = Date.now() - sentAt > RESEND_MS;
      if (now !== seen || due) {
        const folders = readFolders();
        const text = JSON.stringify(folders);
        if (text !== sent || due) {
          send(folders);
          sent = text;
          sentAt = Date.now();
          log(`sent ${Object.values(folders).flat().length} groups`);
        }
        seen = now;
      }
      lastError = '';
    } catch (e) {
      // Retried on the next check; logged once so a laptop that is offline does not fill the log.
      if (e.message !== lastError) log(`not sent: ${e.message}`);
      lastError = e.message;
    }
    await new Promise((r) => setTimeout(r, CHECK_MS));
  }
} else {
  console.log('usage: vscode-groups.mjs --print | --once | --watch');
  process.exitCode = 2;
}
