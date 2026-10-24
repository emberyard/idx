#!/usr/bin/env bash
# IDX-542: run the release regression on the release commit and post the verdict as commit status "release/regression", so it can run
# AT THE SAME TIME as the tag build (sign + notarize, about 10 min of Apple wait) instead of before it. promote.sh publishes only when
# this status is success AND the draft is complete, so release time = max(build, regression), not the sum.
#   scripts/release/regression.sh <version> [--cmd "pnpm live:affected --full"] [--no-promote] [--dry-run] [--waive "reason"]
# Run it in a checkout of the release commit (the merged bump commit on main), any time after the merge: tag push and this script start together.
#   pending  posted first, so release-watch and promote.sh can see it is running
#   success / failure  posted when the command ends (description = the last "N/N passed" summary)
#   --waive "reason"   posts success without running anything, description "WAIVED by <user>: reason" (hotfix path, auditable)
#   --no-promote       do not call promote.sh afterwards; --dry-run prints the plan, runs and posts nothing
# After success it calls scripts/release/promote.sh (a no-op until the draft has its 5 assets; the Release workflow calls promote again when it finishes).
# Needs: gh auth with permission to create commit statuses on the repo. Exit 0 = success posted, 1 = suites failed, 2 = bad usage / wrong commit.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"
REPO="${IDX_REPO:-emberyard/idx}"; CONTEXT="${IDX_REGRESSION_CONTEXT:-release/regression}"
VERSION=""; CMD="pnpm live:affected --full"; PROMOTE=1; DRY=0; WAIVE=""
export LIVE_PRIORITY=release   # IDX-546: the release regression goes ahead of normal waiters in the live-lock slots
while [ $# -gt 0 ]; do
  case "$1" in
    --cmd) CMD="$2"; shift 2 ;;
    --no-promote) PROMOTE=0; shift ;;
    --dry-run) DRY=1; shift ;;
    --waive) WAIVE="$2"; shift 2 ;;
    -h|--help) sed -n 2,13p "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) VERSION="${1#v}"; shift ;;
  esac
done
[ -n "$VERSION" ] || { echo "usage: regression.sh <version> [--cmd ...] [--no-promote] [--dry-run] [--waive reason]" >&2; exit 2; }
say() { echo "[regression $(date +%H:%M:%S)] $*"; }
SHA="$(git -C "$ROOT" rev-parse HEAD)"
PKG="$(node -p "require('$ROOT/apps/desktop/package.json').version" 2>/dev/null)"
[ "$PKG" = "$VERSION" ] || { echo "apps/desktop version is '$PKG', not $VERSION: check out the merged release commit first" >&2; exit 2; }
git -C "$ROOT" fetch --no-tags --quiet origin main 2>/dev/null
git -C "$ROOT" merge-base --is-ancestor "$SHA" origin/main 2>/dev/null || { echo "HEAD ${SHA:0:8} is not on origin/main: run this on the merged release commit" >&2; exit 2; }
if TAGSHA="$(git -C "$ROOT" rev-parse --verify -q "v$VERSION^{commit}")" && [ "$TAGSHA" != "$SHA" ]; then echo "tag v$VERSION points at ${TAGSHA:0:8}, HEAD is ${SHA:0:8}" >&2; exit 2; fi

post() { # state description
  local d="${2:0:138}"
  if [ "$DRY" -eq 1 ]; then say "dry run: would post $CONTEXT=$1 on ${SHA:0:8}: $d"; return 0; fi
  gh api -X POST "repos/$REPO/statuses/$SHA" -f state="$1" -f context="$CONTEXT" -f description="$d" --jq '"posted \(.context)=\(.state)"' || { echo "could not post the status (gh auth / permission?)" >&2; return 1; }
}
promote() {
  [ "$PROMOTE" -eq 1 ] || return 0
  if [ "$DRY" -eq 1 ]; then say "dry run: would call promote.sh v$VERSION"; return 0; fi
  bash "$HERE/promote.sh" "v$VERSION" | tail -n 3
}

if [ -n "$WAIVE" ]; then
  post success "WAIVED by $(git -C "$ROOT" config user.name 2>/dev/null || echo unknown): $WAIVE" || exit 1
  promote; exit 0
fi

T0=$(date +%s)
post pending "running: $CMD" || exit 1
if [ "$DRY" -eq 1 ]; then say "dry run: would run: pnpm install --frozen-lockfile && pnpm build && $CMD"; promote; exit 0; fi
LOG="$(mktemp "${TMPDIR:-/tmp}/idx-regression.XXXXXX")"
{ pnpm --dir "$ROOT" install --frozen-lockfile && pnpm --dir "$ROOT" build; } >"$LOG" 2>&1; rc=$?
if [ $rc -eq 0 ]; then ( cd "$ROOT" && eval "$CMD" ) 2>&1 | tee -a "$LOG"; rc=${PIPESTATUS[0]}; else tail -n 20 "$LOG"; fi
EL=$(( $(date +%s) - T0 ))
SUM="$(grep -E '[0-9]+/[0-9]+ passed' "$LOG" | tail -n 1 | sed 's/^[^A-Za-z0-9]*//' | cut -c1-60)"
if [ $rc -eq 0 ]; then
  post success "$((EL / 60)) min: ${SUM:-all selected suites passed} ($CMD)" || exit 1
  promote; exit 0
fi
post failure "failed after $((EL / 60)) min (exit $rc), log $LOG" || true
say "FAILED (exit $rc); log kept at $LOG. The release stays an invisible draft; fix forward and cut the next version."
exit 1
