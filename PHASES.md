# Phases — who does what, and when each phase is done

Each phase is useful on its own and can ship before the next starts. "You" = manual work on servers/accounts (see `SETUP.md`); "Build" = code in this repo.

## Phase 0 — Server prep (you, with the scripts in `server/`)

Goal: sessions and processes survive laptop shutdown; every server reachable only over Tailscale; the dashboard key can run exactly twelve verbs.

| # | Task | Ref |
|---|------|-----|
| 0.1 | Tailscale account, HTTPS enabled, servers + phone + laptop joined and named | SETUP A1–A6 |
| 0.2 | ACL applied, machines tagged (the dashboard host `srvr-a-65-109-28-34` gets `tag:server` + `tag:dashboard`) | SETUP A7 |
| 0.3 | ~~Public SSH closed~~ — skipped by decision (shared servers) | SETUP A8 |
| 0.4 | `pm2 startup` + `pm2 save` + `loginctl enable-linger` on every server | SETUP C1 |
| 0.5 | Claude Code installed, logged in, each project dir trusted, `remote-control` and `--resume <id> --remote-control` each tested once | SETUP C3 |
| 0.6 | Dedicated key generated on the dashboard host (srvr-a) | SETUP D1 |
| 0.7 | `deploy-wrapper` installed and edited on every server, key authorized with forced command, host fingerprints recorded | SETUP C5–C7 |
| 0.8 | `pm2-list` works through the wrapper, `whoami` is denied | SETUP C8 |
| 0.9 | Google OAuth client created | SETUP B |
| 0.10 | Inventory handed over: hostnames, env, per-project dir / pm2 name / branches / tmux name | — |

Done when: 0.8 passes on every server and 0.10 is in my hands. Independently valuable even if nothing else ships: Claude sessions in tmux now survive closing the laptop.

## Phase 1 — Read-only dashboard (build)

**Status: DONE 2026-08-27.** Deployed on srvr-a, serving on the tailnet at `https://srvr-a-65-109-28-34.taild1eed0.ts.net`; Google sign-in confirmed; real pm2 / git / commits / Claude sessions visible for both servers. 22 tests green. One production bug found and fixed on first real load: sshd `MaxSessions` (10 channels per connection) — the pool now caps 6 in-flight execs per server (`src/lib/ssh/limiter.ts`).

Goal: open the app on the phone, see every server's pm2 processes, git branch/status/last 5 commits, whether a Claude session is running, and the list of past Claude sessions per project. No buttons that change anything.

Build:

- Next.js 15 App Router, TypeScript, no CSS framework (plain CSS modules, tokens for light/dark). pm2 `ecosystem.config.cjs` for the dashboard host.
- `servers.config.ts` + zod schema; app refuses to boot on an invalid entry.
- `lib/ssh/pool.ts`: one `ssh2` client per server, `hostVerifier` pinned to the inventory fingerprint, keepalive, reconnect with backoff, per-call timeout.
- `lib/protocol.ts`: the eleven verbs as typed functions (`pm2List(server)`, `gitStatus(server, project)` …). The only place an SSH command string is built; every argument is looked up in the inventory by identity.
- `lib/parse/`: `pm2 jlist` → process rows; `--porcelain=v2 --branch` → branch/ahead/behind/dirty; `git log` `\x1f` format → commits; `claude-sessions` JSON → session rows (zod-validated, ids must be UUIDs).
- Card UI: "Claude sessions" expandable list per project — title, last active (relative), branch, turn count. Read-only in this phase.
- Auth.js with Google, `ALLOWED_EMAILS` check in the `signIn` callback, middleware protecting every route including `/api/*`.
- `GET /api/status`: fans out to all servers in parallel, 10 s in-memory cache, partial results if one server is down (the card shows "unreachable" rather than the whole page failing).
- `app/page.tsx`: one card per server, production amber edge, process rows, git summary, Claude status. Client polls every 20 s while visible, stops when backgrounded.
- PWA: `app/manifest.ts`, apple-touch-icon, `viewport-fit=cover` + safe-area padding, shell-only service worker, offline/off-tailnet message.
- Fake SSH transport (`SSH_FAKE=1`) returning canned outputs so the UI can be developed on the laptop without servers.
- Tests: protocol builder (rejects unknown project/branch, never interpolates), all three parsers, allowlist callback.

You: `.env.local` on the dashboard host (srvr-a), `npm ci && npm run build`, `pm2 start`, `tailscale serve`, add to home screen (SETUP D3–D4).

Done when: the home-screen app shows live status of every server over the tailnet, a wrong Google account is rejected, and pulling srv-C's network cable shows "unreachable" on its card only.

## Phase 2 — Mutations (build)

**Status: DONE 2026-08-28** — passkey enrolled on the iPhone, restart / Face ID / Claude start-link-stop confirmed working by Kushal. Single audited `POST /api/action` (pm2-restart, git-fetch, rc-start new|latest|<uuid>, rc-stop, rc-link) behind a CSRF header + zod + inventory checks; WebAuthn passkeys (`/settings/passkey`, SimpleWebAuthn v13) minting 60-second single-use step-up tokens bound to one action; `data/audit.jsonl` + `/audit` page; bottom-sheet confirmations and a link sheet on the phone. 28 tests. Note: a running session cannot be matched to a transcript row (link ids differ from transcript ids), so the "highlight the live session" idea was dropped; the project shows *Claude running* instead.

Goal: restart a process, fetch, and start / link / stop a Claude Remote Control session from the phone, with Face ID in front of anything that matters.

Build:

- Passkey registration (`/settings/passkey`, first run) and assertion endpoints with `@simplewebauthn`; credentials in `DATA_DIR/passkeys.json`.
- Step-up: a successful assertion mints a 60-second, single-action token bound to `{server, project, verb}`; mutation routes require it for `env: production`, for all `rc-*` verbs, and for deploys.
- Routes: `POST /api/pm2/restart`, `POST /api/git/fetch`, `POST /api/rc/start`, `POST /api/rc/stop`, `POST /api/rc/link`. All require the `X-Requested-With: server-control` header (CSRF) and a zod-validated body of ids only.
- Audit: `DATA_DIR/audit.jsonl`, one line per call: time, email, verb, server, project, result. Link reveals are logged as events without the link itself.
- UI: bottom-sheet confirmation ("Restart api on srv-A · production?"), Face ID prompt inside it, toast on completion, optimistic "restarting…" state on the row. Remote Control control per project: Start → spinner while polling `rc-link` (the CLI takes a few seconds to print the URL) → "Open in Claude" button (reveal = step-up) → Stop.
- Start has three entry points: **New session**, **Resume latest**, and **Resume** on any row of the session list. `POST /api/rc/start` body is `{server, project, session: 'new' | 'latest' | <uuid>}`; the uuid must also appear in the last `claude-sessions` result the server fetched for that project, otherwise 400.
- A running session's row is highlighted when its id matches the one in the Remote Control link, so you can see which past session is live.
- Audit page: last 100 events, read-only.

You: register the passkey on the phone; confirm the `rc-start` → link → Stop loop against one project.

Done when: from the phone, restart of a production process requires Face ID and appears in the audit log; a new Claude session can be started, opened in the Claude app, and stopped; a past session picked from the list resumes with its history visible in the Claude app; a request without the header, with an unknown project id, or with a session id not in that project's list is rejected with 4xx.

## Phase 3 — Deploys (build)

**Status 2026-08-28: built.** `POST /api/deploy` (Face ID always; branch must be in the allowlist on both sides) starts a job; `GET /api/deploy/<id>/stream` is SSE with `Last-Event-ID` resume; one job per project; `deploy` / `deploy-result` audit events with exit code and duration. Wrapper: runs the repo's `deploy.sh` if present, else a code-only deploy (fetch → checkout → `pull --ff-only` → pm2 restart) — no install/build, which is deliberate: add `deploy.sh` (template `server/deploy.sh.example`) to any project that needs a build step. Phone UI: branch picker sheet, live log panel with elapsed time / exit code, "Deploying … · view" badge on the card while a job runs.

Goal: pick an allowed branch, watch `deploy.sh` run, know when it finished and whether it succeeded.

Build:

- `POST /api/deploy` returns a job id; `GET /api/deploy/:id/stream` is an SSE stream of the wrapper's stdout/stderr with a final `done {exitCode}` event. Streams survive the phone locking (reconnect resumes from a buffered offset).
- Branch picker populated from the inventory only; step-up always required.
- Only one deploy per project at a time; the button disables while one is running, on every device.
- Deploy history in the audit log with exit code and duration.

You: `deploy.sh` committed in every repo (SETUP C4); decide `--ignore-scripts` per project.

Done when: a staging deploy streams to the phone end to end, a failing build shows a red completion state, and a branch not in the allowlist cannot be submitted even by hand-crafted request.

## Phase 4 — Logs (build)

**Status: DONE 2026-08-28 (deployed, commit 30b9614).** `src/lib/redact.ts` masks URL credentials, `KEY=value` / JSON / query-string secrets, bearer/basic headers, JWTs, AWS/GitHub/Slack/Stripe/OpenAI/Google key shapes and PEM blocks (13 tests). `GET /api/logs` = last 100 lines via `pm2-logs --raw` (trimmed to 400), `GET /api/logs/tail` = SSE live tail via the new `pm2-tail` verb, which backgrounds `pm2 logs` and kills it the moment the SSH channel closes (verified: 0 leftover processes) with a 10-minute cap on both ends. Both are audited (`logs`, `logs-tail` with line/redaction counts). Phone: **Logs** button per project → panel with snapshot, "Follow live" toggle, masked-secret count, Reload.

**Status 2026-08-28: built.** `src/lib/redact.ts` (URL credentials, `KEY=value` / JSON / query forms, Bearer/Basic, JWTs, AWS/GitHub/Slack/OpenAI/Stripe/Google key shapes, PEM blocks) with tests; `GET /api/logs` snapshot (`pm2 logs --lines 100 --raw`, pm2 chatter stripped, last 400 lines, redacted) and `GET /api/logs/tail` SSE (`pm2-tail` verb = `timeout 600 pm2 logs --lines 0 --raw`, aborted when the panel closes, 10-minute cap on both ends). Every snapshot and tail is audited with line and redaction counts. Phone UI: **Logs** button per project → panel with Reload and a **Follow live** toggle; scrolls inside its own box.

Goal: last 100 lines on demand, then a live tail, with secrets masked.

Build:

- Redaction filter (`lib/redact.ts`) with tests: `KEY=`, `TOKEN=`, `SECRET=`, `PASSWORD=`, `postgres://`, `mysql://`, `mongodb+srv://`, `Bearer …`, JWT shapes, AWS `AKIA…`. Ships before either log feature.
- `GET /api/logs/:server/:project` snapshot via `pm2-logs`; live tail added as a twelfth wrapper verb (`pm2-tail`) streamed over SSE, capped at 10 minutes per stream.
- Log panel scrolls inside its own container; pause/resume; copy disabled for redacted spans.

Done when: a startup error containing a fake connection string shows on the phone with the credential masked, and the tail stops cleanly when the panel closes.

## Later, only if wanted

- Push notification on deploy completion or Remote Control going offline (needs a Web Push subscription; iOS supports it for home-screen PWAs).
- Second operator (would need roles; explicitly out of scope today).
- Terminal: decided against. Revisit only with a concrete reason.

## Phase 5 — Navigation, registry and adapters (build)

**Status: DONE 2026-08-28.** Reshaped around how the servers are actually used: they are shared, so most
directories on them are not yours.

- **Home** is a Tailscale-console-style list: one row per server, name and public IP, nothing else. Registry
  only — no SSH, so it is instant.
- **`/s/<server>`** has two collapsed sections that load on open: **Processes** (every pm2 process on the box)
  and **Projects** (only the ones you registered).
- **`/s/<server>/<project>`** is a page: git summary, actions, its pm2 processes, recent commits, remote
  branches (newest 25, `origin/HEAD` dropped), Claude sessions with per-session resume.
- **Runtime registry** — `DATA_DIR/inventory.json`, zod-validated, picked up without a rebuild;
  `servers.config.ts` is now only a seed. `ServerAdapter` (`src/lib/adapter.ts`) is the seam a
  non-pm2/non-SSH server would implement later.
- **Wrapper protocol is now path-based**: verbs take a project *directory* (checked against a hardcoded
  `ALLOWED_ROOTS` that excludes `/root` itself) or a pm2 *process name* (checked against the live `pm2 jlist`,
  so all 25 processes on srvr-b are restartable, not just registered projects). Deploy still needs a generated
  `DEPLOY_BRANCHES` table installed by hand.
- **Live status**: open sections poll every 15 s (processes) / 30 s (projects), the project page every 15 s,
  all paused while the tab is hidden and refreshed on unlock, plus an explicit *refresh now*. An action no
  longer collapses an open section.

Registered projects: srvr-a — `feed_apis`, `pulse_mgmt_dashboard`, `pulse_mgmt_dashboard_prod`,
`img_eval_ai_agent`; srvr-b — `pulse_dashboard`.

Deferred by decision: PR create/merge (GitHub mobile does it), and the 16 srvr-b repos the server's GitHub
identity cannot read (not Kushal's projects).
