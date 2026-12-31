# Server Control

Phone-first dashboard for pm2, git and Claude Code Remote Control across servers, over SSH inside a Tailscale network.

- Design: `PROJECT.md` · Manual setup: `SETUP.md` · Build history: `PHASES.md`
- Server-side pieces: `server/deploy-wrapper.sh` (forced command, the only thing the dashboard key can run), `server/claude-sessions.mjs` (lists past sessions), `server/rc-prompt-answer.sh` (answers Claude's start-up prompts), `server/share.py` (copies files, and the `share` command), `server/tailscale-acl.hujson`

## Run on a laptop with no servers and no Google credentials

```bash
npm ci
npm run icons          # generates public/icons/*.png
```

Create `.env.local`:

```
SSH_FAKE=1
AUTH_DEV_BYPASS=1
AUTH_SECRET=dev-only-not-a-secret
```

```bash
npm run dev            # http://localhost:3000
npm test               # protocol + parser tests
npm run typecheck
python3 test/share_test.py   # server/share.py; needs Linux or WSL
```

`SSH_FAKE=1` serves canned data under a striped DEV banner; a server with the id `srv-down` is always unreachable, so add one to `data/inventory.json` to see the error path. `AUTH_DEV_BYPASS=1` skips Google login. Both are refused in production builds.

## Run for real (dashboard host: srvr-a-65-109-28-34)

See `SETUP.md` section D; to update a running install, see D5. In short: fill `.env.local` from `.env.example`, then

```bash
npm ci && npm run icons && npm run build
pm2 start ecosystem.config.cjs && pm2 save
sudo tailscale serve --bg 3000
```

Servers and projects live in `DATA_DIR/inventory.json`, which is read at runtime. `servers.config.ts` only seeds it on first boot.
