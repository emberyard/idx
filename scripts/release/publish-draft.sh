#!/usr/bin/env bash
# IDX-771 / IDX-1136: the legacy publish step from .github/workflows-mac/release.yml (draft -> Latest).
# A draft becomes public only when BOTH are true on the tagged commit:
#   1. the CI check named "gate" is green, and
#   2. commit status release/regression is success.
# Pending regression does not publish (the watch waits). Failure does not publish.
# The only waiver is --skip-regression, which a person must type. It prints WAIVED and records
# commit status release/regression-waiver. The coordinator never passes it. promote.sh has no waiver.
#   scripts/release/publish-draft.sh <tag|version> [--skip-regression]
# Result line: RESULT: PROMOTED | ALREADY | NOT_READY (reason) | REFUSED (reason). Exit 0 except REFUSED (1).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${IDX_REPO:-emberyard/idx}"; FEED_REPO="${IDX_FEED_REPO:-emberyard/idx-releases}"
TAG=""; SKIP_REG=0
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-regression) SKIP_REG=1; shift ;;
    -h|--help) sed -n 2,12p "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) TAG="$1"; shift ;;
  esac
done
[ -n "$TAG" ] || { echo "usage: publish-draft.sh <tag|version>" >&2; exit 2; }
case "$TAG" in v*) ;; [0-9]*) TAG="v$TAG" ;; esac
[[ "$TAG" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "bad tag '$TAG'" >&2; exit 2; }
VERSION="${TAG#v}"
CONTEXT="${IDX_REGRESSION_CONTEXT:-release/regression}"
ghr() { if [ -n "${RELEASES_GH_TOKEN:-}" ]; then GH_TOKEN="$RELEASES_GH_TOKEN" gh "$@"; else gh "$@"; fi; }
say() { echo "[publish-draft $(date +%H:%M:%S)] $*"; }
not_ready() { say "NOT READY: $1"; echo "RESULT: NOT_READY ($1)"; exit 0; }
refuse() { say "REFUSED: $1"; echo "RESULT: REFUSED ($1)"; exit 1; }

SHA="$(gh api "repos/$REPO/commits/$TAG" --jq .sha 2>/dev/null)"
[ -n "$SHA" ] || refuse "tag $TAG does not resolve to a commit on $REPO"
say "$TAG = ${SHA:0:8}"

# IDX-852: untagged drafts (tag_name 'untagged-<hash>', name '<tag>') are matched by name; the PATCH sets tag_name so publishing creates the tag.
# IDX-1551: the tag is spliced into the filter (it is checked against ^[A-Za-z0-9._-]+$ above); `gh api` has no --arg, and with it this lookup
# failed silently and promote said "no release yet" for a complete draft (30 Nov, gh 2.53.0).
ROW="$(ghr api "repos/$FEED_REPO/releases?per_page=100" --jq '.[] | select(.tag_name == "'"$TAG"'" or (.draft and .name == "'"$TAG"'")) | "\(.id) \(.draft) \([.assets[] | select(.state == "uploaded") | .name] | sort | join(","))"' 2>/dev/null | head -n1)"
[ -n "$ROW" ] || not_ready "no release $TAG on $FEED_REPO yet (build has not created the draft)"
ID="${ROW%% *}"; rest="${ROW#* }"; DRAFT="${rest%% *}"; ASSETS="${rest#* }"; [ "$ASSETS" = "$rest" ] && ASSETS=""
LATEST="$(ghr api "repos/$FEED_REPO/releases/latest" --jq .tag_name 2>/dev/null)"
if [ "$DRAFT" = "false" ]; then
  if [ "$LATEST" = "$TAG" ]; then say "$TAG is already published as Latest"; echo "RESULT: ALREADY"; exit 0; fi
  refuse "$TAG is published but Latest is '${LATEST:-unknown}'"
fi

WANT="IDX-$VERSION-arm64-mac.zip,IDX-$VERSION-arm64-mac.zip.blockmap,IDX-$VERSION-arm64.dmg,IDX-$VERSION-arm64.dmg.blockmap,latest-mac.yml"
if [ "$ASSETS" != "$WANT" ]; then not_ready "draft assets incomplete (have: ${ASSETS:-none})"; fi
say "draft $ID has all 5 assets"

GROW="$(gh api "repos/$REPO/commits/$SHA/check-runs?per_page=100" --jq '[.check_runs[] | select(.name == "gate")] | sort_by(.started_at) | last | "\(.status) \(.conclusion)"' 2>/dev/null)"
say "CI gate on ${SHA:0:8}: ${GROW:-none}"
case "$GROW" in
  "completed success") GATE_V=green ;;
  "completed "*) GATE_V=red ;;
  *) GATE_V=pending ;;
esac
# IDX-1136: regression on this commit. Pending and failure never publish. --skip-regression is the only waiver.
ST="$(gh api "repos/$REPO/commits/$SHA/statuses?per_page=100" --jq "[.[] | select(.context == \"$CONTEXT\")] | first | .state // \"missing\"" 2>/dev/null)"
say "$CONTEXT on ${SHA:0:8}: ${ST:-unreadable}"
SKIP_ARG=()
[ "$SKIP_REG" = 1 ] && SKIP_ARG=(--skip-regression)
# IDX-1638: with the live switch off the status is not required (parallel-policy.mjs reads the switch and says so).
if [ "$(node "$HERE/../live-switch.mjs" 2>/dev/null)" != true ]; then say "live suites are switched off (IDX-1638): $CONTEXT is not required"; fi
DEC="$(node "$HERE/parallel-policy.mjs" may-publish "$GATE_V" "${ST:-pending}" ${SKIP_ARG[@]+"${SKIP_ARG[@]}"} 2>/dev/null)"; DEC_EC=$?
KIND="$(printf '%s\n' "$DEC" | head -n1)"
WHY="$(printf '%s\n' "$DEC" | tail -n +2)"
if [ "$KIND" = "waived" ]; then
  echo "WAIVED: --skip-regression was typed. $CONTEXT is '${ST:-missing}', not success. Publishing anyway. The coordinator never uses this flag."
  gh api -X POST "repos/$REPO/statuses/$SHA" \
    -f state=success \
    -f context="${CONTEXT}-waiver" \
    -f description="WAIVED: --skip-regression typed by hand (regression was ${ST:-missing})" >/dev/null \
    || say "could not record ${CONTEXT}-waiver (the WAIVED line above still stands)"
elif [ "$DEC_EC" -ne 0 ]; then
  if [ "$KIND" = "wait" ]; then not_ready "${WHY:-NOT PUBLISHED}"; fi
  refuse "${WHY:-NOT PUBLISHED}"
fi

ver_gt() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" = "$1" ] && [ "$1" != "$2" ]; }
if [[ "$LATEST" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] && [[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  ver_gt "${LATEST#v}" "$VERSION" && refuse "Latest is $LATEST, newer than $TAG; not moving Latest backwards"
fi

out="$(ghr api -X PATCH "repos/$FEED_REPO/releases/$ID" -F draft=false -f make_latest=true -f tag_name="$TAG" -f target_commitish=main --jq '"published \(.tag_name) draft=\(.draft)"' 2>&1)" || refuse "publish call failed: $out"
say "$out"
NOW="$(ghr api "repos/$FEED_REPO/releases/latest" --jq .tag_name 2>/dev/null)"
[ "$NOW" = "$TAG" ] || refuse "published but Latest reads '${NOW:-?}', expected $TAG"
say "Latest is $TAG"; echo "RESULT: PROMOTED"
