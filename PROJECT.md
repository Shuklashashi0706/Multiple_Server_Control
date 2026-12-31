# Server Control Dashboard

A single, phone-first web dashboard for operating several remote development servers: pm2 process status and restarts, git state, deploys, and starting/stopping persistent Claude Code Remote Control sessions.

Status: built and running at `https://srvr-a-65-109-28-34.taild1eed0.ts.net`. All five phases are done: read-only status, mutations with Face ID, deploys, logs, and a UI built around a server list, per-server pages and a curated project registry. Later additions are listed in `PHASES.md`.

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
- No interactive terminal. There is a one-shot *Run a command* panel instead. See section 3.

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
- The dashboard has no public URL. `tailscale serve` exposes it on `srvr-a-65-109-28-34.taild1eed0.ts.net` with a valid HTTPS certificate, which the PWA needs for its service worker.
- ACLs restrict the dashboard host to port 22 on the servers, and the phone to port 443 on the dashboard host, and nothing else.

### Inventory — a runtime registry

`DATA_DIR/inventory.json`, validated with zod, **read at runtime**: adding a server or a project needs no
rebuild and no redeploy. `servers.config.ts` only seeds the file on first boot.

Servers are added by hand. Projects are added and removed from the phone: *Add or remove folders* on a server page
searches the git folders that server's wrapper allows (`list-folders`, up to three levels below its roots).
Removing one only takes it off the list. A project added this way can deploy only the branches the installed
wrapper already allows for that folder, which is normally none. A new folder directly under `/root` still has to be added by hand,
because the wrapper permits those by exact path.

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
listed here **and** `npm run wrappers` has been re-run and the wrapper reinstalled on that server. Generate from the
live registry on the dashboard host, not a stale local copy (`SETUP.md` C5).

### Session names

Names match the VS Code session list: a name you gave (`custom-title`), else Claude's own (`ai-title`), else the first
prompt. *rename* on the project page (`claude-rename`) appends the same `custom-title` record VS Code writes.

### Session groups

VS Code keeps session groups on the laptop, in the extension's private storage. `tools/vscode-groups.mjs --watch` runs
there as a scheduled task and keeps both sides in step over SSH:

- VS Code → dashboard: the groups are copied to `DATA_DIR/session-groups.json` on every change.
- Dashboard → VS Code: changes made on the phone are queued in `DATA_DIR/group-edits.json` and shown at once. The helper
  applies them only while VS Code is completely closed, because VS Code holds this storage in memory and would overwrite
  them. It backs the storage file up first (the last 5 are kept) and changes only the `sessionGroups` entries.

Changes are queued as single edits (create, rename, delete, move), not as a whole list, so they are added to whatever VS Code
has by then. Both sides apply them with the same code, `tools/group-edits.mjs`. An extension update can change the storage;
the helper then stops and says so in `%LOCALAPPDATA%\server-control\groups.log`. After changing either file in `tools/`, copy both
to that folder and restart the task.

### Shared files

Servers cannot reach each other and still cannot: every copy goes server → dashboard → server over the SSH connections the dashboard already has.

- **Repo to repo** is the main use: *Copy a file to another repo* picks a file or folder (newest first), then a folder in another repo. The copy held on the dashboard is deleted once the other server has it. Originals are never moved or deleted.
- **Shared files** are kept for 7 days in `SHARE_DIR` on srv-a: 5 GB per item, 50 GB in total, and never less than 20 GB of free disk.
- **`share put|list|get|delete`** on a server does the same from a terminal or a Claude session. It leaves a request on that server; the dashboard keeps one `share-wait` channel open per server and answers it. From the command line a server deletes only what it shared.
- A copy appears at the destination complete and checked (SHA-256), or not at all. An existing name is never overwritten without asking.
- Left out on purpose: `.env` and key files, `.git`, `node_modules`, virtual environments, `.next`, and links.

### Navigation

Three levels plus one cross-server list, each costing only what its screen shows:

| Screen | Cost |
|---|---|
| `/` — one row per server: name and public IP | registry only, no network |
| `/s/<server>` — Processes and Projects, each collapsed | 1 SSH call on opening Processes, 2 per project on opening Projects |
| `/s/<server>/<project>` — git, branches, commits, Claude sessions, deploy, logs | 7 calls |
| `/claude` — every running Claude session on every server, with Link and Stop | 1 call per registered project |

Open sections poll every 15–30 s while the tab is visible, pause when the phone locks, and refresh immediately
on unlock. Every screen also has an explicit *refresh now*.

### Features

**Status (read-only):**

- pm2: `pm2 jlist` → name, id, state, uptime, restarts, memory, CPU.
- git per project: `git -C <dir> status --porcelain=v2 --branch` (branch, ahead/behind, dirty count) and `git -C <dir> log -5 --format='%H%x1f%h%x1f%an%x1f%at%x1f%s'` (last 5 commits).
- Remote Control per project: `tmux has-session -t <tmux>` → running / stopped. The link is fetched separately, behind Face ID.
- Claude sessions per project: Claude Code keeps one transcript per session at `~/.claude/projects/<project dir with non-alphanumerics → "-">/<session-id>.jsonl`; there is no CLI to list them. `server/claude-sessions.mjs` reads that directory and returns the newest 20 as JSON: id, title (Claude's summary if present, else the first prompt), last active, git branch, turn count. Shown as a list on the project page.

Polling is on demand from the client every 15–30 s, so a closed phone generates no traffic. The process list also has a 10 s server-side cache.

**pm2 restart.** `pm2 restart <name>` where `<name>` must appear in the live `pm2 jlist`, checked by the wrapper; it does not have to belong to a registered project. Processes that share a name all restart together, and the dashboard says so first. A project page lists only processes running from that folder; if there are none, there is nothing to restart and the page says that. The numeric id is displayed for reference but never accepted as input: ids are reassigned after `pm2 delete` / `pm2 resurrect`, and an integer from the client is unvalidated input.

**git fetch, pull, checkout.** Each is an explicit button; none runs on a poll. Pull is `--no-rebase --ff-only`: local edits are kept, and git refuses if an incoming commit touches an edited file. Checkout accepts only a branch that already exists locally or on origin. Neither installs, builds or restarts anything, but both need Face ID because they change the code the next restart will run. The ahead/behind counts are only as fresh as the last fetch, so a pull can bring in commits the count did not show.

Network git commands that fail for lack of HTTPS credentials are retried once over SSH, for that command only. A global `url.insteadOf` would affect other developers on these shared servers.

**Claude Code Remote Control.** Verified against the official docs (`code.claude.com/docs/en/remote-control`):

- Server mode: `claude remote-control`. There is no JSON output mode, so the link is parsed from the output with a regex.
- Stop: Ctrl-C. If the process dies, the session goes offline; hence tmux.
- Prerequisites on each server: `claude auth login` with a Pro/Max/Team subscription (API keys are not supported); each project dir trusted once interactively; the telemetry-disabling env vars must not be set.
- Permission prompts are forwarded to the phone and can be approved there. Server mode exits after roughly 10 minutes of network outage.

Three ways to start, chosen on the project page:

```
New       claude remote-control --spawn=same-dir --name <project>
Latest    claude --resume <newest session-id in that directory> --remote-control
Specific  claude --resume <session-id> --remote-control
```

- *Latest* is resolved by the wrapper from the newest transcript. `--continue` does not work here: it cannot be combined with `--spawn`, and on its own it reports no recent session even when transcripts exist.
- `--spawn=same-dir` answers a one-time "spawn mode" question newer versions ask in server mode; without it the process waits at that prompt forever.
- Server mode prints an **environment** link, `https://claude.ai/code?environment=env_<24 chars>`, from which the app spawns sessions; a resumed session prints a **session** link, `https://claude.ai/code/session_<24 chars>`. The wrapper matches both with bounded lengths because the TUI can print text right after the URL.
- Two prompts would otherwise block a start: the one-time "Enable Remote Control? (y/n)", and "Resume from summary" on large sessions. `server/rc-prompt-answer.sh` runs detached and answers both (`y`, and Enter for the recommended default).
- Remote Control refuses untrusted directories; every project dir must be trusted once (`claude` in the dir, or `hasTrustDialogAccepted` in `~/.claude.json`).

- A link opens only for the Claude account that created it. The project page shows which account the server uses, and **switch** logs it in to another one from the phone (`claude auth login` in tmux, code pasted back, Face ID required). The home page lists servers that are signed out. On an iPhone the sign-in page opens in Brave itself, where the Claude account is already signed in, not in a view inside this app. A sign-in lasts about 30 days and using Claude does not extend it.
- Signing in to a different account stops the sessions running on that server, so the login sheet warns first. The project page also warns when the sign-in has ended or ends within 7 days (Claude Code 2.1.318+).
- A **New** session is started again after 30 seconds if Claude exits with 4 (gave up, e.g. about 10 minutes without network) or 69 (could not register), but only once it has run for a minute (exit codes need 2.1.325+). Resumed sessions are not restarted.
- Start refuses an untrusted directory straight away. Newer versions would otherwise wait at a trust question nobody sees.
- If no link appears, the dashboard shows Claude's own refusal, or else what the session printed. It never guesses a cause.

Dashboard flow, all arguments from the inventory except the session id, which the wrapper checks is a UUID *and* an existing transcript of that project:

```
Start   tmux new-session -d -s <tmux> -c <dir> "<one of the three above>"
        tmux pipe-pane -t <tmux> -o "head -c 20000000 >> ~/.rc/<tmux>.log"     # record the pane, up to 20 MB
Link    tmux capture-pane, else the last or first 1 MB of the log; match either link form
Status  tmux has-session -t <tmux>
Stop    tmux send-keys -t <tmux> C-c ; sleep 2 ; tmux kill-session -t <tmux>
```

`pipe-pane` rather than `| tee`: a pipe on stdout would make Claude think it has no terminal and break interactive resume.

The link is a bearer credential to an agent with shell access on the server. It is hidden behind a tap, revealed only after passkey step-up, and every start / stop / reveal is audited.

**Deploys.** Branch picker from the allowlist, streamed output, one deploy per project at a time. Runs the repo's `deploy.sh <branch>` if it has one; otherwise a code-only deploy (fetch, checkout, `pull --ff-only`, restart every pm2 process running from that directory) with no install or build. Jobs are held in memory, so restarting the dashboard loses a running job's status and output; the audit log remains.

**Logs.** `pm2 logs <name> --lines 100 --nostream` snapshot, then live tail. Redaction filter on the dashboard host before anything reaches the browser.

### Server-side conventions

Each server keeps a predictable shape:

- **tmux** with a fixed session name per project.
- **pm2 startup + pm2 save** so processes survive reboots.
- **`loginctl enable-linger $USER`** so user processes persist without an active login.
- **`claude auth login`** done once, and each project directory trusted once.
- **`deploy.sh` in repos that need an install or build step** (template: `server/deploy.sh.example`), so per-project build steps are versioned with the code and the dashboard only picks a branch.
- **`deploy-wrapper`** as the SSH forced command (section 3).

### Streaming: SSE, not WebSockets

Deploy output and log tail are one-directional server → client. Server-Sent Events are a plain HTTP response: same-origin rules apply, Next.js middleware and auth run on them, and the whole WebSocket-hijacking problem class is gone. A Next.js Route Handler returning a `ReadableStream` is enough.

### Client

Next.js App Router, installed as a PWA on the iOS home screen via `app/manifest.ts` and a small hand-written service worker. Reached at `https://srvr-a-65-109-28-34.taild1eed0.ts.net` with the Tailscale app on.

**Reference device: iPhone 15** (393 × 852 CSS px, Dynamic Island, home indicator). The layout is designed at that size first and widened for a laptop second.

- Viewport `width=device-width, initial-scale=1, viewport-fit=cover`; padding uses `env(safe-area-inset-top/bottom)` so content clears the island and the home indicator in standalone mode.
- Manifest `display: "standalone"`, `apple-mobile-web-app-capable`, 180 px apple-touch-icon, `theme-color` for light and dark. iOS installs PWAs over HTTPS only; `tailscale serve` provides it.
- Touch targets at least 44 × 44 pt. Nothing is hover-only.
- One column. Each server, process and branch is a single tappable line; details and actions that do not fit open in a bottom sheet.
- Confirmation and passkey prompts are bottom sheets.
- Inputs at 16 px minimum so Safari does not auto-zoom; tabular figures for uptime, memory, restart counts.
- Reduced motion and dark mode from system settings. Deploy output and log tail scroll inside their own panel; the body never scrolls sideways.
- Service worker caches the app shell only, never API data, so a stale status can never be mistaken for a live one. Off the tailnet, the app says so.

---

## 3. Security

### The governing fact

This is a web app whose purpose is executing commands on servers. **Every ordinary web vulnerability upgrades to remote code execution.**

Design target: **no single failure is catastrophic.** If authentication were bypassed tomorrow, the attacker should get a status page and a few allowlisted buttons, not a shell on every box. *Run a command* gives this up on the servers where it is turned on.

### Layers

1. **Tailscale.** The dashboard has no public address. An attacker must first be on the tailnet.
2. **Google OAuth** via Auth.js, with a server-side email allowlist (default SSO behaviour permits anyone with a Google account) and `aud` verification. Short session lifetime.
3. **Passkey step-up** (WebAuthn, Face ID) before: production restarts, git pull and checkout, deploys, starting or stopping a Claude session, revealing its link, logging a server in to Claude, and running a command. It is asked once per sign-in and then remembered for up to 12 hours, in a signed cookie that signing out invalidates; enrolling another passkey always asks. The cost of fewer prompts is that anyone holding the unlocked, signed-in phone can act without Face ID in that time. `git fetch` and reading logs do not need it. Bound to the dashboard's domain, so it cannot be phished onto a lookalike site.
4. **Registry lookup** on the dashboard: project directories come from the registry, never from a request. Process names, branches and session ids must match strict patterns with no spaces or shell characters.
5. **Forced-command wrapper on each server.** `authorized_keys` entry:
   `command="/usr/local/bin/deploy-wrapper",no-port-forwarding,no-agent-forwarding,no-pty,no-X11-forwarding ssh-ed25519 AAAA...`
   The wrapper reads `$SSH_ORIGINAL_COMMAND`, accepts only its own fixed verbs, re-checks every argument, and rejects anything else. A fully compromised dashboard still cannot run arbitrary commands, except on servers where *Run a command* is turned on (below).
6. **Audit log.** Every mutation, link reveal and log read: who, what, which server, when. Append-only JSONL.

**Known limit: everything runs as root.** pm2 runs as root on these servers, so the dashboard key logs in as root too. A separate `deploy` user was planned but not done, because pm2 would have to move to it. The wrapper is therefore the control that matters most.

### Threats and controls

**Command injection.** Layers 4 and 5. Two independent allowlists, one on each side of the SSH connection.

**CSRF.** Auth.js session cookie is `SameSite=Lax`; mutation endpoints additionally require a header the browser does not attach cross-site. SSE endpoints are read-only.

**SSH key blast radius.** Dedicated ed25519 key for this purpose only, loaded from a file with `0600` permissions, never from an env var. No agent forwarding. Host key fingerprints pinned in the inventory via `ssh2`'s `hostVerifier` (hash the raw key with SHA-256 and compare). Forced command limits what the key can do even if stolen.

**Supply chain, on deploy.** `npm ci` runs `postinstall` from whichever branch was checked out; the branch allowlist is doing real work. `--ignore-scripts` where the project tolerates it; committed lockfile always.

**Supply chain, in the dashboard.** Minimal dependencies: `next`, `react`, `ssh2`, `next-auth`, `@simplewebauthn/*`, `zod`. Lockfile committed, periodic `npm audit`.

**Remote Control link leakage.** The link is a credential. Never logged, never in the URL bar, shown only after step-up, opened or copied from the link sheet.

**Prompt injection via Claude Code.** Claude runs unattended on the server with filesystem access. Permission prompts stay on; they are forwarded to the phone. Be deliberate about running it on production with write access to deploy paths.

**Tailscale default ACL.** Default policy is allow-all between devices. Explicit ACL: dashboard host → servers on 22 only; phone and laptop → dashboard host on 443 only. Key expiry enabled so a lost phone drops off.

**Secrets in log output.** Redaction filter for obvious patterns (`KEY=`, `TOKEN=`, `postgres://`, `mongodb+srv://`, JWT shapes) before logs leave the dashboard host.

**Device compromise.** Short sessions, passkey step-up on anything that matters.

### Running commands

*Run a command* on the server and project pages runs pasted text with bash on that server, for steps Claude hands back to you. It streams output, can be stopped, and ends after 15 minutes. It cannot answer prompts, so interactive programs still need SSH; the forced command keeps `no-pty`.

**This weakens the wrapper.** Where it is on, whoever controls the dashboard or its key can run anything as root on that server, and neither the directory nor the deploy limit holds. It is therefore off unless `/etc/server-control/allow-run` exists on the server; remove that file to turn it off. Commands are audited with obvious secrets masked, but output is not masked.

### Copying files

**This also widens what the dashboard key can do**, on every server where `/usr/local/bin/share` is installed, even with *Run a command* off: it can read, add and (after asking) replace files inside the project directories the wrapper allows. `server/share.py` resolves links and refuses anything that leads outside the project, git's own files, and files that look like keys or passwords. Replacing code in a repo changes what the next restart runs, so every change needs Face ID and is audited. Delete `/usr/local/bin/share` on a server to turn it off there.

Anything in the shared files can be read by every connected server.

### Organisational check

If any of these are an employer's or client's servers, a personal tool holding deploy access to production is something their security team wants to know about. Confirm before this becomes load-bearing.

---

## 4. Stack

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

## 5. Open questions

- Push notification on deploy completion or Remote Control going offline, or is polling enough?
