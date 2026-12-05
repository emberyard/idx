#!/bin/bash
# IDX-1275: the daily run. Not scheduled yet; meant for a quiet hour (04:00) on the newest dev head, on a machine we own.
#   scripts/dev/daily.sh <report file> [--sweep] [--plan]
# Runs everything the per-change gate (scripts/dev/gate.mjs) leaves out: the full typecheck with test files, every unit suite, the
# guards moved out of the gate (scripts/ci/test-tiers.json, `daily`), the safety set in full, drift:fakes, live:stale, the
# raw-controls lint, the tests of the test tooling and, with --sweep, the real-app sweep (set IDX_REAL_SWEEP to its run.sh).
# Writes one plain report (PASS/FAIL per group, with the failing test names) to <report file>. It never blocks a merge.
# Heavy steps go through $IDX_SLOT when set (e.g. the heavy-job slot script), so the run keeps the Mac usable.
set -uo pipefail
[ -n "${1:-}" ] || { echo "usage: scripts/dev/daily.sh <report file> [--sweep] [--plan] [--only <text>]"; exit 2; }
# IDX-1638: the daily run never starts a live suite (live:stale is a static scan, not a suite). With the switch off, say so once.
if [ "$(node "$(dirname "$0")/../live-switch.mjs")" != true ]; then echo "live suites are switched off (IDX-1638): the daily run covers the fast checks only"; fi
exec node "$(dirname "$0")/daily.mjs" "$@"
