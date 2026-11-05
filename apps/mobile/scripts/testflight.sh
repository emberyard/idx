#!/usr/bin/env bash
# IDX-674: archive + upload apps/mobile to TestFlight. Needs an App Store Connect API key
# (App Manager role). Never prints secrets. Usage: scripts/testflight.sh
# Vault secrets expected: asc-api-key-id, asc-api-issuer-id, asc-api-key-p8 (GCP project universal-agent-access)
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
TEAM=83QS27FD9B
BUNDLE=dev.emberyard.idx.phone
OUT="$(mktemp -d)/idx-testflight"; rm -rf "$OUT"; mkdir -p "$OUT" ~/.appstoreconnect/private_keys
V="env CLOUDSDK_CONFIG=$HOME/.config/claude-vault/gcloud gcloud secrets versions access latest --project universal-agent-access --secret"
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
[ -d ios/IDX.xcworkspace ] || npx expo prebuild --platform ios --no-install
AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY_FILE" -authenticationKeyID "$KEY_ID" -authenticationKeyIssuerID "$ISSUER")
PLIST=ios/IDX/Info.plist; OLDV="$(/usr/libexec/PlistBuddy -c "Print :CFBundleVersion" "$PLIST")"
OLDMV="$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$PLIST")"
trap '/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $OLDV" "$PLIST"; /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $OLDMV" "$PLIST"; cp "$SAVE/app.json" "$HERE/app.json"; cp "$SAVE/appInfo.ts" "$HERE/src/appInfo.ts"; rm -rf "$SAVE"' EXIT
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $MV" "$PLIST"   # prebuild may have written an older app.json version
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$PLIST"   # Info.plist hardcodes 1, so set it per upload
xcodebuild -workspace ios/IDX.xcworkspace -scheme IDX -configuration Release \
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
