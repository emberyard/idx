#!/usr/bin/env bash
# IDX-100: remove build-output .app bundles from LaunchServices so `open -a IDX` can only ever mean /Applications/IDX.app.
# Building (electron-builder) registers every produced IDX.app; on the self-hosted runner those piled up (26 copies in v0.1.13)
# and `open -a IDX` launched a CI build copy. Called from: release.yml (always-run cleanup step) and
# apps/desktop `package:dir` (local builds). Unregisters only; never deletes files and never touches /Applications.
# Plain bash (no process substitution), so it also runs when started with sh.
# Usage: scripts/unregister-built-apps.sh <dir> [<dir>...]   (always exits 0: cleanup must not fail a build/release)
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
[ -x "$LSREGISTER" ] || { echo "unregister-built-apps: lsregister not found, nothing to do"; exit 0; }
N=0
LIST=$(mktemp) || exit 0
trap 'rm -f "$LIST"' EXIT
for ROOT in "$@"; do
  [ -d "$ROOT" ] || continue
  find "$ROOT" -name '*.app' -type d -not -path '*/node_modules/*' -prune -print0 2>/dev/null > "$LIST"
  while IFS= read -r -d '' APP; do
    case "$(cd "$APP/.." && pwd -P)/$(basename "$APP")" in /Applications/*) continue ;; esac
    if "$LSREGISTER" -u "$APP" >/dev/null 2>&1; then echo "unregistered $APP"; N=$((N + 1)); else echo "could not unregister $APP (ignored)"; fi
  done < "$LIST"
done
echo "unregister-built-apps: $N bundle(s) unregistered"
exit 0
