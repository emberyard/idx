#!/usr/bin/env bash
# IDX-542: the ONLY step that makes a release visible to users. The Release workflow signs, notarizes and uploads to a DRAFT on
# emberyard/idx-releases and stops; regression runs at the same time; this flips draft -> published + Latest (what electron-updater
# reads) once BOTH are true:
#   1. the draft holds all 5 assets (workflow finished), and
#   2. commit status "release/regression" is success on the tagged commit (scripts/release/regression.sh posts it).
# Idempotent and safe to call early or twice: whichever of the two finishes last calls it and it does the flip; an early call prints
# NOT_READY and exits 0. Rollback = never promote (the draft stays invisible to users).
#   scripts/release/promote.sh <tag|version> [--dry-run] [--override-proof "<reason>"]      (CI: .github/workflows-mac/promote.yml)
# IDX-1634: with GitHub Actions off there is no `gate` check, so gate 3 is the LOCAL proof record for the tagged commit (scripts/release/local-proof.mjs: the pre-tag live
#   run that passed on exactly that sha with a clean tree). Not proven = NOT_READY with one plain line and the command that proves it. --override-proof prints a loud
#   banner and is written into the record. IDX_RELEASE_GATE=local|github forces the mode.
# Result line (last line of output): RESULT: PROMOTED | ALREADY | NOT_READY (reason) | DRY_RUN | REFUSED (reason). Exit 0 except REFUSED (1).
# Env: IDX_REPO (default emberyard/idx), IDX_FEED_REPO (default emberyard/idx-releases), GH_TOKEN (reads statuses on IDX_REPO),
#      RELEASES_GH_TOKEN (write access to IDX_FEED_REPO; default: the same ambient gh auth).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${IDX_REPO:-emberyard/idx}"; FEED_REPO="${IDX_FEED_REPO:-emberyard/idx-releases}"
CONTEXT="${IDX_REGRESSION_CONTEXT:-release/regression}"
TAG=""; DRY=0; OVERRIDE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    --override-proof) OVERRIDE="${2:-}"; [ -n "$OVERRIDE" ] || { echo "--override-proof needs a reason" >&2; exit 2; }; shift 2 ;;
    -h|--help) sed -n 2,17p "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) TAG="$1"; shift ;;
  esac
done
[ -n "$TAG" ] || { echo "usage: promote.sh <tag|version> [--dry-run]" >&2; exit 2; }
case "$TAG" in v*) ;; [0-9]*) TAG="v$TAG" ;; esac
[[ "$TAG" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "bad tag '$TAG'" >&2; exit 2; }
VERSION="${TAG#v}"
ghr() { if [ -n "${RELEASES_GH_TOKEN:-}" ]; then GH_TOKEN="$RELEASES_GH_TOKEN" gh "$@"; else gh "$@"; fi; }
say() { echo "[promote $(date +%H:%M:%S)] $*"; }
not_ready() { say "NOT READY: $1"; echo "RESULT: NOT_READY ($1)"; exit 0; }
refuse() { say "REFUSED: $1"; echo "RESULT: REFUSED ($1)"; exit 1; }

SHA="$(gh api "repos/$REPO/commits/$TAG" --jq .sha 2>/dev/null)"
[ -n "$SHA" ] || refuse "tag $TAG does not resolve to a commit on $REPO"
say "$TAG = ${SHA:0:8}"

# The release on the feed repo (drafts are invisible to `gh release view <tag>`, so list).
# IDX-852: a draft made before its tag exists on the feed repo is listed as tag_name 'untagged-<hash>' with name '<tag>', so match drafts by name too;
# the publish PATCH below sets tag_name + target_commitish so GitHub creates the real tag on publish.
# IDX-1551: the tag is spliced into the filter (it is checked against ^[A-Za-z0-9._-]+$ above); `gh api` has no --arg, and with it this lookup
# failed silently and promote said "no release yet" for a complete draft (30 Nov, gh 2.53.0).
ROW="$(ghr api "repos/$FEED_REPO/releases?per_page=100" --jq '.[] | select(.tag_name == "'"$TAG"'" or (.draft and .name == "'"$TAG"'")) | "\(.id) \(.draft) \([.assets[] | select(.state == "uploaded") | .name] | sort | join(","))"' 2>/dev/null | head -n1)"
[ -n "$ROW" ] || not_ready "no release $TAG on $FEED_REPO yet (build has not created the draft)"
ID="${ROW%% *}"; rest="${ROW#* }"; DRAFT="${rest%% *}"; ASSETS="${rest#* }"; [ "$ASSETS" = "$rest" ] && ASSETS=""

LATEST="$(ghr api "repos/$FEED_REPO/releases/latest" --jq .tag_name 2>/dev/null)"
if [ "$DRAFT" = "false" ]; then
  if [ "$LATEST" = "$TAG" ]; then say "$TAG is already published as Latest"; echo "RESULT: ALREADY"; exit 0; fi
  refuse "$TAG is published but Latest is '${LATEST:-unknown}'; not touching an already-public release"
fi

# Gate 1: all five assets uploaded.
WANT="IDX-$VERSION-arm64-mac.zip,IDX-$VERSION-arm64-mac.zip.blockmap,IDX-$VERSION-arm64.dmg,IDX-$VERSION-arm64.dmg.blockmap,latest-mac.yml"
if [ "$ASSETS" != "$WANT" ]; then not_ready "draft assets incomplete (have: ${ASSETS:-none})"; fi
say "draft $ID has all 5 assets"

# Gate 2: regression verdict on this exact commit (newest status with that context wins).
# IDX-1638: with the live switch off there is no release/regression status; it is not read and not required.
LIVE_REQ="$(node "$HERE/../live-switch.mjs" 2>/dev/null)"; LIVE_REQ="${LIVE_REQ:-true}"
if [ "$LIVE_REQ" != true ]; then
  say "live suites are switched off (IDX-1638): $CONTEXT is not required, not read"
  ST=success
else
ST="$(gh api "repos/$REPO/commits/$SHA/statuses?per_page=100" --jq "[.[] | select(.context == \"$CONTEXT\")] | first | .state // \"missing\"" 2>/dev/null)"
say "$CONTEXT on ${SHA:0:8}: ${ST:-unreadable}"
case "$ST" in
  success) ;;
  pending|missing) not_ready "$CONTEXT is ${ST} (regression still running or not started)" ;;
  failure|error) refuse "$CONTEXT is $ST on ${SHA:0:8}: NOT promoting; the draft stays invisible to users" ;;
  *) refuse "cannot read $CONTEXT (got '${ST:-nothing}')" ;;
esac
fi

# IDX-771: the CI check named "gate" (post-merge tests) must be green before the feed moves. Pending retries; red refuses.
# IDX-1634: with Actions off that check can never exist; the same question is answered from the local proof record.
GATE_MODE="$(node "$HERE/local-proof.mjs" mode 2>/dev/null)"; GATE_MODE="${GATE_MODE:-local}"
if [ "$GATE_MODE" = local ]; then
  NEED=full-gate; [ "$LIVE_REQ" = true ] && NEED=pretag   # IDX-1638: the full-gate record is the proof while the live switch is off; on, it is the pre-tag live run as before
  PARGS=(check "$SHA" --need "$NEED"); [ -n "$OVERRIDE" ] && PARGS+=(--override "$OVERRIDE")
  PLINE="$(node "$HERE/local-proof.mjs" "${PARGS[@]}" 2>&1)"; PRC=$?
  echo "$PLINE"
  say "local proof on ${SHA:0:8}: exit $PRC"
  if [ "$PRC" -ne 0 ]; then
    case "$PLINE" in *FAILED*) refuse "local proof FAILED on ${SHA:0:8}: NOT promoting; the draft stays invisible to users" ;; esac
    not_ready "not proven locally: $(echo "$PLINE" | tail -n1)"
  fi
else
GROW="$(gh api "repos/$REPO/commits/$SHA/check-runs?per_page=100" --jq '[.check_runs[] | select(.name == "gate")] | sort_by(.started_at) | last | "\(.status) \(.conclusion)"' 2>/dev/null)"
say "CI gate on ${SHA:0:8}: ${GROW:-none}"
case "$GROW" in
  "completed success") GATE_V=green ;;
  "completed "*) GATE_V=red ;;
  *) GATE_V=pending ;;
esac
if ! node "$HERE/parallel-policy.mjs" may-promote "$GATE_V" >/dev/null; then
  if [ "$GATE_V" = "red" ]; then refuse "CI gate is ${GROW} on ${SHA:0:8}: NOT promoting; the draft stays invisible to users"; fi
  not_ready "CI gate is ${GROW:-missing} (post-merge gate is not green yet)"
fi
fi

# Never move Latest backwards (a stale re-run must not downgrade users).
ver_gt() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" = "$1" ] && [ "$1" != "$2" ]; }
if [[ "$LATEST" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] && [[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  ver_gt "${LATEST#v}" "$VERSION" && refuse "Latest is $LATEST, newer than $TAG; not moving Latest backwards"
fi

if [ "$DRY" -eq 1 ]; then say "dry run: would publish $TAG (draft=false, make_latest=true)"; echo "RESULT: DRY_RUN (would promote)"; exit 0; fi
out="$(ghr api -X PATCH "repos/$FEED_REPO/releases/$ID" -F draft=false -f make_latest=true -f tag_name="$TAG" -f target_commitish=main --jq '"published \(.tag_name) draft=\(.draft) prerelease=\(.prerelease)"' 2>&1)" || refuse "publish call failed: $out"
say "$out"
NOW="$(ghr api "repos/$FEED_REPO/releases/latest" --jq .tag_name 2>/dev/null)"
[ "$NOW" = "$TAG" ] || refuse "published but Latest reads '${NOW:-?}', expected $TAG"
say "Latest is $TAG"; echo "RESULT: PROMOTED"
