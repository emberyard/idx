#!/bin/bash
# End the live run that holds the runner lock (owner pid and every descendant), then slot dirs
# those pids held, then orphans whose parent is gone and whose command line names this worktree.
# SIGTERM, then SIGKILL. Exact pids only. Prints each one.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
exec node "$HERE/stop-all.mjs" --repo "$ROOT"
