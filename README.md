# Server Control

Phone-first dashboard for pm2, git and Claude Code Remote Control across servers, over SSH inside a Tailscale network.

- Design: `PROJECT.md` · Manual setup: `SETUP.md` · Work split: `PHASES.md`
- Server-side pieces: `server/deploy-wrapper.sh` (forced command, the only thing the dashboard key can run), `server/claude-sessions.mjs`, `server/tailscale-acl.hujson`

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
```

`SSH_FAKE=1` serves canned data (srv-c is always "unreachable" to show the error path). `AUTH_DEV_BYPASS=1` skips Google login. Both are refused in production builds.

## Run for real (dashboard host: srvr-a-65-109-28-34)

See `SETUP.md` section D. In short: fill `.env.local` from `.env.example`, edit `servers.config.ts`, then

```bash
npm ci && npm run icons && npm run build
pm2 start ecosystem.config.cjs && pm2 save
sudo tailscale serve --bg 3000
```
