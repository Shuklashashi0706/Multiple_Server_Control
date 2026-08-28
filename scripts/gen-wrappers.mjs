// Generates one deploy-wrapper per server from the registry, so the only thing the wrapper
// hardcodes — which directories may be deployed, and on which branches — can never drift from
// what the dashboard offers.
//   npm run wrappers   ->  server/hosts/<server-id>.deploy-wrapper.sh
// Then install on that server (deploy stays a deliberate, manual act):
//   sudo install -m 755 <file> /usr/local/bin/deploy-wrapper
//
// Reads DATA_DIR/inventory.json if present, else the seed in servers.config.ts.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dataDir = process.env.DATA_DIR || 'data';
const registryFile = join(dataDir, 'inventory.json');
let servers;
if (existsSync(registryFile)) {
  servers = JSON.parse(readFileSync(registryFile, 'utf8')).servers;
  console.log(`inventory: ${registryFile}`);
} else {
  servers = (await import('../servers.config.ts')).seed.servers;
  console.log('inventory: servers.config.ts (seed — no DATA_DIR/inventory.json yet)');
}

const template = readFileSync('server/deploy-wrapper.sh', 'utf8');
const START = '# ---------- per-server inventory';
const END = '# ---------------------------------------------------------------------------';
const a = template.indexOf(START);
const b = template.indexOf(END, a);
if (a === -1 || b === -1) throw new Error('inventory block markers not found in server/deploy-wrapper.sh');

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

mkdirSync('server/hosts', { recursive: true });
for (const s of servers) {
  const deployable = (s.projects ?? []).filter((p) => (p.deployBranches ?? []).length > 0);
  const entries = deployable.map((p) => `[${q(p.dir)}]=${q(p.deployBranches.join(' '))}`).join(' ');
  const block =
    `# ---------- per-server inventory: GENERATED for ${s.id} (${s.host}) by scripts/gen-wrappers.mjs ----------\n` +
    `# Deployable directories and their allowed branches. Everything else the dashboard can do is\n` +
    `# limited by ALLOWED_ROOTS below instead, and needs no entry here.\n` +
    (entries
      ? `declare -A DEPLOY_BRANCHES=( ${entries} )\n`
      : `declare -A DEPLOY_BRANCHES=()\n`);
  const out = template.slice(0, a) + block + template.slice(b);
  const file = `server/hosts/${s.id}.deploy-wrapper.sh`;
  writeFileSync(file, out);
  console.log(`wrote ${file} (${deployable.length} deployable of ${(s.projects ?? []).length} projects)`);
}
