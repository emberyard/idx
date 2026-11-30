#!/bin/bash
# IDX-1282: the ONLY step that uploads a locally built release (scripts/release/local-release.sh makes it). Owner's decision.
#   scripts/release/local-publish.sh <version> [--out <dir>] [--yes-publish]
# Without --yes-publish it prints exactly what it would upload and where, then stops (exit 2).
# With it: creates a DRAFT release v<version> on emberyard/idx-releases (invisible to users) and uploads the five files. It does NOT make
# the release Latest: that is scripts/release/promote.sh <version>, a separate step. It refuses a dry-run build, an unready build, or a
# build that is not notarized. The tag v<version> on emberyard/idx is pushed by hand, not here.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; LIB="$HERE/local-release-lib.mjs"
VERSION=""; OUT=""; YES=0
while [ $# -gt 0 ]; do case "$1" in --out) OUT="$2"; shift 2 ;; --yes-publish) YES=1; shift ;; -h|--help) sed -n 2,7p "$0"; exit 0 ;; -*) echo "unknown option $1" >&2; exit 1 ;; *) VERSION="$1"; shift ;; esac; done
[ -n "$VERSION" ] || { echo "usage: local-publish.sh <version> [--out <dir>] [--yes-publish]" >&2; exit 1; }
VERSION="${VERSION#v}"; REPO_FEED="${IDX_FEED_REPO:-emberyard/idx-releases}"; TAG="v$VERSION"
[ -n "$OUT" ] || OUT="$(node --input-type=module -e "import {defaultOutDir} from '$LIB'; console.log(defaultOutDir('$VERSION'))")"
refuse() { echo "REFUSED: $1" >&2; exit 1; }
[ -f "$OUT/manifest.json" ] || refuse "no manifest.json in $OUT (run local-release.sh first)"
mf() { node -p "JSON.parse(require('fs').readFileSync('$OUT/manifest.json','utf8')).$1"; }
[ "$(mf version)" = "$VERSION" ] || refuse "the folder holds version $(mf version), not $VERSION"
[ "$(mf dryRun)" = false ] || refuse "$VERSION is a dry-run build; a dry run is never published"
[ "$(mf ready)" = true ] || refuse "the build is not marked ready (see $OUT/verify.txt)"
[ "$(mf notarized)" = true ] || refuse "the build is not notarized; users would see a Gatekeeper warning"
node "$LIB" feed-check "$OUT" "$VERSION" || refuse "the feed does not match the files"
( cd "$OUT" && shasum -a 256 -c SHA256SUMS >/dev/null ) || refuse "SHA256SUMS does not match the files"
NOTES=""; [ -f "$OUT/release-notes.md" ] && NOTES="$OUT/release-notes.md"
echo "Would upload (commit $(mf commit | cut -c1-9)):"
node --input-type=module -e "import {publishPlan} from '$LIB'; console.log(publishPlan({version:'$VERSION',dir:'$OUT',repo:'$REPO_FEED',notesFile:'$NOTES'}).map(l=>'  '+l).join('\n'))"
[ $YES = 1 ] || { echo; echo "Nothing was uploaded. Add --yes-publish to do it."; exit 2; }
gh api "repos/$REPO_FEED/releases?per_page=100" --jq ".[] | select(.tag_name == \"$TAG\" or (.draft and .name == \"$TAG\")) | .id" | grep -q . && refuse "a release $TAG already exists on $REPO_FEED; not touching it"
gh release create "$TAG" --repo "$REPO_FEED" --draft --title "$TAG" ${NOTES:+--notes-file "$NOTES"} || refuse "could not create the draft"
FILES=(); for f in $(node --input-type=module -e "import {expectedAssets} from '$LIB'; console.log(expectedAssets('$VERSION').join(' '))"); do FILES+=("$OUT/$f"); done
gh release upload "$TAG" "${FILES[@]}" --repo "$REPO_FEED" --clobber || refuse "upload failed; the draft is left as is"
ID="$(gh api "repos/$REPO_FEED/releases?per_page=100" --jq ".[] | select(.tag_name == \"$TAG\" or (.draft and .name == \"$TAG\")) | .id" | head -1)"
N="$(gh api "repos/$REPO_FEED/releases/$ID" --jq '.assets | length')"; [ "$N" = 5 ] || refuse "draft has $N assets, expected 5"
echo "Draft $TAG on $REPO_FEED has 5 assets. Still a draft. To make it Latest: scripts/release/promote.sh $TAG"
