#!/usr/bin/env bash
# IDX-544: one command from "fixes are merged" to "release verified". No hand-edited bump, no manual poll rounds.
#   scripts/release/release.sh <version> --ticket IDX-n --notes notes.json [--db-migration "DB v25"] [--date YYYY-MM-DD] [--status "text"] [--dry-run] [--rehearse] [--no-watch]
# notes.json = the changelog entry in plain words: {"headlines":["..."],"new":[],"improved":[],"fixed":[]} (headlines required; see prepare-release.mjs).
# What it does, in order (every step prints a heartbeat; each wait polls every 15 s, never a long sleep):
#   1. checks: gh auth, origin/main fetched, tag does not exist, version is newer than the latest v* tag
#   2. branch chore/<ticket>-release-v<version> from origin/main, prepare-release.mjs (all package.json, README badge, CLAUDE.md status, changelog entry), release-notes --check
#   3. commit "<ticket> Release v<version>: version bump", push, open the PR (the title carries the ticket key, so every commit on main keeps one)
#   4. wait until ALL the PR's checks pass (gate, ticket-key, ...), then squash-merge it (no --admin, no force). A red check stops the script with its link.
#   5. tag the merge commit and push the tag right away: it does NOT wait for CI on main (the Release workflow reads the gate itself and re-runs tests if not green)
#   6. in parallel: regression.sh <version> in the background (IDX-542/543) and release-watch.sh <version> in the foreground; prints both results.
# --rehearse does steps 1-4 for real (branch, PR, wait for every check) but then CLOSES the PR and deletes the branch instead of merging: it proves the CI path without a release.
# --dry-run does steps 1-2 in a throwaway worktree, prints the diff summary and the plan, and pushes/creates nothing. --no-watch stops after step 5.
# Branch protection, squash-only merges and "every commit carries a ticket key" are untouched: the bump still goes through a PR with the same required checks.
# Exit 0 only if the merge, tag, regression and watch all succeeded.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"
REPO="${IDX_REPO:-emberyard/idx}"; INTERVAL="${IDX_RELEASE_POLL:-15}"; CI_MAX_MIN="${IDX_RELEASE_CI_MAX_MIN:-20}"
VERSION=""; TICKET=""; NOTES=""; DB=""; DATE="$(date +%Y-%m-%d)"; STATUS=""; DRY=0; WATCH=1; REHEARSE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --ticket) TICKET="$2"; shift 2 ;;
    --notes) NOTES="$2"; shift 2 ;;
    --db-migration) DB="$2"; shift 2 ;;
    --date) DATE="$2"; shift 2 ;;
    --status) STATUS="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --no-watch) WATCH=0; shift ;;
    --rehearse) REHEARSE=1; shift ;;
    -h|--help) sed -n 2,19p "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) VERSION="${1#v}"; shift ;;
  esac
done
[ -n "$VERSION" ] && [ -n "$TICKET" ] && [ -f "$NOTES" ] || { echo "usage: release.sh <version> --ticket IDX-n --notes notes.json [--db-migration TEXT] [--dry-run] [--no-watch]" >&2; exit 2; }
printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "bad version '$VERSION'" >&2; exit 2; }
printf '%s' "$TICKET" | grep -Eq '^[A-Z][A-Z0-9]+-[0-9]+$' || { echo "bad ticket '$TICKET'" >&2; exit 2; }
NOTES="$(cd "$(dirname "$NOTES")" && pwd)/$(basename "$NOTES")"
TAG="v$VERSION"; BRANCH="chore/$TICKET-release-$TAG"; T0=$(date +%s)
say() { echo "[release $(date +%H:%M:%S) +$(( $(date +%s) - T0 ))s] $*"; }
die() { say "STOP: $*"; exit 1; }
G() { git -C "$ROOT" "$@"; }

# 1. checks ---------------------------------------------------------------------------------------------------------------------------
gh auth status >/dev/null 2>&1 || die "gh is not logged in"
G fetch --tags --quiet origin main || die "cannot fetch origin"
G rev-parse -q --verify "refs/tags/$TAG" >/dev/null && die "tag $TAG already exists"
PREV="$(G tag -l 'v*' --sort=-v:refname | head -n1)"
[ "$(printf '%s\n%s\n' "${PREV#v}" "$VERSION" | sort -V | tail -n1)" = "$VERSION" ] && [ "${PREV#v}" != "$VERSION" ] || die "$VERSION is not newer than the latest tag ${PREV:-none}"
say "release $TAG after ${PREV:-none}, ticket $TICKET"

# 2. prepare in a worktree of origin/main (never touches the caller's checkout) -----------------------------------------------------------
WT="$(mktemp -d "${TMPDIR:-/tmp}/idx-release.XXXXXX")"
PUSHED=0
cleanup() { G worktree remove --force "$WT" >/dev/null 2>&1; rm -rf "$WT"; [ "$PUSHED" -eq 1 ] || G branch -D "$BRANCH" >/dev/null 2>&1; }
trap cleanup EXIT
G worktree add -q -b "$BRANCH" "$WT" origin/main || die "cannot create branch $BRANCH (already exists?)"
ARGS=(--version "$VERSION" --notes "$NOTES" --date "$DATE" --root "$WT"); [ -n "$DB" ] && ARGS+=(--db-migration "$DB"); [ -n "$STATUS" ] && ARGS+=(--status "$STATUS")
node "$HERE/prepare-release.mjs" "${ARGS[@]}" >/dev/null || die "prepare-release failed"
node "$WT/scripts/release-notes.ts" --check || die "changelog check failed"
git -C "$WT" diff --stat | tail -n 1
if [ "$DRY" -eq 1 ]; then
  say "dry run: would commit, push $BRANCH, open PR '$TICKET Release $TAG: version bump', wait for checks, squash-merge, tag $TAG, then run regression.sh + release-watch.sh in parallel"
  exit 0
fi

# 3. commit, push, PR -----------------------------------------------------------------------------------------------------------------
git -C "$WT" add -A && git -C "$WT" commit -q -m "$TICKET Release $TAG: version bump" -m "Version $VERSION in every package.json, README, CLAUDE.md status line and the changelog entry (scripts/release/release.sh)." || die "commit failed"
git -C "$WT" push -q -u origin "$BRANCH" || die "push failed"
PUSHED=1
PR_URL="$(gh pr create --repo "$REPO" --head "$BRANCH" --base main --title "$TICKET Release $TAG: version bump" --body "Release $TAG. Bump and changelog generated by scripts/release/release.sh from the notes file." 2>&1 | tail -n1)"
PR="${PR_URL##*/}"; printf '%s' "$PR" | grep -Eq '^[0-9]+$' || die "could not open the PR: $PR_URL"
say "PR #$PR $PR_URL"

# 4. wait for every check, then squash-merge ---------------------------------------------------------------------------------------------
DEADLINE=$(( $(date +%s) + CI_MAX_MIN * 60 ))
while :; do
  out="$(gh pr checks "$PR" --repo "$REPO" 2>/dev/null)"
  pass=$(printf '%s\n' "$out" | grep -c $'\tpass'); fail=$(printf '%s\n' "$out" | grep -c $'\tfail'); pend=$(printf '%s\n' "$out" | grep -cE $'\t(pending|queued|in_progress)')
  say "checks: pass=$pass pending=$pend fail=$fail"
  [ "$fail" -gt 0 ] && { printf '%s\n' "$out" | grep $'\tfail'; die "a check failed on PR #$PR: fix forward on the branch, then re-run the merge by hand"; }
  [ "$pend" -eq 0 ] && [ "$pass" -gt 0 ] && printf '%s\n' "$out" | grep -q $'^gate\t' && break
  [ "$(date +%s)" -ge "$DEADLINE" ] && die "checks still not green after $CI_MAX_MIN min"
  sleep "$INTERVAL"
done
if [ "$REHEARSE" -eq 1 ]; then
  gh pr close "$PR" --repo "$REPO" --delete-branch --comment "Rehearsal of scripts/release/release.sh: all checks were green, closed without merging." >/dev/null 2>&1
  say "REHEARSAL OK: PR #$PR had every check green and was closed, not merged"; exit 0
fi
gh pr merge "$PR" --repo "$REPO" --squash --delete-branch --subject "$TICKET Release $TAG: version bump (#$PR)" >/dev/null 2>&1 || die "merge refused for PR #$PR (branch protection?): not forcing it"
SHA="$(gh pr view "$PR" --repo "$REPO" --json mergeCommit --jq .mergeCommit.oid)"; [ -n "$SHA" ] || die "no merge commit on PR #$PR"
say "merged PR #$PR as ${SHA:0:8}"

# 5. tag the merge commit now ---------------------------------------------------------------------------------------------------------------
G fetch --quiet origin main && G tag "$TAG" "$SHA" && G push -q origin "$TAG" || die "tagging $TAG on ${SHA:0:8} failed"
say "tag $TAG pushed on ${SHA:0:8}: the Release workflow is starting"
[ "$WATCH" -eq 1 ] || { say "stopped (--no-watch). Next: regression.sh $VERSION (in a checkout of ${SHA:0:8}) and release-watch.sh $VERSION"; exit 0; }

# 6. regression (background, in a checkout of the release commit) + watch (foreground) ---------------------------------------------------------
RWT="$(mktemp -d "${TMPDIR:-/tmp}/idx-release-reg.XXXXXX")"; RLOG="$(mktemp "${TMPDIR:-/tmp}/idx-release-regression.XXXXXX")"
trap 'G worktree remove --force "$RWT" >/dev/null 2>&1; rm -rf "$RWT"; cleanup' EXIT
G worktree add -q --detach "$RWT" "$SHA" || die "cannot check out $SHA for the regression"
say "regression starts in $RWT (log $RLOG)"
( bash "$RWT/scripts/release/regression.sh" "$VERSION" ) >"$RLOG" 2>&1 & RPID=$!
bash "$HERE/release-watch.sh" "$VERSION"; WRC=$?
wait "$RPID"; RRC=$?
say "regression exit $RRC (tail of $RLOG):"; tail -n 6 "$RLOG"
say "watch exit $WRC"
[ "$WRC" -eq 0 ] && [ "$RRC" -eq 0 ] && { say "RELEASE $TAG OK"; exit 0; }
say "RELEASE $TAG NEEDS ATTENTION (watch=$WRC regression=$RRC; 3 = the post-publish full set failed and a hotfix ticket was opened)"; exit 1
