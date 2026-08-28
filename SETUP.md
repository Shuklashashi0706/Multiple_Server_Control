# Setup — everything done by hand before and during the build

Companion to `PROJECT.md` (design) and `PHASES.md` (work split). Order matters: A → B → C → D. Placeholders: `<tailnet>` is your tailnet name: `taild1eed0` (so the dashboard is `https://srvr-a-65-109-28-34.taild1eed0.ts.net`); `<user>` is the Linux user that already runs pm2 on a server.

---

## A. Tailscale

**A1. Account.** Go to https://login.tailscale.com/start and sign in (Google is fine). You land on the Personal plan: free, 6 users, unlimited devices. Note the tailnet name on the **DNS** page.

**A2. DNS settings** (admin console → DNS):
- MagicDNS: on (default for new tailnets).
- HTTPS Certificates: **Enable**. Needed for `tailscale serve` and for iOS to install the PWA.

**A3. Install on every server**, as a user with sudo:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
# prints a login URL; open it, approve the machine
tailscale ip -4          # its tailnet IP
tailscale status         # should list your other devices once they join
```

**A4. Install on your phone and laptop.** iOS: App Store → Tailscale → sign in → toggle on. Laptop: https://tailscale.com/download. Both will appear in Machines.

**A5. Machine names.** Yours are `srvr-a-65-109-28-34` (dashboard host) and `srvr-b-85-10-205-94`. The inventory `host` field is `<machine name>.<tailnet>.ts.net`; the short `id` in the dashboard cards can be anything (`srv-a`, `srv-b`).

**A6. Disable key expiry on servers** (Machines → ⋯ → Disable key expiry). Otherwise they drop off the tailnet after 180 days. Leave expiry **on** for the phone and laptop: a lost device should fall off.

**A7. Access policy.** Access Controls → replace the policy with `server/tailscale-acl.hujson` → Save. Then tag the machines (Machines → ⋯ → Edit ACL tags): every app server gets `tag:server`; **the dashboard host (`srvr-a-65-109-28-34`) gets both `tag:server` and `tag:dashboard`.** Phone and laptop stay untagged. The `tests` block in the file fails the save if the rules don't do what they claim.

**A8. (Optional — skipped for now.) Close public SSH.** Decided 2026-08-27 to keep port 22 public because other developers use these servers. The dashboard is still tailnet-only; only the extra lock on SSH itself is forgone, which makes the forced command in C6 the control that matters. Steps kept for reference if that changes.

Prove tailnet SSH works before closing public SSH. From the laptop (Tailscale on):

```bash
ssh <user>@srvr-b-85-10-205-94.<tailnet>.ts.net
```

Only once that works, on each server, restrict sshd to the tailnet. Do it in a session that is *already* connected over Tailscale:

```bash
# ufw: allow SSH only on the tailscale interface
sudo ufw allow in on tailscale0 to any port 22 proto tcp
sudo ufw delete allow 22/tcp      # or: sudo ufw delete allow OpenSSH
sudo ufw status
```

If the server sits behind a cloud firewall / security group (AWS, GCP, DigitalOcean, Hetzner), remove the public port-22 rule there too. Keep your current session open and test a *new* connection over Tailscale before you log out.

**A9. Expose the dashboard** — done later, on the dashboard host (`srvr-a-65-109-28-34`) only, once the app runs on port 3000:

```bash
sudo tailscale serve --bg 3000
tailscale serve status      # https://srvr-a-65-109-28-34.<tailnet>.ts.net -> http://127.0.0.1:3000
```

`serve` is tailnet-only. Never use `tailscale funnel`; that would make it public.

---

## B. Google OAuth credentials

**B1.** https://console.cloud.google.com → project picker → **New project** → name `server-control` → Create → select it.

**B2.** Left menu → **Google Auth Platform** (older UI: *APIs & Services → OAuth consent screen*):
- **Branding**: app name `Server Control`, user support email = your address, developer contact = your address. Save.
- **Audience**: if `nfthing.com` is a Google Workspace domain, choose **Internal** — only accounts in your org can even reach the consent screen, and there is no "testing mode" expiry. If it is not Workspace, choose **External**, leave it in *Testing*, and add `kushal@nfthing.com` as a test user. (External-in-testing works fine for one person; you simply re-consent every 7 days.)
- Scopes: none to add. `openid email profile` are default.

**B3.** **Clients** → Create client → Application type **Web application** → name `dashboard`:
- Authorized JavaScript origins:
  `https://srvr-a-65-109-28-34.<tailnet>.ts.net`
  `http://localhost:3000`
- Authorized redirect URIs:
  `https://srvr-a-65-109-28-34.<tailnet>.ts.net/api/auth/callback/google`
  `http://localhost:3000/api/auth/callback/google`

Create → copy **Client ID** and **Client secret** into `.env.local` as `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`.

Note: Google's login pages are on the public internet; the phone reaches them normally, then gets redirected back to the tailnet URL. That works as long as the phone's Tailscale toggle is on.

**B4. Passkeys need no external account.** WebAuthn is built into iOS. The first time you open the dashboard on the phone you register a passkey (Face ID → stored in iCloud Keychain). Its public key is stored by the app in `DATA_DIR/passkeys.json`. The RP ID is the dashboard hostname, which is why the hostname must be settled before this step.

---

## C. Every server (`srvr-a-65-109-28-34`, `srvr-b-85-10-205-94`)

On both of these servers the pm2 user is **root**, so `<user>` = `root` throughout. srvr-a has node/pm2/claude under nvm (the wrapper sources it); srvr-b has apt node 18 and claude at `/usr/local/bin`.

Log in as `<user>`, the account that already runs pm2. That account is the one the dashboard will use; the SSH key's forced command is the restriction, not a separate user. (Creating a separate `deploy` user would mean moving pm2 to it. Not worth it now. If `<user>` has passwordless sudo, consider `sudo passwd <user>` + removing `NOPASSWD` so a stolen key that somehow escaped the wrapper still couldn't escalate silently.)

**C1. pm2 survives reboots**

```bash
pm2 startup            # prints a sudo command; run it
pm2 save
loginctl enable-linger $USER
```

**C2. tmux** — `sudo apt install -y tmux`.

**C3. Claude Code**

```bash
curl -fsSL https://claude.ai/install.sh | bash     # or: npm i -g @anthropic-ai/claude-code
claude auth login                                   # sign in with the claude.ai account that has Pro/Max/Team
cd /srv/api && claude                               # accept the workspace-trust dialog, then /exit
# repeat the cd + claude + trust for every project directory
claude remote-control --name test                   # should print https://claude.ai/code/... ; Ctrl-C to stop
ls ~/.claude/projects/                              # one folder per project dir, e.g. -srv-api
claude --resume <a-session-id-from-that-folder> --remote-control   # resumes a past session with Remote Control; /exit
```

The last line is the "Resume with Remote Control" path the dashboard uses; confirm it shows the session link once, so we know it works on this Claude Code version before Phase 2.

Make sure `DISABLE_TELEMETRY`, `DO_NOT_TRACK`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DISABLE_GROWTHBOOK` are **not** set in the environment — Remote Control refuses to start with them.

**C3b. Git must work without a terminal.** The wrapper runs `git fetch` / `pull` with no TTY, so a repo whose remote is `https://github.com/…` with no credential helper fails with *"could not read Username"*. Fix per repo, for repos the server's SSH key (`ssh -T git@github.com` → `Hi ShashiNFThing!`) can read:

```bash
git -C /path/to/repo remote set-url origin git@github.com:NFThing/<repo>.git
git -C /path/to/repo fetch --all --prune      # must succeed
```

Done 2026-08-28 for: srvr-a `img_eval_ai_agent` (the other four were SSH already); srvr-b `pulse_dashboard`, `membrane_dm_dashboard`, `women_growth_dashboard`. **The other 16 srvr-b repos return "Repository not found" for the `ShashiNFThing` key** — that GitHub account has no access to them, so Fetch and Deploy fail for those until either (a) that account (or a machine user whose key is on the server) is given read access in the NFThing org, or (b) a fine-grained PAT with read access is stored on the server with `git config --global credential.helper store`. Do **not** use a global `url.insteadOf` rewrite: it silently breaks other developers' HTTPS pulls on repos the key cannot read.

**C4. deploy.sh in each repo — optional.** Without it the wrapper does a *code-only* deploy: `git fetch --all --prune`, `git checkout <branch>`, `git pull --ff-only`, `pm2 restart <name>`. That is enough for apps that run from source (Python, plain Node). Apps that need `npm ci` / `npm run build` (Next.js, Vite) need a `deploy.sh` committed at the repo root — copy `server/deploy.sh.example`, adjust, `chmod +x`. Example:

```bash
#!/bin/bash
set -euo pipefail
git fetch --all
git checkout "$1"
git pull
npm ci                      # add --ignore-scripts if no dependency needs a build step
npm run build
pm2 reload ecosystem.config.js
```

`chmod +x deploy.sh`.

**C5. The wrapper**

```bash
# on your laptop
scp server/deploy-wrapper.sh server/claude-sessions.mjs <user>@srvr-b-85-10-205-94.<tailnet>.ts.net:/tmp/
# on the server
sudo install -m 755 /tmp/deploy-wrapper.sh /usr/local/bin/deploy-wrapper
sudo install -m 644 /tmp/claude-sessions.mjs /usr/local/bin/claude-sessions.mjs
nano /usr/local/bin/deploy-wrapper     # edit the four inventory lines at the top for THIS server
node /usr/local/bin/claude-sessions.mjs /srv/api   # sanity check: JSON list of that project's sessions
```

Verbs the wrapper accepts: `host-info`, `pm2-list`, `pm2-restart <process>`, `pm2-logs <process>`, `pm2-tail <process>`, `git-status <dir>`, `git-log <dir>`, `git-branches <dir>`, `git-fetch <dir>`, `claude-sessions <dir>`, `rc-status|rc-link|rc-stop <dir>`, `rc-start <dir> [new|latest|<session-id>]`, `deploy-branches <dir>`, `deploy <dir> <branch>`.

Two independent limits, neither of which the dashboard can change: `<dir>` must sit under the wrapper's hardcoded `ALLOWED_ROOTS` (`/root/home`, `/root/dashboards`, `/root/projects`, `/srv`, `/opt`, `/home` — note this excludes `/root` itself, so `~/.ssh` and `~/.claude` are unreachable), and `<process>` must appear in the live `pm2 jlist`. `deploy` additionally requires the directory and branch to be in the generated `DEPLOY_BRANCHES` table — regenerate with `npm run wrappers` and reinstall by hand, so a project can never become deployable from the phone.

**C6. Authorize the dashboard key** (key is generated in D1 — come back here after that):

```bash
echo 'command="/usr/local/bin/deploy-wrapper",no-port-forwarding,no-agent-forwarding,no-pty,no-X11-forwarding ssh-ed25519 AAAA...rest-of-dashboard_deploy.pub dashboard' >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
```

**C7. Record the host key fingerprint** for the inventory:

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub     # -> SHA256:xxxx
```

**C8. Test through the wrapper** from the dashboard host (srvr-a):

```bash
ssh -i ~/.ssh/dashboard_deploy <user>@srvr-b-85-10-205-94.<tailnet>.ts.net pm2-list        # JSON
ssh -i ~/.ssh/dashboard_deploy <user>@srvr-b-85-10-205-94.<tailnet>.ts.net git-status api  # porcelain
ssh -i ~/.ssh/dashboard_deploy <user>@srvr-b-85-10-205-94.<tailnet>.ts.net whoami          # "denied"
cat ~/.dashboard-audit.log                                                   # on srv-a: the DENY line
```

---

## D. Dashboard host extras (`srvr-a-65-109-28-34`)

**D1. Dedicated key**

```bash
ssh-keygen -t ed25519 -f ~/.ssh/dashboard_deploy -N "" -C dashboard
chmod 600 ~/.ssh/dashboard_deploy
cat ~/.ssh/dashboard_deploy.pub      # -> paste into C6 on every server, including the dashboard host itself
```

**D2. Node 22** — `node -v` must be ≥ 20. If using nvm: `nvm install 22 && nvm alias default 22`.

**D3. App directory**

```bash
git clone <repo> ~/server-control && cd ~/server-control
cp .env.example .env.local && nano .env.local       # fill in A/B values
mkdir -p data
npm ci && npm run build
pm2 start npm --name dashboard -- start
pm2 save
sudo tailscale serve --bg 3000
```

**D4. On the phone:** Tailscale on → Safari → `https://srvr-a-65-109-28-34.<tailnet>.ts.net` → sign in with Google → Share → **Add to Home Screen**. Open from the icon; register the passkey when prompted.

---

## E. Laptop (development)

Tailscale on, so `npm run dev` on the laptop can SSH to the servers directly (the ACL allows member → server:22). Use the commented "local development" block in `.env.example`. The Google client already allows `http://localhost:3000`. The same `~/.ssh/dashboard_deploy` private key is copied to the laptop **only if** you want to run the real SSH path locally; otherwise Phase 1 ships a fake SSH transport for UI work.

---

## Checklist

- [ ] A1–A2 Tailscale account, HTTPS certificates enabled
- [ ] A3–A6 all servers + phone + laptop on the tailnet, named, server key expiry disabled
- [x] A7 done 2026-08-27: policy saved; `srvr-a-65-109-28-34` tagged `server`+`dashboard` (dashboard host), `srvr-b-85-10-205-94` tagged `server`; SSH over tailnet verified from PC
- [ ] ~~A8 public SSH closed~~ — intentionally skipped (shared servers)
- [ ] B1–B3 Google client created, redirect URIs set, ID/secret in `.env.local`
- [x] C1 pm2 startup/save + linger on both servers (srvr-b done 2026-08-27; srvr-a already had it)
- [x] C3 Claude Code logged in on both (2.1.247 via nvm on srvr-a, 2.1.241 on srvr-b); all 29 project dirs trusted; `remote-control`, `--continue` and `--resume … --remote-control` verified through the wrapper 2026-08-27
- [x] C5–C8 wrappers generated from `servers.config.ts` (`npm run wrappers`) and installed on both; key authorized (append-only, backups at `~/.ssh/authorized_keys.bak-dashboard`); fingerprints in `servers.config.ts`; `whoami`, unknown project, bad branch and bad session id all denied
- [x] D1 key `/root/.ssh/dashboard_deploy` on srvr-a; srvr-a → srvr-b over the tailnet verified
- [x] D1–D3 done 2026-08-27: app at `/root/server-control` on srvr-a, built with node 24 (nvm), `pm2 start ecosystem.config.cjs` (bound to 127.0.0.1:3000), `tailscale serve` → `https://srvr-a-65-109-28-34.taild1eed0.ts.net`. Updating (from the repo root on the laptop) — the `rm -rf` matters: tar never deletes files that were removed in the new version, and a stale route breaks the build:

```bash
tar --force-local --exclude=node_modules --exclude=.next --exclude=.git --exclude=.env.local --exclude=data \n  -czf - . | ssh root@srvr-a-65-109-28-34 '. ~/.nvm/nvm.sh; cd /root/server-control \n  && rm -rf src public scripts server test && tar -xzf - -C /root/server-control \n  && npm ci && npm run build && pm2 restart dashboard'
```
- [ ] D4 installed on the iPhone home screen, passkey registered
- [ ] Inventory sent to me: hostnames, which is production, per project dir / pm2 name / branches
