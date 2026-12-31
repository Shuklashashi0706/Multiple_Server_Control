# Build history

What was built in each phase, and the decisions worth keeping. The design is in `PROJECT.md`, manual setup in `SETUP.md`; the original task-by-task plans are in git history.

| Phase | What it added | Done |
|---|---|---|
| 0 | Server prep: Tailscale, pm2 startup, Claude login, forced-command wrapper | 2026-08-27 |
| 1 | Read-only dashboard | 2026-08-27 |
| 2 | Restart, fetch and Claude sessions, with Face ID and an audit log | 2026-08-28 |
| 3 | Deploys with live output | 2026-08-28 |
| 4 | Logs with secrets masked | 2026-08-28 |
| 5 | Server list, per-server pages, runtime registry | 2026-08-28 |

## Phase 0 — Server prep

Claude sessions and pm2 processes now survive a laptop shutdown, and the dashboard key can run only the wrapper's verbs. Closing public SSH was skipped by decision: other developers use these servers.

## Phase 1 — Read-only dashboard

pm2 processes, git status, recent commits and past Claude sessions, behind Google sign-in with an email allowlist. `SSH_FAKE=1` allows UI work without servers.

Found on the first real load: sshd allows 10 channels per connection by default (`MaxSessions`), so the pool caps itself at 6 commands at a time per server (`src/lib/ssh/limiter.ts`).

## Phase 2 — Mutations

One audited route, `POST /api/action`, behind a CSRF header, zod validation and registry checks. Face ID mints a 60-second, single-use token bound to one action. Passkeys are managed at `/settings/passkey`, and the log is at `/audit`.

A running session cannot be matched to a row in the session list, because link ids differ from transcript ids. The project shows *Claude running* instead.

## Phase 3 — Deploys

`POST /api/deploy` starts a job and `GET /api/deploy/<id>/stream` streams it, resuming where it left off if the phone locks. One job per project at a time. The branch must be allowed by both the registry and the server's wrapper.

Without a `deploy.sh`, a deploy is code-only, with no install or build. This is deliberate.

## Phase 4 — Logs

`GET /api/logs` returns the last 100 lines and `GET /api/logs/tail` follows live for up to 10 minutes. Both pass through `src/lib/redact.ts`, and both are audited with line and redaction counts. The `pm2-tail` verb stops `pm2 logs` as soon as the SSH channel closes, so no processes are left behind.

## Phase 5 — Navigation, registry and adapters

Reshaped around how the servers are used: they are shared, so most directories on them belong to someone else.

- Home lists servers from the registry with no SSH calls. Each server page shows every pm2 process but only the registered projects.
- The registry moved to `DATA_DIR/inventory.json`, read at runtime. `servers.config.ts` is only a seed.
- Wrapper verbs take a project directory or a live pm2 process name, so any process can be restarted, not just registered projects.
- `ServerAdapter` (`src/lib/adapter.ts`) is where support for a server without pm2 or SSH would go.

Deferred by decision: creating and merging PRs, because GitHub mobile does it.

## After phase 5

- **2026-08-28:** branch checkout and Pull, both separate from Deploy; a DEV banner when fake data is on.
- **2026-08-29:** four more servers (`bluesky`, `feedapis`, `odysee`, `ads-dashboard`); exact-path access for projects outside the standard roots; Claude login from the phone, with the account shown on each project page.
- **2026-09-01:** Claude's start-up prompts answered automatically; Resume latest fixed; failures now report only what the server said.
- **2026-09-03:** fetch and pull retry over SSH when HTTPS has no credentials; `/claude` lists running sessions on every server.
- **2026-09-21:** `demo-test-pulse-mgmt-db` and `demo-pulse-mgmt-db` registered on srv-a; both `pulse-mgmt-dashboard` projects unregistered.
- **2026-12-30:** Claude Code 2.1.358 on every server; pull works with local edits in repos set to rebase; links no longer time out on very large session logs; Remote Control restarts after an outage; warnings for sign-in expiry, account switching and shared pm2 names; untrusted folders fail at once; the sign-in link works at its new address; new questions on resume are answered.
- **2026-12-30:** Face ID is asked once per sign-in instead of every time. *Run a command* panel, off on each server until it is opted in.
- **2026-12-30:** projects can be added and removed from the phone (*Add or remove folders*); srv-b reconnected and shown as `dashboard_server`.
- **2026-12-30:** Claude sessions show the same names as VS Code and can be renamed from the phone; only the five newest branches are listed.
- **2026-12-30:** session groups from VS Code are shown on the project page; long names no longer make a page wider than the phone.
- **2026-12-30:** session groups can be created, renamed, deleted and filled from the phone; VS Code gets the changes the next time it is closed.
- **2026-12-31:** files and folders can be copied from a repo on one server to a repo on another, or shared for 7 days (*Files*, and the `share` command on servers). Claude sign-in opens in Brave, finishes with one *Paste and finish* tap, survives the app being closed, and no longer reports success early when switching accounts.

## Later, only if wanted

- Push notification when a deploy finishes or Remote Control goes offline (needs a Web Push subscription; iOS supports it for home-screen PWAs).
- A second operator (would need roles; out of scope today).
- An interactive terminal. *Run a command* covers one-shot commands; anything that asks questions still needs SSH.
