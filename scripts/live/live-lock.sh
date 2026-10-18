#!/bin/bash
# Serialises IDX live harness runs across agents. Usage: scripts/live/live-lock.sh <label> <command...>  (e.g. live-lock.sh sidebar pnpm live:sidebar)
# One run at a time on this Mac; waits as long as needed (no timeout), takes turns in arrival order, frees a lock whose owner died.
# This is the ONLY copy: do not copy it into /tmp (macOS deletes old files there). Lock and queue state is tiny and short-lived.
LOCK=/private/tmp/idx-live-lock
QUEUE=/private/tmp/idx-live-queue
mkdir -p "$QUEUE"
label="$1"; shift
ticket="$(date +%s%N)-$$"
touch "$QUEUE/$ticket"
cleanup() { rm -f "$QUEUE/$ticket"; [ -f "$LOCK/owner" ] && [ "$(cat "$LOCK/owner" 2>/dev/null | cut -d' ' -f1)" = "$$" ] && rm -rf "$LOCK"; }
trap cleanup EXIT INT TERM
echo "[live-lock] $label queued ($ticket)" >&2
while true; do
  first="$(ls "$QUEUE" | sort | head -1)"
  if [ "$first" = "$ticket" ]; then
    if mkdir "$LOCK" 2>/dev/null; then echo "$$ $label $(date +%H:%M:%S)" > "$LOCK/owner"; break; fi
    owner_pid="$(cut -d' ' -f1 "$LOCK/owner" 2>/dev/null)"
    if [ -n "$owner_pid" ] && ! kill -0 "$owner_pid" 2>/dev/null; then rm -rf "$LOCK"; continue; fi
  fi
  # drop queue entries whose process died
  for t in $(ls "$QUEUE"); do p="${t##*-}"; kill -0 "$p" 2>/dev/null || rm -f "$QUEUE/$t"; done
  sleep 3
done
echo "[live-lock] $label running ($(date +%H:%M:%S))" >&2
"$@"; rc=$?
echo "[live-lock] $label done rc=$rc ($(date +%H:%M:%S))" >&2
exit $rc
