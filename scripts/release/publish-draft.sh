#!/usr/bin/env bash
# IDX-771: the legacy publish step from .github/workflows/release.yml (draft -> Latest), as its own command so
# release-watch can run it AFTER the post-merge CI gate is green. It does not require release/regression
# (that gate is promote.sh). It refuses unless the CI check named "gate" is green, so the live feed cannot move early.
#   scripts/release/publish-draft.sh <tag|version>
# Result line: RESULT: PROMOTED | ALREADY | NOT_READY (reason) | REFUSED (reason). Exit 0 except REFUSED (1).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${IDX_REPO:-emberyard/idx}"; FEED_REPO="${IDX_FEED_REPO:-emberyard/idx-releases}"
TAG=""
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) sed -n 2,8p "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) TAG="$1"; shift ;;
  esac
done
[ -n "$TAG" ] || { echo "usage: publish-draft.sh <tag|version>" >&2; exit 2; }
case "$TAG" in v*) ;; [0-9]*) TAG="v$TAG" ;; esac
printf '%s' "$TAG" | grep -Eq '^[A-Za-z0-9._-]+$' || { echo "bad tag '$TAG'" >&2; exit 2; }
VERSION="${TAG#v}"
ghr() { if [ -n "${RELEASES_GH_TOKEN:-}" ]; then GH_TOKEN="$RELEASES_GH_TOKEN" gh "$@"; else gh "$@"; fi; }
say() { echo "[publish-draft $(date +%H:%M:%S)] $*"; }
not_ready() { say "NOT READY: $1"; echo "RESULT: NOT_READY ($1)"; exit 0; }
refuse() { say "REFUSED: $1"; echo "RESULT: REFUSED ($1)"; exit 1; }

SHA="$(gh api "repos/$REPO/commits/$TAG" --jq .sha 2>/dev/null)"
[ -n "$SHA" ] || refuse "tag $TAG does not resolve to a commit on $REPO"
say "$TAG = ${SHA:0:8}"

# IDX-852: untagged drafts (tag_name 'untagged-<hash>', name '<tag>') are matched by name; the PATCH sets tag_name so publishing creates the tag.
ROW="$(ghr api "repos/$FEED_REPO/releases?per_page=100" --jq ".[] | select(.tag_name == \"$TAG\" or (.draft and .name == \"$TAG\")) | \"\\(.id) \\(.draft) \\([.assets[] | select(.state == \"uploaded\") | .name] | sort | join(\",\"))\"" 2>/dev/null | head -n1)"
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
if ! node "$HERE/parallel-policy.mjs" may-promote "$GATE_V" >/dev/null; then
  if [ "$GATE_V" = "red" ]; then refuse "CI gate is ${GROW} on ${SHA:0:8}: NOT publishing; the draft stays invisible to users"; fi
  not_ready "CI gate is ${GROW:-missing} (post-merge gate is not green yet)"
fi

ver_gt() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" = "$1" ] && [ "$1" != "$2" ]; }
if printf '%s' "$LATEST" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' && printf '%s' "$TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
  ver_gt "${LATEST#v}" "$VERSION" && refuse "Latest is $LATEST, newer than $TAG; not moving Latest backwards"
fi

out="$(ghr api -X PATCH "repos/$FEED_REPO/releases/$ID" -F draft=false -f make_latest=true -f tag_name="$TAG" -f target_commitish=main --jq '"published \(.tag_name) draft=\(.draft)"' 2>&1)" || refuse "publish call failed: $out"
say "$out"
NOW="$(ghr api "repos/$FEED_REPO/releases/latest" --jq .tag_name 2>/dev/null)"
[ "$NOW" = "$TAG" ] || refuse "published but Latest reads '${NOW:-?}', expected $TAG"
say "Latest is $TAG"; echo "RESULT: PROMOTED"
