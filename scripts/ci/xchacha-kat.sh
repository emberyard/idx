#!/bin/sh
# IDX-1185: known-answer check for the notification service extension's XChaCha20-Poly1305.
#
# Pull-request CI (.github/workflows/ci.yml) runs on ubuntu-latest only. It has no macOS runner.
# Hosted macos-15 jobs (mac-probe.yml, release-dryrun-hosted.yml) are manual and must not start
# on a pull request. Self-hosted macOS runs release.yml and nightly.yml, not pull requests.
# Run this on a Mac when any of these change:
#   apps/mobile/targets/IdxNotificationService/XChaCha.swift
#   apps/mobile/native-tests/XChaChaKAT.swift
#   apps/mobile/native-tests/xchacha-vectors.json
#
#   sh scripts/ci/xchacha-kat.sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
SWIFT_SRC="$ROOT/apps/mobile/targets/IdxNotificationService/XChaCha.swift"
KAT_SRC="$ROOT/apps/mobile/native-tests/XChaChaKAT.swift"
VECTORS="$ROOT/apps/mobile/native-tests/xchacha-vectors.json"
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
swiftc -framework Security -o "$OUT/xchacha-kat" "$SWIFT_SRC" "$KAT_SRC"
"$OUT/xchacha-kat" "$VECTORS"
