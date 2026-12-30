#!/usr/bin/env node
// claude-sessions.mjs <project-dir>
// Lists Claude Code sessions for a project directory as JSON, newest first.
// Called only by deploy-wrapper (verb: claude-sessions <project>). Read-only.
//
// Claude Code stores one transcript per session at
//   ~/.claude/projects/<project-dir with every non-alphanumeric char replaced by "-">/<session-id>.jsonl
// There is no CLI command to list them, so we read that directory directly.
//
// Output: [{ id, title, firstPrompt, lastAt, gitBranch, turns, bytes }, ...]  (max 20)

import { readdir, readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';

const LIMIT = 20;
const dir = process.argv[2];
if (!dir) {
  console.error('usage: claude-sessions.mjs <project-dir>');
  process.exit(2);
}

const encoded = dir.replace(/[^A-Za-z0-9]/g, '-');
const root = join(homedir(), '.claude', 'projects', encoded);

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const t = content.find((c) => c && c.type === 'text' && typeof c.text === 'string');
    return t ? t.text : '';
  }
  return '';
}

// Strip slash-command / tool markup Claude Code embeds in user turns, collapse whitespace, cap length.
function clean(s) {
  return s
    .replace(/<([a-z-]+)>[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

// Titles as the VS Code session list picks them: a name someone gave it (custom-title in the transcript,
// or the custom-title.json next to it), then Claude's own ai-title, then older fallbacks.
async function sidecarTitle(id) {
  try {
    const t = JSON.parse(await readFile(join(root, id, 'custom-title.json'), 'utf8')).customTitle;
    return typeof t === 'string' ? t : null;
  } catch { return null; }
}

async function summarize(file) {
  let firstPrompt = '';
  let title = null;
  let customTitle = null;
  let aiTitle = null;
  let lastAt = null;
  let gitBranch = null;
  let turns = 0;

  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }

    if (e.type === 'summary' && typeof e.summary === 'string') { title = e.summary; continue; }
    if (e.type === 'custom-title') { if (typeof e.customTitle === 'string') customTitle = e.customTitle; continue; }
    if (e.type === 'ai-title') { if (typeof e.aiTitle === 'string') aiTitle = e.aiTitle; continue; }
    if (e.isSidechain) continue;
    if (e.type !== 'user' && e.type !== 'assistant') continue;

    turns++;
    if (e.timestamp) lastAt = e.timestamp;
    if (e.gitBranch) gitBranch = e.gitBranch;
    if (!firstPrompt && e.type === 'user') {
      const t = clean(textOf(e.message && e.message.content));
      if (t) firstPrompt = t;
    }
  }
  return { firstPrompt, title, customTitle, aiTitle, lastAt, gitBranch, turns };
}

let names;
try { names = await readdir(root); } catch { console.log('[]'); process.exit(0); }

const files = [];
for (const name of names) {
  if (!name.endsWith('.jsonl')) continue;
  const id = name.slice(0, -'.jsonl'.length);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) continue;
  const st = await stat(join(root, name));
  files.push({ id, mtime: st.mtimeMs, size: st.size });
}
files.sort((a, b) => b.mtime - a.mtime);

const out = [];
for (const f of files.slice(0, LIMIT)) {
  const s = await summarize(join(root, `${f.id}.jsonl`));
  if (s.turns === 0) continue;
  out.push({
    id: f.id,
    title: [s.customTitle, await sidecarTitle(f.id), s.aiTitle, s.title, s.firstPrompt]
      .map((t) => clean(t || '')).find(Boolean) || '(untitled)',
    firstPrompt: s.firstPrompt,
    lastAt: s.lastAt || new Date(f.mtime).toISOString(),
    gitBranch: s.gitBranch,
    turns: s.turns,
    bytes: f.size,
  });
}
console.log(JSON.stringify(out));
