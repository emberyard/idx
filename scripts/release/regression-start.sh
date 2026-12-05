#!/usr/bin/env bash
# IDX-961: start the release regression for a merged release commit in the background, so release.mjs does not leave it to a person to remember.
#   scripts/release/regression-start.sh <version> <40-char merge sha> [--background] [--dry-run]
# It works in its own detached worktree at <sha> (default ~/idx-wt/regression-<sha8>), never in the checkout that is releasing, and runs
# scripts/release/regression.sh <version> there. It never passes --waive: a waiver stays a person's decision. regression.sh posts the
# release/regression commit status itself; this wrapper only adds a log and a one-line result file for the report.
# Log:    ${IDX_REGRESSION_LOG_DIR:-/tmp}/idx-regression-<version>.log
# Result: <log>.result   one line: "PASSED", "GATE FAILED (exit 1)", "FULL SET FAILED (exit 3)" or "ERROR (exit n)"; absent while running.
# Stays an invisible draft until the gate is green (promote.sh); a failure here never fails the release command.
set -uo pipefail
VERSION=""; SHA=""; BG=0; DRY=0
for a in "$@"; do
  case "$a" in
    --background) BG=1 ;; --dry-run) DRY=1 ;;
    -*) echo "unknown option $a" >&2; exit 2 ;;
    *) if [ -z "$VERSION" ]; then VERSION="${a#v}"; else SHA="$a"; fi ;;
  esac
done
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: regression-start.sh <version> <40-char merge sha> [--background] [--dry-run]" >&2; exit 2; }
# IDX-1638: switched off (scripts/live-switch.mjs): start nothing, make no worktree.
if [ "$(node "$(dirname "$0")/../live-switch.mjs")" != true ]; then echo "live suites are switched off (IDX-1638)"; exit 0; fi
S8="${SHA:0:8}"; HERE="$(cd "$(dirname "$0")/../.." && pwd)"
WT="${IDX_REGRESSION_WT:-$HOME/idx-wt/regression-$S8}"; LOG="${IDX_REGRESSION_LOG_DIR:-/tmp}/idx-regression-$VERSION.log"
if [ "$DRY" = 1 ]; then echo "would run in $WT at $SHA: scripts/release/regression.sh $VERSION (never --waive); log $LOG, result $LOG.result"; exit 0; fi
if [ "$BG" = 1 ]; then
  rm -f "$LOG.result"
  nohup bash "$0" "$VERSION" "$SHA" > "$LOG" 2>&1 < /dev/null &
  echo "regression started in the background (pid $!), log: $LOG, result file: $LOG.result"
  exit 0
fi
ts() { echo "$(date +%H:%M:%S) $*"; }
finish() { echo "$1" > "$LOG.result"; ts "REGRESSION $1"; }
git -C "$HERE" fetch origin main >/dev/null 2>&1 || true
git -C "$HERE" cat-file -e "$SHA^{commit}" 2>/dev/null || { finish "ERROR (commit $SHA is not here)"; exit 1; }
[ -d "$WT" ] || git -C "$HERE" worktree add --detach "$WT" "$SHA" || { finish "ERROR (could not create worktree $WT)"; exit 1; }
bash "$WT/scripts/release/regression.sh" "$VERSION"; rc=$?
case "$rc" in
  0) finish "PASSED" ;;
  1) finish "GATE FAILED (exit 1): the release stays an unpublished draft" ;;
  3) finish "FULL SET FAILED (exit 3): gate was green, a hotfix ticket should be open" ;;
  *) finish "ERROR (exit $rc)" ;;
esac
exit "$rc"
