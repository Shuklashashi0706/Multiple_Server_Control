# Server Control Dashboard

A single, phone-first web dashboard for operating several remote development servers: pm2 process status and restarts, git state, deploys, and starting/stopping persistent Claude Code Remote Control sessions.

Status: built and running at `https://srvr-a-65-109-28-34.taild1eed0.ts.net`. Phases 1–4 done (read-only status, mutations with Face ID, deploys, logs); phase 5 reshaped the UI around a server list, per-server pages and a curated project registry.

---

## 1. Why this exists

I run applications across multiple remote servers, managed with pm2 and deployed from git. Today every operation requires SSH from a laptop.

Three problems follow from that:

**Sessions die when the laptop closes.** Claude Code runs on the server but as a child of the SSH session. Closing the laptop sends SIGHUP, the process dies, and the Remote Control session goes offline. The mobile app can no longer reach it. (Solved independently by tmux, but it exposes how laptop-bound the whole workflow is.)

**Routine operations need a full desk setup.** Restarting a process, checking whether a deploy succeeded, or reading the last hundred log lines all require opening a laptop, connecting to the network, and SSHing in. These are ten-second tasks wrapped in five minutes of setup.

**Multiple servers multiply the friction.** Checking status across all of them means several SSH sessions and several rounds of the same commands. There is no single place to see whether everything is healthy.

### What success looks like

- Process status and git state across all servers visible in under five seconds, from a phone.
- Restart or redeploy a service without opening a laptop.
- Start a Claude Code Remote Control session on any project from the phone, get its link, work in the Claude app, stop it when done.
- Claude Code sessions survive laptop shutdown and reboots.
- Adding a new server is a config change, not a deployment.

### Non-goals

- Not a replacement for SSH. Anything unusual still happens in a real terminal.
- Not a monitoring or alerting system. PM2 Plus, Netdata, or Grafana do that better.
- Not multi-user. Single operator, no roles, no permissions model.
- Not a CI/CD system. It triggers deploys, it does not orchestrate pipelines.
- No in-app terminal. Remote Control gives an agent with shell access; that is enough. See section 3.

---

## 2. Design

### Shape

One dashboard, self-hosted once, on a host that is a member of the Tailscale network. Nothing is installed on the servers beyond a forced-command wrapper script.

```
  iPhone (PWA, Tailscale app on)
       |
   Dashboard  ......  Next.js, self-hosted, exposed only via `tailscale serve`
       |
  == Tailscale mesh ==
   |      |      |
  srv-A  srv-B  srv-C     each: tmux, pm2, git, claude, deploy-wrapper
```

**Decided against Vercel.** Vercel functions are not on the tailnet and have no static egress IP, so they cannot reach servers whose SSH port is private. Using Vercel would mean public SSH on every box and the deploy key stored in a third party's env vars. It is also a poor fit for a long-lived SSH connection pool and streamed deploy output.

**Decided: the dashboard runs on srv-A (`srvr-a-65-109-28-34`)**, under pm2 next to that server's own apps, exposed with `tailscale serve`. It reaches itself over `ssh localhost` like any other entry in the inventory, so the code path is identical for every server. This means srv-A holds the key that can reach the others; the forced-command wrapper (section 3) is what keeps that acceptable.

### Transport: SSH from the dashboard

The dashboard holds an inventory and connects out over SSH using the `ssh2` npm library. `exec` for one-shot commands, streaming exec channels for deploy output and log tail. Connections are pooled, one per server, with keepalive and reconnect-with-backoff.

**Important: there is no `execFile` over SSH.** `ssh2` `exec` sends a single command *string* to the remote `sshd`, which hands it to the login shell. There is no argv array; `;` and backticks are live. Consequences:

- The dashboard never sends raw shell. It sends a verb plus arguments that are either a project **directory** taken from the registry (never from a request), a pm2 process **name** that the wrapper checks against the live `pm2 jlist`, or a bounded literal (`new` | `latest` | a session UUID | an allowlisted branch). Nothing from an HTTP request is ever interpolated.
- The server-side forced-command wrapper (`server/deploy-wrapper.sh`, section 3) is the only thing that knows the real commands. It enforces two limits the dashboard cannot change: directories must sit under a hardcoded `ALLOWED_ROOTS` list (which excludes `/root` itself, so `~/.ssh` and `~/.claude` are unreachable), and deployable directory+branch pairs come from a generated table that is installed by hand. It is mandatory, not optional; see `SETUP.md` C5.

### Network: Tailscale

Tailscale is a private WireGuard mesh. Every device on it gets a stable private IP and a name like `srv-a.tailnet.ts.net`, and devices talk to each other with no public ports. The Personal plan is free (up to 6 users, unlimited devices, ACLs, MagicDNS, Tailscale SSH; HTTPS certs and `tailscale serve` are available once HTTPS is enabled in the admin console).

Here it does three jobs:

- (Optional, currently not done: servers close port 22 to the internet. Kept public because other developers use these servers; the forced-command wrapper is then the control that bounds a stolen dashboard key.)
- The dashboard has no public URL. `tailscale serve` exposes it on `dashboard.tailnet.ts.net` with a valid HTTPS certificate, which the PWA needs for its service worker.
- ACLs restrict the dashboard host to port 22 on the servers, and the phone to port 443 on the dashboard host, and nothing else.

### Inventory — a runtime registry

`DATA_DIR/inventory.json`, validated with zod, **read at runtime**: adding a server or a project needs no
rebuild and no redeploy. `servers.config.ts` only seeds the file on first boot.

Projects are the handful you actually work on, not every git repo on the box — these are shared servers and
most directories belong to someone else. pm2 processes are *not* listed in the registry: they are discovered
live, so the server page shows all of them and any of them can be restarted or have its logs read.

```ts
{
  id: 'srv-a', label: 'srvr-a-65-109-28-34',
  host: 'localhost', user: 'root', env: 'production',
  publicIp: '65.109.28.34',                 // shown on the home page; cached so the list needs no network
  hostKeyFingerprint: 'SHA256:…',
  projects: [
    { name: 'feed-apis', dir: '/root/home/feed_apis', deployBranches: ['testmain'] },
  ],
}
```

`deployBranches` is the one thing that is deliberately not self-service: a project is deployable only if it is
listed here **and** `npm run wrappers` has been re-run and the wrapper reinstalled on that server.

### Navigation

Three levels, each costing only what its screen shows:

| Screen | Cost |
|---|---|
| `/` — one row per server: name and public IP | registry only, no network |
| `/s/<server>` — Processes and Projects, each collapsed | 1 SSH call on opening Processes, 2 per project on opening Projects |
| `/s/<server>/<project>` — git, branches, commits, Claude sessions, deploy, logs | 6 calls |

Open sections poll every 15–30 s while the tab is visible, pause when the phone locks, and refresh immediately
on unlock. Every screen also has an explicit *refresh now*.


### Features

**Status (read-only, one poll per server):**

- pm2: `pm2 jlist` → name, id, state, uptime, restarts, memory, CPU.
- git per project: `git -C <dir> status --porcelain=v2 --branch` (branch, ahead/behind, dirty count) and `git -C <dir> log -5 --format='%h%x1f%an%x1f%ar%x1f%s'` (last 5 commits).
- Remote Control per project: `tmux has-session -t <tmux>` → running / stopped, plus the current link if running.
- Claude sessions per project: Claude Code keeps one transcript per session at `~/.claude/projects/<project dir with non-alphanumerics → "-">/<session-id>.jsonl`; there is no CLI to list them. `server/claude-sessions.mjs` reads that directory and returns the newest 20 as JSON: id, title (Claude's summary if present, else the first prompt), last active, git branch, turn count. Shown as an expandable list in the project card.

Polling is on demand from the client every 15–30 s with a short server-side cache, so a closed phone generates no traffic.

**pm2 restart.** `pm2 restart <name>` where `<name>` must equal `projects[].pm2`. The numeric id is displayed for reference but never accepted as input: ids are reassigned after `pm2 delete` / `pm2 resurrect`, and an integer from the client is unvalidated input.

**git fetch.** Explicit button, since it is a network operation. Not run on every poll.

**Claude Code Remote Control.** Verified against the official docs (`code.claude.com/docs/en/remote-control`):

- Server mode: `claude remote-control --name <project>`. Prints `https://claude.ai/code/<session-id>`. No JSON output mode, so the URL is parsed with a regex.
- Stop: Ctrl-C. If the process dies, the session goes offline; hence tmux.
- Prerequisites on each server: `claude auth login` with a Pro/Max/Team subscription (API keys are not supported); each project dir trusted once interactively; the telemetry-disabling env vars must not be set.
- Permission prompts are forwarded to the phone and can be approved there. Server mode exits after roughly 10 minutes of network outage.

Three ways to start, chosen from the session list in the card. Verified live on the servers 2026-08-27 (Claude Code 2.1.24x):

```
New       claude remote-control --spawn=same-dir --name <project>
Latest    claude remote-control --spawn=same-dir --continue --name <project>
Specific  claude --resume <session-id> --remote-control
```

- `--spawn=same-dir` answers a one-time "spawn mode" question newer versions ask in server mode; without it the process waits at that prompt forever.
- Server mode prints an **environment** link, `https://claude.ai/code?environment=env_<24 chars>`, from which the app spawns sessions; a resumed session prints a **session** link, `https://claude.ai/code/session_<24 chars>`. The wrapper matches both with bounded lengths because the TUI can print text right after the URL.
- Resuming a large session shows "Resume from summary / full / don't ask"; the wrapper presses Enter (recommended default) when that prompt appears.
- Remote Control refuses untrusted directories; every project dir must be trusted once (`claude` in the dir, or `hasTrustDialogAccepted` in `~/.claude.json`).

Dashboard flow, all arguments from the inventory except the session id, which the wrapper checks is a UUID *and* an existing transcript of that project:

```
Start   tmux new-session -d -s <tmux> -c <dir> "<one of the three above>"
        tmux pipe-pane -t <tmux> -o "cat >> ~/.rc/<tmux>.log"     # record the pane; keeps the TTY real
Link    strip ANSI from the log, grep 'https://claude.ai/code/[A-Za-z0-9_-]*'; fall back to tmux capture-pane
Status  tmux has-session -t <tmux>
Stop    tmux send-keys -t <tmux> C-c ; sleep 2 ; tmux kill-session -t <tmux>
```

`pipe-pane` rather than `| tee`: a pipe on stdout would make Claude think it has no terminal and break interactive resume.

The link is a bearer credential to an agent with shell access on the server. It is hidden behind a tap, revealed only after passkey step-up, and every start / stop / reveal is audited.

**Deploys.** Branch picker from the allowlist, calls `deploy.sh <branch>`, streams output.

**Logs.** `pm2 logs <name> --lines 100 --nostream` snapshot, then live tail. Redaction filter on the dashboard host before anything reaches the browser.

### Server-side conventions

Each server keeps a predictable shape:

- **tmux** with a fixed session name per project.
- **pm2 startup + pm2 save** so processes survive reboots.
- **`loginctl enable-linger $USER`** so user processes persist without an active login.
- **`claude auth login`** done once, and each project directory trusted once.
- **`deploy.sh` in each repo**, so per-project build steps are versioned with the code and the dashboard only picks a branch.
- **`deploy-wrapper`** as the SSH forced command (section 3).

```bash
#!/bin/bash
set -euo pipefail
git fetch --all
git checkout "$1"          # quoted
git pull
npm ci                     # add --ignore-scripts per project if no dependency needs a build step
npm run build
pm2 reload ecosystem.config.js
```

### Streaming: SSE, not WebSockets

Deploy output and log tail are one-directional server → client. Server-Sent Events are a plain HTTP response: same-origin rules apply, Next.js middleware and auth run on them, and the whole WebSocket-hijacking problem class is gone. A Next.js Route Handler returning a `ReadableStream` is enough.

### Client

Next.js App Router, installed as a PWA on the iOS home screen via `app/manifest.ts` and a small hand-written service worker. Reached at `https://dashboard.tailnet.ts.net` with the Tailscale app on.

**Reference device: iPhone 15** (393 × 852 CSS px, Dynamic Island, home indicator). The layout is designed at that size first and widened for a laptop second.

- Viewport `width=device-width, initial-scale=1, viewport-fit=cover`; padding uses `env(safe-area-inset-top/bottom)` so content clears the island and the home indicator in standalone mode.
- Manifest `display: "standalone"`, `apple-mobile-web-app-capable`, 180 px apple-touch-icon, `theme-color` for light and dark. iOS installs PWAs over HTTPS only; `tailscale serve` provides it.
- Touch targets at least 44 × 44 pt. Restart / Start / Stop / Link are full-height buttons on the right edge of each row. Nothing is hover-only.
- One column: a card per server, a row per process, git summary and Remote Control status inside the card. Production cards carry an amber edge. Above 768 px cards flow into two columns; phone is the base, not a breakpoint.
- Confirmation and passkey prompts are bottom sheets.
- Inputs at 16 px minimum so Safari does not auto-zoom; tabular figures for uptime, memory, restart counts.
- Reduced motion and dark mode from system settings. Deploy output and log tail scroll inside their own panel; the body never scrolls sideways.
- Service worker caches the app shell only, never API data, so a stale status can never be mistaken for a live one. Off the tailnet, the app says so.

---

## 3. Security

### The governing fact

This is a web app whose purpose is executing commands on servers. **Every ordinary web vulnerability upgrades to remote code execution.**

Design target: **no single failure is catastrophic.** If authentication were bypassed tomorrow, the attacker should get a status page and a few allowlisted buttons running as an unprivileged user, not a shell on every box.

### Layers

1. **Tailscale.** The dashboard has no public address. An attacker must first be on the tailnet.
2. **Google OAuth** via Auth.js, with a server-side email allowlist (default SSO behaviour permits anyone with a Google account) and `aud` verification. Short session lifetime.
3. **Passkey step-up** (WebAuthn, Face ID) before: any production mutation, deploys, and revealing a Remote Control link. Bound to the dashboard's domain, so it cannot be phished onto a lookalike site.
4. **Inventory allowlist** on the dashboard: only names, branches, and session names that exist in the config are accepted; matched by identity, then shell-quoted.
5. **Forced-command wrapper on each server.** `authorized_keys` entry:
   `command="/usr/local/bin/deploy-wrapper",no-port-forwarding,no-agent-forwarding,no-pty,no-X11-forwarding ssh-ed25519 AAAA...`
   The wrapper reads `$SSH_ORIGINAL_COMMAND`, matches it against its own fixed list (`pm2 jlist`, `pm2 restart <known-name>`, `git -C <known-dir> ...`, `tmux ... <known-session>`, `deploy.sh <known-branch>`), and rejects anything else. A fully compromised dashboard still cannot run arbitrary commands.
6. **Unprivileged `deploy` user**, no sudo.
7. **Audit log.** Every mutation and every link reveal: who, what, which server, when. Append-only JSONL.

### Threats and controls

**Command injection.** Layers 4 and 5. Two independent allowlists, one on each side of the SSH connection.

**CSRF.** Auth.js session cookie is `SameSite=Lax`; mutation endpoints additionally require a header the browser does not attach cross-site. SSE endpoints are read-only.

**SSH key blast radius.** Dedicated ed25519 key for this purpose only, loaded from a file with `0600` permissions, never from an env var. No agent forwarding. Host key fingerprints pinned in the inventory via `ssh2`'s `hostVerifier` (hash the raw key with SHA-256 and compare). Forced command limits what the key can do even if stolen.

**Supply chain, on deploy.** `npm ci` runs `postinstall` from whichever branch was checked out; the branch allowlist is doing real work. `--ignore-scripts` where the project tolerates it; committed lockfile always.

**Supply chain, in the dashboard.** Minimal dependencies: `next`, `react`, `ssh2`, `next-auth`, `@simplewebauthn/*`, `zod`. Lockfile committed, periodic `npm audit`.

**Remote Control link leakage.** The link is a credential. Never logged, never in the URL bar, shown only after step-up, copied to clipboard rather than displayed where possible.

**Prompt injection via Claude Code.** Claude runs unattended on the server with filesystem access. Permission prompts stay on; they are forwarded to the phone. Be deliberate about running it on production with write access to deploy paths.

**Tailscale default ACL.** Default policy is allow-all between devices. Explicit ACL: dashboard host → servers on 22 only; phone and laptop → dashboard host on 443 only. Key expiry enabled so a lost phone drops off.

**Secrets in log output.** Redaction filter for obvious patterns (`KEY=`, `TOKEN=`, `postgres://`, `mongodb+srv://`, JWT shapes) before logs leave the dashboard host.

**Device compromise.** Short sessions, passkey step-up on anything that matters.

### No in-app terminal

Decided: omit. Remote Control provides a shell-capable agent with a permission prompt in front of every command; the rare case that needs a raw shell uses SSH from a laptop. This also lets the forced command carry `no-pty`.

### Organisational check

If any of these are an employer's or client's servers, a personal tool holding deploy access to production is something their security team wants to know about. Confirm before this becomes load-bearing.

---

## 4. Build order

**Phase 0. Server prep.** Tailscale on every box with ACLs written; HTTPS enabled in the admin console. tmux, `pm2 startup` + `pm2 save`, `loginctl enable-linger`, `claude auth login` and trust each project dir, `deploy.sh` in each repo, dedicated `deploy` user and key. Independently valuable: fixes the laptop-shutdown problem before any code is written.

**Phase 1. Read-only.** Next.js app, self-hosted, `tailscale serve`. Google OAuth + allowlist. Inventory schema, SSH pool with host-key pinning, on-demand polling with cache. One card per server: pm2 list, git branch / status / last 5 commits, Remote Control running/stopped. Unit tests for the command builder.

**Phase 2. Mutations.** pm2 restart by name, git fetch, Remote Control start / stop / reveal link. Passkey step-up. Audit log. Forced-command wrapper deployed to every server and the dashboard verified to still work through it.

**Phase 3. Deploys.** Branch picker from the allowlist, `deploy.sh`, SSE-streamed output.

**Phase 4. Logs.** Snapshot first, live tail second, redaction filter before either ships.

---

## 5. Stack

| Layer | Choice | Note |
|---|---|---|
| Framework | Next.js (App Router), TypeScript | self-hosted with `next start` under pm2 |
| SSH | `ssh2` | pooled, host keys pinned |
| Auth | Auth.js Google provider + email allowlist | login |
| Step-up | `@simplewebauthn/server` + `/browser` | passkey / Face ID before dangerous actions |
| Streaming | Server-Sent Events | no WebSockets |
| Config validation | `zod` | inventory schema |
| Audit | JSONL file | no database |
| Client | PWA via `app/manifest.ts` + service worker | home-screen install |
| Network | Tailscale (free Personal plan) | ACLs mandatory, `tailscale serve` for HTTPS |
| Process mgmt | pm2 | already in use |

---

## 6. Open questions

- Which box hosts the dashboard? A dedicated small VPS is cleaner than co-locating on an app server.
- First inventory: which servers and projects, and are any work-owned?
- Push notification on deploy completion or Remote Control going offline, or is polling enough?
- Does PM2 Plus already cover the status half? If so, this project narrows to git, deploy, and Remote Control.
