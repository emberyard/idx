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
[ -d ios/IDX.xcworkspace ] || npx expo prebuild --platform ios --no-install
AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY_FILE" -authenticationKeyID "$KEY_ID" -authenticationKeyIssuerID "$ISSUER")
PLIST=ios/IDX/Info.plist; OLDV="$(/usr/libexec/PlistBuddy -c "Print :CFBundleVersion" "$PLIST")"
trap '/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $OLDV" "$PLIST"' EXIT
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$PLIST"   # Info.plist hardcodes 1, so set it per upload
xcodebuild -workspace ios/IDX.xcworkspace -scheme IDX -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$OUT/IDX.xcarchive" \
  DEVELOPMENT_TEAM=$TEAM CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$BUILD" "${AUTH[@]}" archive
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
echo "Uploaded build $BUILD of $BUNDLE. Add it to an internal group in App Store Connect > TestFlight."
