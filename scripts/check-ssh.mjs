// Diagnostic: connect to every server in servers.config.ts with the dashboard key, verify the pinned
// host fingerprint, and run `pm2-list` through the wrapper. Run on the dashboard host:
//   SSH_KEY_PATH=/root/.ssh/dashboard_deploy node scripts/check-ssh.mjs
import { Client } from 'ssh2';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { servers } = await import('../servers.config.ts');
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
          const apps = (out.match(/"pm_id"/g) || []).length / 2; // pm_id appears twice per app
          done(code === 0 ? `OK  fingerprint matches, ${apps} pm2 apps` : `wrapper exit ${code}: ${out.slice(0, 80)}`);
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
