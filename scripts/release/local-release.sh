#!/bin/bash
# IDX-1282: cut a stable IDX desktop build entirely on this Mac (no GitHub Actions). It builds, signs, notarizes, staples, packages and
# writes the update-feed files into an output folder OUTSIDE the repo. It never uploads, tags, pushes or publishes (that is local-publish.sh).
#
#   scripts/release/local-release.sh [--commit <ref>] [--version <x.y.z-dryrun>] [--out <dir>] [--no-notarize] [--live-checks]
#                                    [--skip-checks] [--no-fetch] [--allow-off-main] [--keep-work]
#
#   --commit      what to build (default origin/dev). A real release needs a commit that is on origin/main (or --allow-off-main).
#   --version     dry-run only: a version ending in -dryrun (for example 0.1.89-dryrun). Without it the version is apps/desktop/package.json
#                 at that commit, exactly as the old tag-matches-version step required, and it needs a changelog entry.
#   --out         output folder (default ~/Library/Caches/idx-release/<version>/).
#   --no-notarize build and sign only; the result is labelled NOT NOTARIZED and the script exits 3.
#   --live-checks also run `pnpm live:affected --full` (the live suites) before the build is called ready.
#   --skip-checks skip typecheck and unit suites (never for a real release; recorded in the manifest).
# Heavy steps run through IDX_HEAVY_GATE (a script that runs its arguments when a slot is free, e.g. scratchpad slot.sh) when it is set.
# Secrets come from the GCP vault (needs IDX_VAULT_PROJECT and IDX_VAULT_GCLOUD_CONFIG set) and are never printed or written to the repo.
# Exit codes: 0 ready; 3 built and signed but NOT notarized; 4 cannot sign; 5 a check failed; 1 anything else.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"; LIB="$HERE/local-release-lib.mjs"
COMMIT=origin/dev; OVERRIDE=""; OUT=""; NOTARIZE=1; LIVE=0; CHECKS=1; FETCH=1; OFFMAIN=0; KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --commit) COMMIT="$2"; shift 2 ;; --version) OVERRIDE="$2"; shift 2 ;; --out) OUT="$2"; shift 2 ;;
    --no-notarize) NOTARIZE=0; shift ;; --live-checks) LIVE=1; shift ;; --skip-checks) CHECKS=0; shift ;;
    --no-fetch) FETCH=0; shift ;; --allow-off-main) OFFMAIN=1; shift ;; --keep-work) KEEP=1; shift ;;
    -h|--help) sed -n 2,19p "$0"; exit 0 ;; *) echo "unknown option $1 (see --help)" >&2; exit 1 ;;
  esac
done
# IDX-1638: --live-checks is skipped while the live switch is off (scripts/live-switch.mjs); the manifest then says liveChecks:false.
if [ $LIVE = 1 ] && [ "$(node "$REPO/scripts/live-switch.mjs")" != true ]; then echo "live suites are switched off (IDX-1638): --live-checks skipped"; LIVE=0; fi
CACHE="$HOME/Library/Caches/idx-release"; WORK="${IDX_RELEASE_WORK:-$CACHE/work}"
T0=$(date +%s); STEPS=()
say() { echo "[local-release $(date +%H:%M:%S)] $*"; }
die() { say "STOP: $1"; exit "${2:-1}"; }
heavy() { if [ -n "${IDX_HEAVY_GATE:-}" ] && [ -x "$IDX_HEAVY_GATE" ]; then "$IDX_HEAVY_GATE" "$@"; else "$@"; fi; }
mark() { STEPS+=("$1 $(( $(date +%s) - T_STEP ))s"); }
begin() { T_STEP=$(date +%s); say "== $1"; }

# ---- 1. which commit and which version ----
begin "1 commit and version"
[ $FETCH = 1 ] && { git -C "$REPO" fetch -q origin 2>&1 | tail -2; git -C "$REPO" fetch -q origin main 2>/dev/null; }
SHA="$(git -C "$REPO" rev-parse --verify "$COMMIT^{commit}" 2>/dev/null)" || die "cannot resolve commit '$COMMIT'"
REPOVER="$(git -C "$REPO" show "$SHA:apps/desktop/package.json" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version')"
RES="$(node "$LIB" resolve-version "$REPOVER" "$OVERRIDE")" || die "version: see message above"
VERSION="$(printf %s "$RES" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version')"
DRY="$(printf %s "$RES" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).dryRun')"
[ -n "$OUT" ] || OUT="$(node --input-type=module -e "import {defaultOutDir} from '$LIB'; console.log(defaultOutDir('$VERSION'))")"
case "$OUT" in "$REPO"|"$REPO"/*) die "the output folder must be outside the repo ($REPO)" ;; esac
say "commit ${SHA:0:9}, repo version $REPOVER, building $VERSION (dry run: $DRY), output $OUT"
if [ "$DRY" = false ] && [ $OFFMAIN = 0 ]; then
  git -C "$REPO" merge-base --is-ancestor "$SHA" origin/main 2>/dev/null || die "a real release must be a commit on origin/main (${SHA:0:9} is not). Use --allow-off-main only if you know why; or --version X-dryrun for a trial."
fi
mark "commit-and-version"

# ---- 2. clean checkout, install ----
begin "2 clean checkout and install"
if [ ! -d "$WORK" ]; then mkdir -p "$(dirname "$WORK")"; git -C "$REPO" worktree add -q --detach "$WORK" "$SHA" || die "cannot create the build worktree $WORK"
else
  [ -z "$(git -C "$WORK" status --porcelain --untracked-files=no)" ] || die "$WORK has local changes; refusing to build over them"
  git -C "$WORK" checkout -q --detach "$SHA" || die "cannot check out $SHA in $WORK"
fi
[ "$(git -C "$WORK" rev-parse HEAD)" = "$SHA" ] || die "build worktree is not at $SHA"
for d in apps/desktop/release apps/desktop/out; do [ -d "$WORK/$d" ] && rm -rf "${WORK:?}/$d"; done
export npm_config_store_dir="${npm_config_store_dir:-$CACHE/pnpm-store}"
heavy pnpm --dir "$WORK" install --frozen-lockfile > "$CACHE/install.log" 2>&1 || { tail -15 "$CACHE/install.log"; die "pnpm install failed (log $CACHE/install.log)"; }
if [ "$DRY" = false ]; then node "$WORK/scripts/release-notes.ts" --check || die "no changelog entry for $VERSION"; fi
mark "checkout-and-install"

# ---- 3. credentials (names only in the log) ----
begin "3 signing and notarization credentials"
export CLOUDSDK_CONFIG="${IDX_VAULT_GCLOUD_CONFIG:?set IDX_VAULT_GCLOUD_CONFIG to your gcloud config folder}"
vault() { gcloud secrets versions access latest --project "${IDX_VAULT_PROJECT:?set IDX_VAULT_PROJECT to your GCP secret-manager project}" --secret "$1" 2>/dev/null; }
IDENTITY="${IDX_RELEASE_IDENTITY:-$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"Developer ID Application: \(.*\)"$/\1/p' | head -1)}"
[ -n "$IDENTITY" ] || die "no Developer ID Application identity in the login keychain. Owner: import it (the vault holds dev-apple-developer-id-p12)." 4
say "signing identity: Developer ID Application: $IDENTITY (the certificate stays in the keychain)"
KEYFILE=""; NOTARY=none; NOTARY_ENV=()
cleanup() { [ -n "$KEYFILE" ] && rm -f "$KEYFILE"; }; trap cleanup EXIT
if [ $NOTARIZE = 1 ]; then
  KID="$(vault asc-api-key-id)"; ISS="$(vault asc-api-issuer-id)"; KEYFILE="$(mktemp "${TMPDIR:-/tmp}/idx-asc.XXXXXX")"; chmod 600 "$KEYFILE"; vault asc-api-key-p8 > "$KEYFILE"
  if [ "${#KID}" -ge 10 ] && [ "${#ISS}" -ge 32 ] && grep -q "BEGIN PRIVATE KEY" "$KEYFILE"; then
    if xcrun notarytool history --key "$KEYFILE" --key-id "$KID" --issuer "$ISS" --output-format json >/dev/null 2>&1; then
      NOTARY=asc-api-key; NOTARY_ENV=(APPLE_API_KEY="$KEYFILE" APPLE_API_KEY_ID="$KID" APPLE_API_ISSUER="$ISS"); say "notarization: App Store Connect API key accepted by Apple (notarytool history ok)"
    else say "notarization: Apple rejected the App Store Connect API key (notarytool history failed)"; fi
  else say "notarization: vault entries asc-api-key-id / issuer / p8 missing or malformed (id ${#KID} chars, issuer ${#ISS} chars)"; fi
  [ "$NOTARY" = none ] && say "notarization: NOT AVAILABLE; the build will be signed but NOT notarized"
else say "notarization: skipped (--no-notarize)"; fi
mark "credentials"

# ---- 4. typecheck + build (the old workflow's "Typecheck and build") ----
begin "4 typecheck and build"
heavy pnpm --dir "$WORK" typecheck > "$CACHE/typecheck.log" 2>&1 || { tail -20 "$CACHE/typecheck.log"; die "typecheck failed (log $CACHE/typecheck.log)" 5; }
heavy pnpm --dir "$WORK" build > "$CACHE/build.log" 2>&1 || { tail -20 "$CACHE/build.log"; die "build failed (log $CACHE/build.log)" 1; }
mark "typecheck-and-build"

# ---- 5. unit suites in the background while packaging, signing and notarizing run ----
CHECKS_LOG="$CACHE/checks.log"; CHECKS_PID=""; : > "$CHECKS_LOG"
if [ $CHECKS = 1 ]; then
  say "starting pre-stable checks in the background (unit suites$([ $LIVE = 1 ] && echo ' + live suites')); log $CHECKS_LOG"
  ( heavy pnpm --dir "$WORK" -r --no-bail --workspace-concurrency=1 --if-present test -- --maxWorkers=3 && { [ $LIVE = 0 ] || heavy pnpm --dir "$WORK" live:affected --full; } ) > "$CHECKS_LOG" 2>&1 &
  CHECKS_PID=$!
fi

# ---- 6. package, sign, notarize the app (electron-builder; never publishes) ----
begin "6 package, sign$([ "$NOTARY" != none ] && echo ', notarize') the app"
EBARGS=(--mac --arm64 --publish never "-c.extraMetadata.version=$VERSION" "-c.mac.identity=$IDENTITY")
[ "$NOTARY" = none ] && EBARGS+=("-c.mac.notarize=false")
( cd "$WORK/apps/desktop" && env IDX_BUILD_FLAVOR=prod CSC_IDENTITY_AUTO_DISCOVERY=true ${NOTARY_ENV[@]+"${NOTARY_ENV[@]}"} pnpm exec electron-builder "${EBARGS[@]}" ) > "$CACHE/package.log" 2>&1 || { tail -25 "$CACHE/package.log" | sed -E 's/(password|key)[^ ]*/<redacted>/Ig'; die "packaging failed (log $CACHE/package.log)" 1; }
bash "$WORK/scripts/unregister-built-apps.sh" "$WORK/apps/desktop/release" >/dev/null 2>&1
REL="$WORK/apps/desktop/release"
for f in $(node --input-type=module -e "import {expectedAssets} from '$LIB'; console.log(expectedAssets('$VERSION').join(' '))"); do [ -s "$REL/$f" ] || die "missing build output $f (packaging log $CACHE/package.log)"; done
mark "package-and-sign"

# ---- 7. notarize + staple the DMG, refresh blockmap and latest-mac.yml ----
begin "7 DMG: notarize, staple, refresh blockmap and feed"
if [ "$NOTARY" != none ]; then
  # The finalize script is this repo's copy (it knows the API key), not the built commit's, so an older commit can still be released.
( cd "$WORK/apps/desktop" && env "${NOTARY_ENV[@]}" node "$REPO/apps/desktop/scripts/finalize-dmg.ts" release ) > "$CACHE/finalize.log" 2>&1 || { tail -20 "$CACHE/finalize.log"; die "DMG notarization failed (log $CACHE/finalize.log)" 1; }
  grep -E "notarization|staple|validate|blockmap" "$CACHE/finalize.log" | sed 's/^/  /'
else say "DMG left signed but not notarized or stapled"; fi
# release notes into the feed (the update button shows them) and a body file for the release page
NOTES="$OUT/release-notes.md"; mkdir -p "$OUT"
if node "$WORK/scripts/release-notes.ts" "$VERSION" > "$NOTES" 2>"$CACHE/notes.err"; then node "$WORK/scripts/release-notes.ts" "$VERSION" --yml "$REL/latest-mac.yml" >/dev/null; NOTES_STATE=present
else NOTES_STATE="absent ($(head -c 120 "$CACHE/notes.err" | tr '\n' ' '))"; [ "$DRY" = true ] || die "release notes: $NOTES_STATE"; rm -f "$NOTES"; fi
say "release notes: $NOTES_STATE"
mark "dmg-notarize-and-feed"

# ---- 8. output folder: the five assets + checksums + manifest ----
begin "8 output folder $OUT"
mkdir -p "$OUT/logs"
for f in $(node --input-type=module -e "import {expectedAssets} from '$LIB'; console.log(expectedAssets('$VERSION').join(' '))"); do cp -f "$REL/$f" "$OUT/$f"; done
node "$LIB" sums "$OUT" "$VERSION" || die "checksums failed"
node "$LIB" feed-check "$OUT" "$VERSION" || die "the update feed does not match the files"
cp -f "$CACHE"/{install,typecheck,build,package,finalize}.log "$OUT/logs/" 2>/dev/null
mark "collect"

# ---- 9. wait for the checks, verify the shipped artifacts ----
begin "9 checks result and verification"
CHECKS_STATE=skipped
if [ -n "$CHECKS_PID" ]; then if wait "$CHECKS_PID"; then CHECKS_STATE=passed; else CHECKS_STATE=FAILED; fi; cp -f "$CHECKS_LOG" "$OUT/logs/checks.log"; say "checks: $CHECKS_STATE (log $OUT/logs/checks.log)"; [ $CHECKS_STATE = FAILED ] && tail -15 "$CHECKS_LOG"; fi
V="$OUT/verify"; [ -d "$V" ] && { hdiutil detach -quiet "$V/mnt" 2>/dev/null; rm -rf "${V:?}"; }; mkdir -p "$V/app" "$V/mnt"
ditto -x -k "$OUT/IDX-$VERSION-arm64-mac.zip" "$V/app" || die "cannot unzip the shipped zip"
APP="$V/app/IDX.app"; DMG="$OUT/IDX-$VERSION-arm64.dmg"; R="$OUT/verify.txt"; : > "$R"
chk() { local name="$1" out; shift; out="$("$@" 2>&1)"; CHK_RC=$?; { echo "### $name"; echo "\$ $*"; echo "$out"; echo "[exit $CHK_RC]"; echo; } >> "$R"; }
chk "app signature (zip as shipped)" codesign --verify --deep --strict --verbose=2 "$APP"; SIG=$CHK_RC
{ echo "### app identity"; codesign -dvv "$APP" 2>&1 | grep -E "Identifier|Authority|TeamIdentifier|flags|Timestamp|Runtime"; echo; } >> "$R"
chk "dmg signature" codesign --verify --verbose=2 "$DMG"
chk "app Gatekeeper (spctl execute)" spctl --assess --type execute -vv "$APP"; GK_APP=$CHK_RC
chk "dmg Gatekeeper (spctl open)" spctl --assess --type open --context context:primary-signature -vv "$DMG"; GK_DMG=$CHK_RC
chk "app staple ticket" xcrun stapler validate "$APP"; ST_APP=$CHK_RC
chk "dmg staple ticket" xcrun stapler validate "$DMG"; ST_DMG=$CHK_RC
if hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$V/mnt" "$DMG" >/dev/null 2>&1; then
  { echo "### dmg mounts"; ls -1 "$V/mnt"; echo; } >> "$R"; chk "app inside the dmg" codesign --verify --deep --strict "$V/mnt/IDX.app"; MNT=$CHK_RC; hdiutil detach -quiet "$V/mnt" 2>/dev/null
else echo "### dmg mounts: FAILED" >> "$R"; MNT=1; fi
SM="$(node "$LIB" smoke "$APP" 2>&1)"; echo "### launch from the output folder (private data dir, hidden windows)"$'\n'"$SM"$'\n' >> "$R"; case "$SM" in "smoke: ok"*) SMOKE=0 ;; *) SMOKE=1 ;; esac
bash "$WORK/scripts/unregister-built-apps.sh" "$V" >/dev/null 2>&1
cat "$R"
NOTARIZED=false; [ "$NOTARY" != none ] && [ $ST_APP = 0 ] && [ $ST_DMG = 0 ] && [ $GK_APP = 0 ] && NOTARIZED=true
READY=false; [ $SIG = 0 ] && [ $MNT = 0 ] && [ $SMOKE = 0 ] && [ "$CHECKS_STATE" != FAILED ] && READY=true
mark "verify"

# ---- 10. manifest and summary ----
TOTAL=$(( $(date +%s) - T0 ))
M_VERSION="$VERSION" M_SHA="$SHA" M_DRY="$DRY" M_NOTARIZED="$NOTARIZED" M_READY="$READY" M_CHECKS="$CHECKS_STATE" M_LIVE="$LIVE" M_NOTES="$NOTES_STATE" M_ID="$IDENTITY" M_STEPS="${STEPS[*]}" M_TOTAL="$TOTAL" M_OUT="$OUT" M_SIG="$SIG" M_GK="$GK_APP" M_SMOKE="$SMOKE" \
node -e 'const e=process.env;require("fs").writeFileSync(e.M_OUT+"/manifest.json",JSON.stringify({schema:1,version:e.M_VERSION,commit:e.M_SHA,dryRun:e.M_DRY==="true",builtAt:new Date().toISOString(),signedWith:"Developer ID Application: "+e.M_ID,notarized:e.M_NOTARIZED==="true",gatekeeperAcceptsApp:e.M_GK==="0",signatureValid:e.M_SIG==="0",launched:e.M_SMOKE==="0",checks:e.M_CHECKS,liveChecks:e.M_LIVE==="1",releaseNotes:e.M_NOTES.split(" ")[0],ready:e.M_READY==="true",seconds:Number(e.M_TOTAL),steps:e.M_STEPS,uploaded:false},null,2)+"\n")'
say "steps: ${STEPS[*]}; total ${TOTAL}s"
say "output: $OUT"; ls -1 "$OUT" | sed 's/^/  /'
[ $KEEP = 1 ] || true
if [ "$READY" != true ]; then say "NOT READY: see $R and $OUT/logs"; exit 5; fi
if [ "$NOTARIZED" != true ]; then say "BUILT AND SIGNED, BUT NOT NOTARIZED (or Gatekeeper does not accept it). Do not publish this to users. Notarization status: $NOTARY."; exit 3; fi
say "READY: signed, notarized, stapled, verified. Nothing was uploaded. Publishing: scripts/release/local-publish.sh $VERSION --yes-publish (owner's decision)."
exit 0
