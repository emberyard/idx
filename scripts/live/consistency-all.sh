#!/bin/sh
# IDX-1551: `pnpm live:consistency [outDir] [--shots]` runs both checks and exits non-zero if either fails.
# pnpm appends the extra arguments to the end of a package.json script line, so they must go to a script that forwards them.
HERE="$(cd "$(dirname "$0")" && pwd)"
node "$HERE/consistency-check.mjs" "$@"; r1=$?
node --no-warnings "$HERE/consistency-sweep-check.mjs" "$@"; r2=$?
[ "$r1" -ne 0 ] && exit "$r1"
exit "$r2"
