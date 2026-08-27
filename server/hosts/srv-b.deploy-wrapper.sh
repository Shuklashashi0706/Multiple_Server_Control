#!/usr/bin/env bash
# deploy-wrapper — the ONLY thing the dashboard's SSH key is allowed to run.
#
# Install on every server (including the dashboard host itself):
#   sudo install -m 755 deploy-wrapper.sh /usr/local/bin/deploy-wrapper
# and in ~/.ssh/authorized_keys of the user that runs pm2:
#   command="/usr/local/bin/deploy-wrapper",no-port-forwarding,no-agent-forwarding,no-pty,no-X11-forwarding ssh-ed25519 AAAA... dashboard
#
# Protocol (what the dashboard sends as the SSH command):
#   pm2-list                  -> pm2 jlist
#   git-status  <project>     -> git status --porcelain=v2 --branch
#   git-log     <project>     -> last 5 commits, fields separated by \x1f
#   git-fetch   <project>     -> git fetch --all --prune
#   pm2-restart <project>     -> pm2 restart <pm2 name>
#   pm2-logs    <project>     -> pm2 logs <pm2 name> --lines 100 --nostream --raw
#   pm2-tail    <project>     -> pm2 logs <pm2 name> --lines 0 --raw, live, max 10 minutes
#   claude-sessions <project> -> JSON list of Claude Code sessions for the project dir
#   rc-status   <project>     -> "running" | "stopped"
#   rc-start    <project> [new|latest|<session-uuid>]
#                             -> start Claude Remote Control in tmux: a new session (default),
#                                the most recent one (--continue), or a specific past session (--resume)
#   rc-link     <project>     -> print the claude.ai/code/<id> URL
#   rc-stop     <project>     -> Ctrl-C + kill tmux session
#   deploy      <project> <branch> -> ./deploy.sh <branch> in the project dir
# Anything else is denied and logged. <project> must be a key below.
# Requires /usr/local/bin/claude-sessions.mjs alongside this script.
set -euo pipefail

# ---------- per-server inventory: GENERATED for srv-b (srvr-b-85-10-205-94.taild1eed0.ts.net) by scripts/gen-wrappers.mjs ----------
declare -A PROJECT_DIR=( [dashboard-hub]='/root/dashboards/dashboard_hub' [analytics-backend]='/root/dashboards/Analytics_dashboard/backend' [analytics-frontend]='/root/dashboards/Analytics_dashboard/frontend' [device-info-backend]='/root/dashboards/device_info_dashboard/backend' [device-info-frontend]='/root/dashboards/device_info_dashboard/frontend' [users-verification-backend]='/root/dashboards/users_verification_dashboard/backend' [users-verification-frontend]='/root/dashboards/users_verification_dashboard/frontend' [women-info-backend]='/root/dashboards/women_info_dashboard/backend' [women-info-frontend]='/root/dashboards/women_info_dashboard/frontend' [posts-distribution-dashboard]='/root/dashboards/posts_distribution_dashboard' [user-tier-dashboard]='/root/dashboards/user_tier_dashboard' [nfthing-dashboard]='/root/dashboards/verified_users_dashboard' [videos-dashboard]='/root/dashboards/videos_dashboard' [women-acquisition-dashboard]='/root/dashboards/women_acquisition_dashboard' [women-growth-dashboard]='/root/dashboards/women_growth_dashboard' [payments-dashboard]='/root/dashboards/payments_dashboard' [payouts-dashboard]='/root/dashboards/withdrawal_dashboard' [membrane-dm-dashboard]='/root/dashboards/membrane_dm_dashboard' [engagement-events-dashboard]='/root/dashboards/engagement_events_dashboard' [notification-analytics-dashboard]='/root/dashboards/notification_analytics_dashboard' [referral-dashboard]='/root/dashboards/referral_dashboard' [pulse-dashboard]='/root/dashboards/pulse_dashboard' [pulse-junk]='/root/dashboards/pulse_dashboard' [ex]='/root/dashboards/pulse_dashboard' [feedagentdashboard]='/root/dashboards/feedagentdashboard' )
declare -A PM2_NAME=( [dashboard-hub]='dashboard-hub' [analytics-backend]='analytics-backend' [analytics-frontend]='analytics-frontend' [device-info-backend]='device-info-backend' [device-info-frontend]='device-info-frontend' [users-verification-backend]='users-verification-backend' [users-verification-frontend]='users-verification-frontend' [women-info-backend]='women-info-backend' [women-info-frontend]='women-info-frontend' [posts-distribution-dashboard]='posts-distribution-dashboard' [user-tier-dashboard]='user-tier-dashboard' [nfthing-dashboard]='nfthing-dashboard' [videos-dashboard]='videos-dashboard' [women-acquisition-dashboard]='women-acquisition-dashboard' [women-growth-dashboard]='women-growth-dashboard' [payments-dashboard]='payments-dashboard' [payouts-dashboard]='payouts-dashboard' [membrane-dm-dashboard]='membrane-dm-dashboard' [engagement-events-dashboard]='engagement-events-dashboard' [notification-analytics-dashboard]='notification-analytics-dashboard' [referral-dashboard]='referral-dashboard' [pulse-dashboard]='pulse-dashboard' [pulse-junk]='pulse-junk' [ex]='ex' [feedagentdashboard]='feedagentdashboard' )
declare -A TMUX=( [dashboard-hub]='claude-dashboard-hub' [analytics-backend]='claude-analytics-backend' [analytics-frontend]='claude-analytics-frontend' [device-info-backend]='claude-device-info-backend' [device-info-frontend]='claude-device-info-frontend' [users-verification-backend]='claude-users-verification-backend' [users-verification-frontend]='claude-users-verification-frontend' [women-info-backend]='claude-women-info-backend' [women-info-frontend]='claude-women-info-frontend' [posts-distribution-dashboard]='claude-posts-distribution-dashboard' [user-tier-dashboard]='claude-user-tier-dashboard' [nfthing-dashboard]='claude-nfthing-dashboard' [videos-dashboard]='claude-videos-dashboard' [women-acquisition-dashboard]='claude-women-acquisition-dashboard' [women-growth-dashboard]='claude-women-growth-dashboard' [payments-dashboard]='claude-payments-dashboard' [payouts-dashboard]='claude-payouts-dashboard' [membrane-dm-dashboard]='claude-membrane-dm-dashboard' [engagement-events-dashboard]='claude-engagement-events-dashboard' [notification-analytics-dashboard]='claude-notification-analytics-dashboard' [referral-dashboard]='claude-referral-dashboard' [pulse-dashboard]='claude-pulse-dashboard' [pulse-junk]='claude-pulse-junk' [ex]='claude-ex' [feedagentdashboard]='claude-feedagentdashboard' )
declare -A BRANCHES=( [dashboard-hub]='main' [analytics-backend]='main' [analytics-frontend]='main' [device-info-backend]='main' [device-info-frontend]='main' [users-verification-backend]='main' [users-verification-frontend]='main' [women-info-backend]='main' [women-info-frontend]='main' [posts-distribution-dashboard]='main' [user-tier-dashboard]='main' [nfthing-dashboard]='main' [videos-dashboard]='main' [women-acquisition-dashboard]='main' [women-growth-dashboard]='main' [payments-dashboard]='main' [payouts-dashboard]='main' [membrane-dm-dashboard]='main' [engagement-events-dashboard]='main' [notification-analytics-dashboard]='main' [referral-dashboard]='main' [pulse-dashboard]='main' [pulse-junk]='main' [ex]='main' [feedagentdashboard]='main' )
# ---------------------------------------------------------------------------

# Non-interactive SSH shells often lack nvm on PATH; load it if present.
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1 || true
export PATH="$HOME/.local/bin:/usr/local/bin:$PATH"

RC_LOG_DIR="$HOME/.rc"; mkdir -p "$RC_LOG_DIR"
AUDIT="$HOME/.dashboard-audit.log"
RAW="${SSH_ORIGINAL_COMMAND:-}"
SESSIONS_SCRIPT="/usr/local/bin/claude-sessions.mjs"
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'

# Claude Code keeps transcripts under ~/.claude/projects/<dir with non-alphanumerics -> "-">/
sessions_dir() { printf '%s/.claude/projects/%s' "$HOME" "$(printf '%s' "$1" | sed 's/[^A-Za-z0-9]/-/g')"; }
# Strip ANSI escapes so a URL printed by a TUI can still be grepped.
strip_ansi() { sed -E 's/\x1b\[[0-9;?]*[A-Za-z]//g; s/\x1b\][^\x07]*\x07//g'; }

deny() { printf '%s DENY %q\n' "$(date -Is)" "$RAW" >> "$AUDIT"; echo "denied" >&2; exit 1; }
ok()   { printf '%s OK   %q\n' "$(date -Is)" "$RAW" >> "$AUDIT"; }

read -r -a a <<< "$RAW"
n=${#a[@]}
verb="${a[0]:-}"; p="${a[1]:-}"; arg="${a[2]:-}"
(( n >= 1 && n <= 3 )) || deny
if (( n >= 2 )); then [[ -n "${PROJECT_DIR[$p]:-}" ]] || deny; fi

case "$verb" in
  pm2-list)
    (( n == 1 )) || deny
    exec pm2 jlist ;;

  git-status)
    (( n == 2 )) || deny
    exec git -C "${PROJECT_DIR[$p]}" status --porcelain=v2 --branch ;;

  git-log)
    (( n == 2 )) || deny
    exec git -C "${PROJECT_DIR[$p]}" log -5 --format='%H%x1f%h%x1f%an%x1f%at%x1f%s' ;;

  git-fetch)
    (( n == 2 )) || deny; ok
    exec git -C "${PROJECT_DIR[$p]}" fetch --all --prune ;;

  pm2-restart)
    (( n == 2 )) || deny; ok
    exec pm2 restart "${PM2_NAME[$p]}" ;;

  pm2-logs)
    (( n == 2 )) || deny
    exec pm2 logs "${PM2_NAME[$p]}" --lines 100 --nostream --raw ;;

  pm2-tail)
    # Live tail, new lines only; hard-capped at 10 minutes even if the dashboard forgets to close it.
    # pm2 logs is backgrounded and killed as soon as our stdin hits EOF, which is what happens the
    # instant the dashboard closes the SSH channel — a quiet log would otherwise never notice.
    (( n == 2 )) || deny; ok
    timeout 600 pm2 logs "${PM2_NAME[$p]}" --lines 0 --raw &
    child=$!
    trap 'kill "$child" 2>/dev/null' EXIT
    cat >/dev/null &
    waiter=$!
    wait -n "$child" "$waiter" 2>/dev/null
    kill "$child" "$waiter" 2>/dev/null
    wait "$child" 2>/dev/null
    exit 0 ;;

  claude-sessions)
    (( n == 2 )) || deny
    exec node "$SESSIONS_SCRIPT" "${PROJECT_DIR[$p]}" ;;

  rc-status)
    (( n == 2 )) || deny
    if tmux has-session -t "${TMUX[$p]}" 2>/dev/null; then echo running; else echo stopped; fi ;;

  rc-start)
    (( n == 2 || n == 3 )) || deny
    s="${TMUX[$p]}"; d="${PROJECT_DIR[$p]}"; mode="${arg:-new}"
    # --spawn=same-dir answers the one-time "spawn mode" question newer Claude Code versions ask
    # in server mode; without it the process would wait at that prompt forever.
    case "$mode" in
      new)    cmd="claude remote-control --spawn=same-dir --name '$p'" ;;
      latest) cmd="claude remote-control --spawn=same-dir --continue --name '$p'" ;;
      *)      [[ "$mode" =~ $UUID_RE ]] || deny
              [[ -f "$(sessions_dir "$d")/$mode.jsonl" ]] || deny     # must be a real session of THIS project
              cmd="claude --resume '$mode' --remote-control" ;;
    esac
    ok
    if tmux has-session -t "$s" 2>/dev/null; then echo running; exit 0; fi
    : > "$RC_LOG_DIR/$s.log"
    # Run claude on a real TTY inside tmux; record the pane with pipe-pane so interactive mode still works.
    # A wide pane keeps the URL on one line so it can be grepped.
    tmux new-session -d -x 300 -y 50 -s "$s" -c "$d" "$cmd"
    tmux pipe-pane -t "$s" -o "cat >> '$RC_LOG_DIR/$s.log'"
    if [[ "$mode" != new && "$mode" != latest ]]; then
      # Resuming a large session asks "Resume from summary / full / don't ask"; accept the
      # recommended default by pressing Enter once the prompt appears (up to 40 s), in the background.
      nohup bash -c "for i in \$(seq 1 20); do sleep 2; tmux capture-pane -p -t '$s' 2>/dev/null | grep -q 'Resume from summary' && { tmux send-keys -t '$s' Enter; exit 0; }; done" >/dev/null 2>&1 &
      disown
    fi
    echo started ;;

  rc-link)
    (( n == 2 )) || deny; ok
    s="${TMUX[$p]}"
    # Two link shapes exist: https://claude.ai/code/session_<24 chars> (resumed / interactive) and
    # https://claude.ai/code?environment=env_<24 chars> (server mode). The id length is bounded on
    # purpose: the TUI can print status text right after the URL with no separator.
    RE='https://claude\.ai/code(/session_[A-Za-z0-9]{24}|\?environment=env_[A-Za-z0-9]{24})'
    url="$(strip_ansi < "$RC_LOG_DIR/$s.log" 2>/dev/null | tr -d '\r' | grep -oE "$RE" | tail -1 || true)"
    if [[ -z "$url" ]] && tmux has-session -t "$s" 2>/dev/null; then
      url="$(tmux capture-pane -p -J -t "$s" -S -200 2>/dev/null | grep -oE "$RE" | tail -1 || true)"
    fi
    printf '%s\n' "$url" ;;

  rc-stop)
    (( n == 2 )) || deny; ok
    s="${TMUX[$p]}"
    tmux send-keys -t "$s" C-c 2>/dev/null || true
    sleep 2
    tmux kill-session -t "$s" 2>/dev/null || true
    echo stopped ;;

  deploy)
    (( n == 3 )) || deny
    for b in ${BRANCHES[$p]}; do
      if [[ "$b" == "$arg" ]]; then
        ok; d="${PROJECT_DIR[$p]}"; cd "$d"
        # A repo that ships its own deploy.sh owns its build steps.
        if [[ -x ./deploy.sh ]]; then exec ./deploy.sh "$arg"; fi
        # Otherwise: code-only deploy. No install, no build — add a deploy.sh for those.
        echo "== $p: no deploy.sh in $d — code-only deploy (fetch, checkout, pull --ff-only, pm2 restart)"
        run() { echo "+ $*"; "$@"; }
        run git fetch --all --prune
        run git checkout "$arg"
        run git pull --ff-only
        run pm2 restart "${PM2_NAME[$p]}"
        echo "== done: $(git rev-parse --short HEAD) on $(git branch --show-current)"
        exit 0
      fi
    done
    deny ;;

  *) deny ;;
esac
