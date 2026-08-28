// Diagnostic: connect to every server in the registry with the dashboard key, verify the pinned
// host fingerprint, and run `pm2-list` through the wrapper. Run on the dashboard host:
//   SSH_KEY_PATH=/root/.ssh/dashboard_deploy DATA_DIR=/root/server-control/data node scripts/check-ssh.mjs
import { Client } from 'ssh2';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const registryFile = join(process.env.DATA_DIR || 'data', 'inventory.json');
const servers = existsSync(registryFile)
  ? JSON.parse(readFileSync(registryFile, 'utf8')).servers
  : (await import('../servers.config.ts')).seed.servers;
const keyPath = process.env.SSH_KEY_PATH;
if (!keyPath) { console.error('SSH_KEY_PATH is not set'); process.exit(2); }
const privateKey = readFileSync(keyPath);

const fp = (buf) => 'SHA256:' + createHash('sha256').update(buf).digest('base64').replace(/=+$/, '');

function check(s) {
  return new Promise((resolve) => {
    const c = new Client();
    let seen = null;
    const done = (msg) => { c.end(); resolve(`${s.id.padEnd(8)} ${msg}`); };
    c.on('ready', () => {
      c.exec('pm2-list', (err, stream) => {
        if (err) return done(`exec failed: ${err.message}`);
        let out = '';
        stream.on('data', (d) => { out += d; });
        stream.on('close', (code) => {
          let apps = '?';
          try { apps = JSON.parse(out.slice(out.search(/\[\s*[{\]]/))).length; } catch { /* not JSON */ }
          done(code === 0 ? `OK  fingerprint matches, ${apps} pm2 apps, ${s.projects.length} projects` : `wrapper exit ${code}: ${out.slice(0, 80)}`);
        });
      });
    });
    c.on('error', (e) => done(`FAIL ${e.message}${seen ? ` (server presented ${seen})` : ''}`));
    c.connect({
      host: s.host, port: s.port ?? 22, username: s.user, privateKey, readyTimeout: 10_000,
      hostVerifier: (key) => { seen = fp(key); return seen === s.hostKeyFingerprint; },
    });
  });
}

for (const s of servers) console.log(await check(s));
