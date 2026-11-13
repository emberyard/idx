#!/bin/bash
# Runs IDX live harness suites side by side, in N slots (IDX-546). Usage:
#   scripts/live/live-lock.sh [--exclusive=<resource>] <label> <command...>   (e.g. live-lock.sh sidebar pnpm live:sidebar)
#   scripts/live/live-lock.sh --status
# Every run already has its own free debug ports (livePorts in lib.mjs), data dir, HOME and mock keychain, so up to SLOTS suites run at once
# (default 6: scripts/live/live-slots.conf, env IDX_LIVE_SLOTS overrides). Arrival order (FIFO) decides who gets the next free slot; a run
# waits as long as needed (no timeout). A slot whose owner died is freed. Nothing is ever killed here: only the exact owner PID is checked.
# LIVE_PRIORITY=release jumps ahead of normal waiters (default normal).
# A suite that needs the real screen to itself declares a resource (--exclusive=, or EXCLUSIVE_MAP in the conf): suites with the same
# resource run one at a time; others are not held up by it.
# This is the ONLY copy: do not copy it into /tmp (macOS deletes old files there). State under /private/tmp/idx-live-slots is tiny and short-lived.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SLOTS_DEFAULT=6; EXCLUSIVE_MAP_DEFAULT=""
# Save the environment first. Sourcing the conf assigns SLOTS= and would otherwise hide an exported SLOTS.
_env_idx="${IDX_LIVE_SLOTS-}"
_env_slots="${SLOTS-}"
_env_ex="${IDX_LIVE_EXCLUSIVE_MAP-}"
[ -f "$HERE/live-slots.conf" ] && . "$HERE/live-slots.conf"
if [ -n "$_env_idx" ]; then SLOTS="$_env_idx"
elif [ -n "$_env_slots" ]; then SLOTS="$_env_slots"
else SLOTS="${SLOTS:-$SLOTS_DEFAULT}"; fi
if [ -n "$_env_ex" ]; then EXCLUSIVE_MAP="$_env_ex"; else EXCLUSIVE_MAP="${EXCLUSIVE_MAP:-$EXCLUSIVE_MAP_DEFAULT}"; fi
case "$SLOTS" in ''|*[!0-9]*|0) echo "[live-lock] SLOTS must be a positive number, got '$SLOTS'" >&2; exit 2;; esac
# darwin keeps /private/tmp (macOS deletes old files under /tmp). Linux has no /private.
if [ -n "${IDX_LIVE_STATE_DIR:-}" ]; then BASE="$IDX_LIVE_STATE_DIR"
elif [ "$(uname -s)" = "Darwin" ]; then BASE="/private/tmp/idx-live-slots"
else BASE="/tmp/idx-live-slots"; fi
QUEUE="$BASE/queue"
mkdir -p "$QUEUE"

# Is this pid a live live-lock.sh process? kill -0 is not enough: the kernel reuses pids, so a dead
# waiter's number can belong to an unrelated process (sleep, a compiler) and block the queue forever.
owner_alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null && ps -o command= -p "$1" 2>/dev/null | grep -F -q "live-lock.sh"; }
# Frees a slot/resource dir whose owner died. $1 = dir
# A dir with no owner file yet is a claim being written: leave it for 5 s.
dir_mtime() { if [ "$(uname -s)" = "Darwin" ]; then stat -f %m "$1" 2>/dev/null || echo 0; else stat -c %Y "$1" 2>/dev/null || echo 0; fi; }
reap() { local o; o="$(cut -d' ' -f1 "$1/owner" 2>/dev/null)"; if [ -z "$o" ] && [ $(( $(date +%s) - $(dir_mtime "$1") )) -lt 5 ]; then return; fi; owner_alive "$o" || rm -rf "$1"; }
res_busy() { [ -d "$BASE/res-$1" ] && { reap "$BASE/res-$1"; [ -d "$BASE/res-$1" ]; }; }

if [ "$1" = "--status" ]; then
  echo "slots: $SLOTS (conf: $HERE/live-slots.conf)"
  i=1
  while [ "$i" -le "$SLOTS" ]; do d="$BASE/slot-$i"; [ -d "$d" ] && reap "$d"; if [ -d "$d" ]; then echo "  slot $i: $(cat "$d/owner")"; else echo "  slot $i: free"; fi; i=$((i + 1)); done
  echo "waiting: $(ls "$QUEUE" | wc -l | tr -d ' ')"; for t in $(ls "$QUEUE" | sort); do echo "  $t $(cat "$QUEUE/$t")"; done
  exit 0
fi

resource=""
case "$1" in --exclusive=*) resource="${1#--exclusive=}"; shift;; esac
label="$1"; shift
[ -z "$label" ] && { echo "usage: live-lock.sh [--exclusive=<resource>] <label> <command...> | --status" >&2; exit 2; }
if [ -z "$resource" ]; then for pair in $EXCLUSIVE_MAP; do case "$label" in ${pair%%:*}) resource="${pair#*:}"; break;; esac; done; fi

# IDX-546: priority class. LIVE_PRIORITY=release (the release regression, Rahul's waiting hours) goes ahead of every normal waiter; FIFO inside a class.
# It never preempts a run that already has a slot. The class is the first character of the ticket, so the queue sorts by class, then arrival.
case "${LIVE_PRIORITY:-normal}" in release) prio=0;; normal|"") prio=1;; *) echo "[live-lock] LIVE_PRIORITY must be normal or release, got '$LIVE_PRIORITY'" >&2; exit 2;; esac
ticket="${prio}-$(date +%s%N)-$$"
echo "$label ${resource:-}" > "$QUEUE/$ticket"
slot=""
cleanup() {
  rm -f "$QUEUE/$ticket"
  [ -n "$slot" ] && [ "$(cut -d' ' -f1 "$BASE/slot-$slot/owner" 2>/dev/null)" = "$$" ] && rm -rf "$BASE/slot-$slot"
  [ -n "$resource" ] && [ "$(cut -d' ' -f1 "$BASE/res-$resource/owner" 2>/dev/null)" = "$$" ] && rm -rf "$BASE/res-$resource"
}
trap cleanup EXIT INT TERM
echo "[live-lock] $label queued ($ticket; $SLOTS slots${LIVE_PRIORITY:+; priority $LIVE_PRIORITY}${resource:+; exclusive resource $resource})" >&2

# Am I first in line? A queued run ahead of me is skipped only when it is blocked by an exclusive resource I do not need.
my_turn() {
  local f base p line res
  for f in "$QUEUE"/*; do
    [ -e "$f" ] || return 0
    base="${f##*/}"
    [ "$base" = "$ticket" ] && return 0
    p="${base##*-}"; owner_alive "$p" || { rm -f "$f"; continue; }  # dead waiter, or a reused pid
    IFS= read -r line < "$f" || line=""
    res="${line#* }"
    [ "$res" = "$line" ] && res=""
    if [ -n "$res" ] && [ "$res" != "$resource" ] && res_busy "$res"; then continue; fi
    return 1
  done
  return 0
}

SECONDS=0; shown=0
while true; do
  if my_turn && { [ -z "$resource" ] || ! res_busy "$resource"; }; then
    i=1
    while [ "$i" -le "$SLOTS" ]; do
      d="$BASE/slot-$i"; [ -d "$d" ] && reap "$d"
      if mkdir "$d" 2>/dev/null; then
        echo "$$ $label $(date +%H:%M:%S)" > "$d/owner"
        if [ -n "$resource" ] && ! mkdir "$BASE/res-$resource" 2>/dev/null; then rm -rf "$d"; continue 2; fi  # lost the resource race: retry
        [ -n "$resource" ] && echo "$$ $label $(date +%H:%M:%S)" > "$BASE/res-$resource/owner"
        slot="$i"; break 2
      fi
      i=$((i + 1))
    done
  fi
  # At least 2 s, plus a tenth of a second of jitter, so a crowd of waiters does not fork every half second.
  sleep "2.$((RANDOM % 10))"
  if [ $((SECONDS / 60)) -gt "$shown" ]; then shown=$((SECONDS / 60)); echo "[live-lock] $label still waiting (${SECONDS}s; $(ls "$QUEUE" | wc -l | tr -d ' ') in queue)" >&2; fi
done
rm -f "$QUEUE/$ticket"   # my slot is taken: the next in line may go
export IDX_LIVE_SLOT="$slot"
echo "[live-lock] $label running in slot $slot/$SLOTS after ${SECONDS}s ($(date +%H:%M:%S))" >&2
# IDX-491: every process this run starts (the harness, the scratch apps, their hosts and terminals) inherits this tag. After the command, and also when the lock is
# interrupted, anything still carrying it is listed, killed BY EXACT PID (never by name or pattern, so the real app and other runs are untouched) and fails the run.
IDX_LIVE_TAG="${label}-$$-$(date +%s)"; export IDX_LIVE_TAG
sweep() { node "$HERE/sweep.mjs" --tag "$IDX_LIVE_TAG" --kill 1>&2; }
SWEPT=""
trap 'cleanup; [ -n "$SWEPT" ] || { sweep; }' EXIT
trap 'exit 130' INT; trap 'exit 143' TERM
"$@"; rc=$?
if sweep; then :; else echo "[live-lock] FAIL IDX-491: $label left processes carrying $IDX_LIVE_TAG behind (listed above, killed by pid)" >&2; [ "$rc" = 0 ] && rc=1; fi
SWEPT=1
echo "[live-lock] $label done rc=$rc ($(date +%H:%M:%S))" >&2
exit $rc
