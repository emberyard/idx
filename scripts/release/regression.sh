#!/usr/bin/env bash
# IDX-542/543: run the release regression on the release commit and post the verdict as commit statuses, so it runs AT THE SAME TIME as the tag build
# (sign + notarize, about 10 min of Apple wait) instead of before it. promote.sh publishes only when "release/regression" is success AND the draft is complete.
#   scripts/release/regression.sh <version> [--tier both|gate|full] [--no-promote] [--dry-run] [--waive "reason"] [--relates IDX-n] [--cmd "<gate command>"] [--full-cmd "<command>"]   (--cmd/--full-cmd replace the suite commands: for tests)
# Run it in a checkout of the release commit (the merged bump commit on main), right after the merge; tag push and this script start together.
# Tiers (IDX-543):
#   gate  = suites that the diff since the previous v* tag can touch + the smoke set, minus the slow tail (display):
#           node scripts/live/select-suites.mjs --release-gate --base <prev tag> --run. Posts release/regression: pending, then success or failure.
#           On success it calls promote.sh (a no-op until the draft has its 5 assets; the Release workflow calls promote again when it finishes).
#   full  = every other suite of the full set (after "both"'s gate) or the whole set (with --tier full). Posts release/regression-full. A failure
#           (a) opens a Jira hotfix ticket (scripts/release/hotfix-ticket.mjs), and (b) if the release is not public yet, also flips release/regression
#           to failure, so a regression found by the full set still stops the publish.
#   both  = gate, promote, then full (default). Exit 0 all green, 1 gate failed (nothing published), 3 gate green but the full set failed.
#   --waive "reason" posts a gate success without running anything (description "WAIVED by <user>: reason"; hotfix path, auditable). --dry-run runs and posts nothing.
# Needs gh auth that can create commit statuses; the hotfix ticket needs ~/.atlassian-token (otherwise it prints what to open by hand).
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"
REPO="${IDX_REPO:-emberyard/idx}"; FEED_REPO="${IDX_FEED_REPO:-emberyard/idx-releases}"
GATE_CTX="${IDX_REGRESSION_CONTEXT:-release/regression}"; FULL_CTX="${IDX_REGRESSION_FULL_CONTEXT:-release/regression-full}"
export LIVE_PRIORITY=release   # IDX-546: the release regression goes ahead of normal waiters in the live-lock slots
# IDX-1147: six live slots drop clicks on a loaded Mac. Release runs use 3 unless the caller already set IDX_LIVE_SLOTS. Normal live-lock use stays at 6.
if [ -z "${IDX_LIVE_SLOTS+x}" ]; then export IDX_LIVE_SLOTS=3; fi
VERSION=""; TIER="both"; GATE_CMD=""; USER_GATE=0; FULL_CMD_OVERRIDE=""; PROMOTE=1; DRY=0; WAIVE=""; RELATES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tier) TIER="$2"; shift 2 ;;
    --cmd) GATE_CMD="$2"; USER_GATE=1; shift 2 ;;
    --full-cmd) FULL_CMD_OVERRIDE="$2"; shift 2 ;;
    --no-promote) PROMOTE=0; shift ;;
    --dry-run) DRY=1; shift ;;
    --waive) WAIVE="$2"; shift 2 ;;
    --relates) RELATES="$2"; shift 2 ;;
    -h|--help) sed -n 2,19p "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) VERSION="${1#v}"; shift ;;
  esac
done
case "$TIER" in both|gate|full) ;; *) echo "--tier must be both, gate or full" >&2; exit 2 ;; esac
[ -n "$VERSION" ] || { echo "usage: regression.sh <version> [--tier both|gate|full] [--no-promote] [--dry-run] [--waive reason] [--relates IDX-n]" >&2; exit 2; }
say() { echo "[regression $(date +%H:%M:%S)] $*"; }
# IDX-1638: switched off (scripts/live-switch.mjs). Nothing runs and no release/regression status is posted; promote.sh no longer waits for it.
if [ "$(node "$ROOT/scripts/live-switch.mjs")" != true ]; then echo "live suites are switched off (IDX-1638)"; exit 0; fi
SHA="$(git -C "$ROOT" rev-parse HEAD)"
PKG="$(node -p "require('$ROOT/apps/desktop/package.json').version" 2>/dev/null)"
[ "$PKG" = "$VERSION" ] || { echo "apps/desktop version is '$PKG', not $VERSION: check out the merged release commit first" >&2; exit 2; }
git -C "$ROOT" fetch --no-tags --quiet origin main 2>/dev/null
git -C "$ROOT" merge-base --is-ancestor "$SHA" origin/main 2>/dev/null || { echo "HEAD ${SHA:0:8} is not on origin/main: run this on the merged release commit" >&2; exit 2; }
if TAGSHA="$(git -C "$ROOT" rev-parse --verify -q "v$VERSION^{commit}")" && [ "$TAGSHA" != "$SHA" ]; then echo "tag v$VERSION points at ${TAGSHA:0:8}, HEAD is ${SHA:0:8}" >&2; exit 2; fi
# The previous release tag reachable from HEAD (not this version's own tag).
PREV="$(git -C "$ROOT" tag -l 'v*' --merged HEAD --sort=-v:refname | grep -vx "v$VERSION" | head -n1)"

post() { # context state description
  local d="${3:0:138}"
  if [ "$DRY" -eq 1 ]; then say "dry run: would post $1=$2 on ${SHA:0:8}: $d"; return 0; fi
  gh api -X POST "repos/$REPO/statuses/$SHA" -f state="$2" -f context="$1" -f description="$d" --jq '"posted \(.context)=\(.state)"' || { echo "could not post the status (gh auth / permission?)" >&2; return 1; }
}
promote() {
  [ "$PROMOTE" -eq 1 ] || return 0
  if [ "$DRY" -eq 1 ]; then say "dry run: would call promote.sh v$VERSION"; return 0; fi
  bash "$HERE/promote.sh" "v$VERSION" | tail -n 3
}
select_js() { node "$ROOT/scripts/live/select-suites.mjs" "$@"; }

if [ -n "$WAIVE" ]; then
  post "$GATE_CTX" success "WAIVED by $(git -C "$ROOT" config user.name 2>/dev/null || echo unknown): $WAIVE" || exit 1
  promote; exit 0
fi

# --- build once -------------------------------------------------------------------------------------------------------------------------
LOG="$(mktemp "${TMPDIR:-/tmp}/idx-regression.XXXXXX")"
if [ "$DRY" -eq 0 ]; then
  { pnpm --dir "$ROOT" install --frozen-lockfile && pnpm --dir "$ROOT" build; } >"$LOG" 2>&1 || { tail -n 20 "$LOG"; post "$GATE_CTX" failure "install/build failed on the release commit" || true; exit 1; }
fi

retry_phrase() { # logfile -> "N ok, M retried: a, b" when the runner rescued any suite, else empty
  local log="$1" n names ok
  n="$(grep -E '^retried: [0-9]+$' "$log" 2>/dev/null | tail -n 1 | awk '{print $2}')"
  [ -n "$n" ] && [ "$n" != 0 ] || return 0
  names="$(grep -oE 'RETRIED live:[A-Za-z0-9]+' "$log" | sed 's/RETRIED live://' | awk '!seen[$0]++ { printf "%s%s", (n++ ? ", " : ""), $0 }')"
  ok="$(grep -cE '^  ok +live:' "$log" 2>/dev/null || true)"
  printf '%s ok, %s retried: %s\n' "$ok" "$n" "$names"
}
GATE_LIST="$(select_js --release-gate --base "${PREV:-origin/main}" --no-worktree --list 2>/dev/null | tr '\n' ',' | sed 's/,$//')"
[ -n "$GATE_CMD" ] || GATE_CMD="node scripts/live/select-suites.mjs --release-gate --base ${PREV:-origin/main} --no-worktree --run"
say "previous release: ${PREV:-none}; gate = $(echo "$GATE_LIST" | tr ',' '\n' | grep -c .) suite(s); live slots: ${IDX_LIVE_SLOTS}"
# IDX-1195: reuse suites the pre-tag check already passed on this commit and tree. --cmd replaces the gate command for tests and is left as given.
REUSE=""; RUNLIST="$GATE_LIST"
if [ "$USER_GATE" -eq 0 ]; then
  TREE="$(git -C "$ROOT" rev-parse --verify -q "${SHA}^{tree}" || true)"
  PLAN="$(node "$HERE/pretag-reuse.mjs" plan --commit "$SHA" --tree "$TREE" --tag "${TAGSHA:-}" --suites "$GATE_LIST" || true)"
  REUSE="$(printf '%s\n' "$PLAN" | sed -n 's/^REUSE=//p' | head -n1)"
  RUNLIST="$(printf '%s\n' "$PLAN" | sed -n 's/^RUN=//p' | head -n1)"
  LINE="$(printf '%s\n' "$PLAN" | sed -n 's/^LINE=//p' | head -n1)"
  [ -n "$LINE" ] && say "$LINE"
  if [ -n "$REUSE" ] && [ -z "$RUNLIST" ]; then
    GATE_CMD=""
  elif [ -n "$REUSE" ]; then
    GATE_CMD="node scripts/live/select-suites.mjs --release-gate --base ${PREV:-origin/main} --no-worktree --run --except ${REUSE}"
    say "running the gate suites that were not reused: $RUNLIST"
  fi
fi

failed_suites() { grep -oE 'FAIL live:[A-Za-z0-9]+(-[A-Za-z0-9]+)*' "$1" | sed 's/FAIL live://' | sort -u | tr '\n' ',' | sed 's/,$//'; }
run_cmd() { # logfile command...   (output also on screen)
  local lf="$1"; shift
  ( cd "$ROOT" && eval "$*" ) 2>&1 | tee -a "$lf"; return "${PIPESTATUS[0]}"
}

# --- tier 1: the gate -------------------------------------------------------------------------------------------------------------------
if [ "$TIER" != "full" ]; then
  T0=$(date +%s)
  post "$GATE_CTX" pending "gate running: ${PREV:-?}..HEAD + smoke" || exit 1
  if [ -z "$GATE_CMD" ]; then say "gate suites already passed in the pretag run; nothing to run"; rc=0
  elif [ "$DRY" -eq 1 ]; then say "dry run: gate would run: $GATE_CMD"; rc=0
  else IDX_LIVE_RUN_LOG="$LOG" run_cmd "$LOG" "$GATE_CMD"; rc=$?; fi
  EL=$(( $(date +%s) - T0 ))
  if [ $rc -ne 0 ]; then
    post "$GATE_CTX" failure "gate failed after $((EL / 60)) min: $(failed_suites "$LOG"), log $LOG" || true
    say "GATE FAILED (exit $rc); log kept at $LOG. The release stays an invisible draft; fix forward and cut the next version."; exit 1
  fi
  PHRASE="$(retry_phrase "$LOG")"
  if [ -n "$PHRASE" ]; then post "$GATE_CTX" success "$PHRASE" || exit 1
  else post "$GATE_CTX" success "gate $((EL / 60)) min, $(echo "$GATE_LIST" | tr ',' '\n' | grep -c .) suites since ${PREV:-start}; full set continues after" || exit 1
  fi
  promote
fi
[ "$TIER" = "gate" ] && exit 0

# --- tier 2: the rest of the full set ---------------------------------------------------------------------------------------------------
T1=$(date +%s)
FULL_CMD="$(node "$HERE/suite-commands.mjs" "$TIER" "$GATE_LIST")" || { echo "could not build the full-set command" >&2; exit 1; }
[ -n "$FULL_CMD" ] || { echo "could not build the full-set command" >&2; exit 1; }
[ -n "$FULL_CMD_OVERRIDE" ] && FULL_CMD="$FULL_CMD_OVERRIDE"
post "$FULL_CTX" pending "running the rest of the full set" || true
if [ "$DRY" -eq 1 ]; then say "dry run: full tier would run: $FULL_CMD"; exit 0; fi
FLOG="$(mktemp "${TMPDIR:-/tmp}/idx-regression-full.XXXXXX")"
IDX_LIVE_RUN_LOG="$FLOG" run_cmd "$FLOG" "$FULL_CMD"; rc=$?
EL=$(( $(date +%s) - T1 ))
if [ $rc -eq 0 ]; then
  PHRASE="$(retry_phrase "$FLOG")"
  if [ -n "$PHRASE" ]; then post "$FULL_CTX" success "$PHRASE" || true
  else post "$FULL_CTX" success "rest of the full set green after $((EL / 60)) min" || true
  fi
  say "full set green"; exit 0
fi
FS="$(failed_suites "$FLOG")"
post "$FULL_CTX" failure "full set failed: ${FS:-see log} (log $FLOG)" || true
PUBLISHED=0; [ "$(gh api "repos/$FEED_REPO/releases/latest" --jq .tag_name 2>/dev/null)" = "v$VERSION" ] && PUBLISHED=1
if [ "$PUBLISHED" -eq 0 ]; then post "$GATE_CTX" failure "full set failed before publish: ${FS:-see log}" || true; say "not published yet: release/regression is now failure, promote will refuse"; fi
ARGS=(--version "$VERSION" --sha "$SHA" --suites "$FS" --log "$FLOG"); [ -n "$RELATES" ] && ARGS+=(--relates "$RELATES"); [ "$PUBLISHED" -eq 0 ] && ARGS+=(--unpublished)
say "FULL SET FAILED ($FS), published=$PUBLISHED. Opening the hotfix ticket:"
node "$HERE/hotfix-ticket.mjs" "${ARGS[@]}" || say "could not open the ticket automatically: open one by hand for v$VERSION: $FS"
exit 3
