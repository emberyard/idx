#!/usr/bin/env bash
# IDX-674: archive + upload apps/mobile to TestFlight. Needs an App Store Connect API key
# (App Manager role). Never prints secrets. Usage: scripts/testflight.sh [--nightly]
# Vault secrets expected: asc-api-key-id, asc-api-issuer-id, asc-api-key-p8 (GCP project from IDX_VAULT_PROJECT, required)
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
# IDX-1358: `testflight.sh --nightly` uploads the IDX Nightly app (dev.emberyard.idx.phone.nightly, scheme IDXNightly) instead,
# internal testing only. Its project is generated for Nightly (update address, certificate, runtime), so it lives in nightly-build.mjs.
if [ "${1:-}" = "--nightly" ]; then shift; exec node "$HERE/scripts/nightly-build.mjs" --testflight "$@"; fi
TEAM=83QS27FD9B
BUNDLE=dev.emberyard.idx.phone
OUT="$(mktemp -d)/idx-testflight"; rm -rf "$OUT"; mkdir -p "$OUT" ~/.appstoreconnect/private_keys
V="env CLOUDSDK_CONFIG=${IDX_VAULT_GCLOUD_CONFIG:?set IDX_VAULT_GCLOUD_CONFIG to your gcloud config folder} gcloud secrets versions access latest --project ${IDX_VAULT_PROJECT:?set IDX_VAULT_PROJECT to your GCP secret-manager project} --secret"
KEY_ID="$($V asc-api-key-id)"; ISSUER="$($V asc-api-issuer-id)"
[ -n "$KEY_ID" ] && [ -n "$ISSUER" ] || { echo "ASC key missing in vault" >&2; exit 1; }
KEY_FILE="$HOME/.appstoreconnect/private_keys/AuthKey_${KEY_ID}.p8"
$V asc-api-key-p8 > "$KEY_FILE"; chmod 600 "$KEY_FILE"
cd "$HERE"
BUILD="$(date +%y%m%d%H%M)"   # monotonically increasing build number
# IDX-960: marketing version = the release version (apps/desktop/package.json, or IDX_MARKETING_VERSION), never the placeholder in app.json.
# The same number goes into APP_VERSION (what the phone tells the Mac). app.json and appInfo.ts are stamped for the build and restored on exit.
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
MV="${IDX_MARKETING_VERSION:-$(node "$REPO_ROOT/scripts/release/phone-version.mjs" print)}"
[[ "$MV" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "bad marketing version '$MV'" >&2; exit 1; }
SAVE="$(mktemp -d)"; cp "$HERE/app.json" "$SAVE/app.json"; cp "$HERE/src/appInfo.ts" "$SAVE/appInfo.ts"
trap 'cp "$SAVE/app.json" "$HERE/app.json"; cp "$SAVE/appInfo.ts" "$HERE/src/appInfo.ts"; rm -rf "$SAVE"' EXIT
node "$REPO_ROOT/scripts/release/phone-version.mjs" stamp "$MV" >/dev/null || exit 1
if [ ! -d ios/IDX.xcworkspace ]; then
  npx expo prebuild --platform ios --no-install
  # --no-install skips CocoaPods, so there is no workspace yet. Use a clean Ruby env: an rvm GEM_PATH breaks Homebrew's pod.
  (cd ios && env -u GEM_PATH -u GEM_HOME -u RUBYOPT -u RUBYLIB PATH="/opt/homebrew/bin:$PATH" pod install)
fi
[ -d ios/IDX.xcworkspace ] || { echo "no ios/IDX.xcworkspace after prebuild" >&2; exit 1; }
AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY_FILE" -authenticationKeyID "$KEY_ID" -authenticationKeyIssuerID "$ISSUER")
PLIST=ios/IDX/Info.plist
# Apple refuses the upload (90683) if a purpose string is missing: stop before spending minutes on an archive.
for K in NSMicrophoneUsageDescription NSPhotoLibraryUsageDescription NSSpeechRecognitionUsageDescription NSCameraUsageDescription; do
  /usr/libexec/PlistBuddy -c "Print :$K" "$PLIST" >/dev/null 2>&1 || { echo "Info.plist lacks $K: regenerate ios/ (move it aside) after fixing app.json" >&2; rm -f "$KEY_FILE"; exit 1; }
done
OLDV="$(/usr/libexec/PlistBuddy -c "Print :CFBundleVersion" "$PLIST")"
OLDMV="$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$PLIST")"
trap '/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $OLDV" "$PLIST"; /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $OLDMV" "$PLIST"; cp "$SAVE/app.json" "$HERE/app.json"; cp "$SAVE/appInfo.ts" "$HERE/src/appInfo.ts"; rm -rf "$SAVE"' EXIT
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $MV" "$PLIST"   # prebuild may have written an older app.json version
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$PLIST"   # Info.plist hardcodes 1, so set it per upload
xcodebuild -jobs 8 -workspace ios/IDX.xcworkspace -scheme IDX -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$OUT/IDX.xcarchive" \
  DEVELOPMENT_TEAM=$TEAM CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$BUILD" MARKETING_VERSION="$MV" "${AUTH[@]}" archive
cat > "$OUT/ExportOptions.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>teamID</key><string>$TEAM</string>
<key>destination</key><string>upload</string><key>signingStyle</key><string>automatic</string></dict></plist>
PL
[ "${ARCHIVE_ONLY:-0}" = 1 ] && { rm -f "$KEY_FILE"; echo "archive ok: $OUT/IDX.xcarchive"; exit 0; }
# destination=upload exports and uploads to App Store Connect in one step
xcodebuild -exportArchive -archivePath "$OUT/IDX.xcarchive" -exportOptionsPlist "$OUT/ExportOptions.plist" \
  -exportPath "$OUT/export" "${AUTH[@]}"
rm -f "$KEY_FILE"
echo "Uploaded version $MV build $BUILD of $BUNDLE. Add it to an internal group in App Store Connect > TestFlight."
