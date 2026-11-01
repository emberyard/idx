#!/usr/bin/env bash
# IDX-105: tells the Release workflow whether the tagged commit already has a green "gate" check from CI on main,
# so the full test suite is not run a second time. Prints the verdict on stdout:
#   green   gate succeeded on a commit that is on origin/main  -> skip tests
#   other   anything else (red, missing, not on main, timed out) -> run the full tests
# Always exits 0; the caller decides. Needs GH_TOKEN (checks:read), GITHUB_REPOSITORY, and a checkout with origin/main.
# Usage: release-gate-status.sh [sha] [max-wait-seconds]   (defaults: HEAD, 480)
set -uo pipefail
SHA="${1:-$(git rev-parse HEAD)}"
MAX_WAIT="${2:-480}"
REPO="${GITHUB_REPOSITORY:-emberyard/idx}"

# IDX-545: the Release checkout is one commit (fetch-depth 1). release-notes.ts does not read git.
# This script only needs origin/main, not tags. A shallow fetch of recent main commits is enough to see
# whether the tagged sha is on main (it is the tip, or one of the commits just after it). Full history is not fetched.
if [ -f "$(git rev-parse --git-path shallow)" ]; then
  git fetch --no-tags --depth=300 origin main 2>/dev/null || git fetch --no-tags origin main 2>/dev/null
else
  git fetch --no-tags --quiet origin main 2>/dev/null
fi
if ! git merge-base --is-ancestor "$SHA" origin/main 2>/dev/null; then
  echo "$SHA is not on origin/main; a green gate cannot be trusted" >&2; echo other; exit 0
fi

waited=0
while :; do
  # Latest gate check run on this sha: "status conclusion".
  row="$(gh api "repos/$REPO/commits/$SHA/check-runs?per_page=100" \
    --jq '[.check_runs[] | select(.name == "gate")] | sort_by(.started_at) | last | "\(.status) \(.conclusion)"' 2>/dev/null)"
  echo "gate on ${SHA:0:8}: ${row:-none} (waited ${waited}s)" >&2
  case "$row" in
    "completed success") echo green; exit 0 ;;
    "completed "*)       echo other; exit 0 ;;   # failure, cancelled, skipped...
  esac
  # queued, in_progress, or not created yet: CI for the merge may still be running, give it time.
  if [ "$waited" -ge "$MAX_WAIT" ]; then echo other; exit 0; fi
  sleep 20; waited=$((waited + 20))
done
