// Generates one deploy-wrapper per server from servers.config.ts, so the wrapper's allowlist
// and the dashboard's inventory can never drift apart.
//   npm run wrappers   ->  server/hosts/<server-id>.deploy-wrapper.sh
// Then install on that server:
//   sudo install -m 755 <file> /usr/local/bin/deploy-wrapper
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const { servers } = await import('../servers.config.ts');
const template = readFileSync('server/deploy-wrapper.sh', 'utf8');

const START = '# ---------- per-server inventory';
const END = '# ---------------------------------------------------------------------------';
const a = template.indexOf(START);
const b = template.indexOf(END, a);
if (a === -1 || b === -1) throw new Error('inventory block markers not found in server/deploy-wrapper.sh');

const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

mkdirSync('server/hosts', { recursive: true });
for (const s of servers) {
  const dir = s.projects.map((p) => `[${p.name}]=${q(p.dir)}`).join(' ');
  const pm2 = s.projects.map((p) => `[${p.name}]=${q(p.pm2)}`).join(' ');
  const tmux = s.projects.map((p) => `[${p.name}]=${q(p.tmux)}`).join(' ');
  const br = s.projects.map((p) => `[${p.name}]=${q(p.branches.join(' '))}`).join(' ');
  const block =
    `# ---------- per-server inventory: GENERATED for ${s.id} (${s.host}) by scripts/gen-wrappers.mjs ----------\n` +
    `declare -A PROJECT_DIR=( ${dir} )\n` +
    `declare -A PM2_NAME=( ${pm2} )\n` +
    `declare -A TMUX=( ${tmux} )\n` +
    `declare -A BRANCHES=( ${br} )\n`;
  const out = template.slice(0, a) + block + template.slice(b);
  const file = `server/hosts/${s.id}.deploy-wrapper.sh`;
  writeFileSync(file, out, { mode: 0o755 });
  console.log(`wrote ${file} (${s.projects.length} projects)`);
}
