#!/usr/bin/env bash
#
# Waits for the cloud-session setup (.claude/hooks/session-start.sh) to
# finish, when it's still running. That hook runs in the background, so
# a command run early could find no node_modules, no lib/, or a Chromium
# still being unpacked, and its error would advise running an install
# or build alongside the hook's.
#
# Does nothing outside a cloud session, or once the setup has finished:
# there's no status file then, or it says `done`. Exits nonzero when the
# setup failed or was stopped, naming its log.
#
#   scripts/wait-session-setup.sh && pnpm run test:e2e

set -euo pipefail
# Keep in step with the hook's `state`.
state=/tmp/sm-session-start
limit=${SM_SETUP_WAIT_SECONDS:-600}

read_status() { cat "$state/status" 2>/dev/null || true; }

waited=0
while :; do
  read -r status pid <<< "$(read_status)" || true
  case "${status:-}" in
    ''|done) exit 0 ;;
    failed)
      echo "The session's setup failed, so dependencies, the build or Chromium may be missing. See its log: $state/log." >&2
      exit 1 ;;
    running)
      # A hook stopped by its timeout leaves `running` behind.
      if [[ -n "${pid:-}" ]] && ! kill -0 "$pid" 2>/dev/null; then
        echo "The session's setup stopped before it finished, so dependencies, the build or Chromium may be missing. See its log: $state/log." >&2
        exit 1
      fi
      if (( waited == 0 )); then
        echo "Waiting for the session's setup to finish installing dependencies and Chromium (its log: $state/log)" >&2
      fi
      if (( waited >= limit )); then
        echo "The session's setup is still running after ${limit}s. See its log: $state/log." >&2
        exit 1
      fi
      sleep 2; waited=$((waited + 2)) ;;
    *) exit 0 ;;
  esac
done
