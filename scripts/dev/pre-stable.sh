#!/bin/bash
# IDX-1275: what to run before a stable release (on demand, not per change, not daily). It only LISTS; nothing here starts a suite.
#   scripts/dev/pre-stable.sh
# 1. The daily run on the release commit, green:      scripts/dev/daily.sh <report> --sweep
# 2. A build:                                         pnpm build
# 3. The live suites below (scratch IDX Dev, fake CLIs), one at a time behind the live lock:  pnpm live:affected --full
# 4. The release script and its own checks:           node scripts/release/release.mjs <version> --ticket IDX-n (docs/DEVELOPING.md "Release")
#    IDX-1634: with GitHub Actions off the release scripts read a LOCAL proof record (scripts/release/local-proof.mjs), written only by the real full gate
#    (`node scripts/release/local-proof.mjs gate`) and the pre-tag run (`node scripts/release/pretag-check.mjs`) on a clean checkout of the exact commit.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
echo "Before a stable release:"
echo "  1. scripts/dev/daily.sh <report> --sweep        (must be GREEN on the release commit)"
echo "  2. pnpm build"
echo "  3. live suites: switched off (IDX-1638, scripts/live-switch.mjs); nothing to run here"
echo "  4. node scripts/release/release.mjs <version> --ticket IDX-n   (Actions off: it proves the PR head with node scripts/release/local-proof.mjs gate)"
echo ""
# IDX-1638: with the switch off the live list is not printed. Turned back on, it lists the suites again.
if [ "$(node "$ROOT/scripts/live-switch.mjs")" = true ]; then
  echo "Live suites (scripts/live/select-suites.mjs --full):"
  node "$ROOT/scripts/live/select-suites.mjs" --full --no-worktree 2>/dev/null | sed 's/^/  live:/'
else
  echo "live suites are switched off (IDX-1638)"
fi
