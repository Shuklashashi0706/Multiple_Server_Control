#!/usr/bin/env bash
# Answers the one-time questions Claude Code asks when Remote Control starts, so a link actually
# appears instead of the session sitting at a prompt forever:
#
#   "Enable Remote Control? (y/n)"  -> y + Enter   (tapping Start in the dashboard is the consent)
#   "Resume from summary ..."       -> Enter       (the recommended default, when resuming)
#
# Installed as /usr/local/bin/rc-prompt-answer and launched by deploy-wrapper with setsid, so it
# outlives the SSH channel that started it. Exits as soon as a link appears, or after ~60 seconds.
#
#   usage: rc-prompt-answer <tmux-session-name>
set -uo pipefail

s="${1:-}"
[[ "$s" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || exit 1

for _ in $(seq 1 30); do
  sleep 2
  pane=$(tmux capture-pane -p -J -t "$s" 2>/dev/null) || exit 0   # session gone: nothing to answer

  # Stop only when a REAL link is on screen. Matching bare "claude.ai/code" is wrong: the consent
  # screen itself says "or visit claude.ai/code in a browser", so that exited before answering.
  case "$pane" in
    *"claude.ai/code?environment="*|*"claude.ai/code/session_"*) exit 0 ;;
  esac

  case "$pane" in
    *"Enable Remote Control? (y/n) y"*) : ;;                      # already answered
    *"Enable Remote Control?"*)
      tmux send-keys -l -t "$s" y
      tmux send-keys -t "$s" Enter
      ;;
  esac

  case "$pane" in
    *"Resume from summary"*) tmux send-keys -t "$s" Enter ;;
  esac
done
exit 0
