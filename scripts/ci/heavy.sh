#!/bin/bash
# ticket 1386: run one heavy CI step on the owner's Mac so the Mac stays usable.  bash scripts/ci/heavy.sh <command> [args...]
#  - The runner takes one job at a time (one registered runner = one job). This also takes a heavy slot: when IDX_SLOT_SH names an executable
#    slot limiter (the same one the local gate uses), the command waits for a slot like any other heavy job on this Mac. Without it the command
#    runs at low priority (nice 10) with capped test workers.
#  - Test HOME is a fresh folder in the job's temp dir (TMPDIR is left alone): anything that resolves ~ (app data, Library, keychains, settings) lands there and is
#    wiped with the job. ~/Library/Application Support/IDX*, /Applications/IDX.app and the Nightly app are never the target.
#  - The runner is the owner's login user on his desk Mac: anything started here can show a dialog. A temp HOME has no login keychain, so
#    a process that asks the keychain gets "Keychain Not Found": headless Chrome must run with --use-mock-keychain --password-store=basic.
#  - Refuses to run outside the runner's work folder, and inside the Nightly updater's worktree (~/idx-wt/nightly).
set -uo pipefail
[ $# -ge 1 ] || { echo "usage: heavy.sh <command> [args...]"; exit 2; }
REAL_HOME="${IDX_CI_RUNNER_HOME:-$HOME}"
here="$(pwd -P)"
case "$here/" in
  "$REAL_HOME/idx-wt/nightly/"*) echo "::error::heavy.sh: refusing to run in the Nightly updater's worktree ($here)"; exit 2 ;;
esac
if [ -n "${RUNNER_WORKSPACE:-}" ]; then
  work="$(cd "$(dirname "$RUNNER_WORKSPACE")" && pwd -P)"
  case "$here/" in "$work/"*) ;; *) echo "::error::heavy.sh: $here is outside the runner's work folder $work"; exit 2 ;; esac
fi

export VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-5}" JEST_WORKERS="${JEST_WORKERS:-5}" UV_THREADPOOL_SIZE="${UV_THREADPOOL_SIZE:-8}"
if [ -n "${RUNNER_TEMP:-}" ]; then
  # TMPDIR stays the system's short per-user temp: tests that print paths truncate long ones (a TMPDIR under _work/_temp failed
  # project-cards and sandbox-projects in the host suite on 24 Nov).
  export HOME="$RUNNER_TEMP/home"
  mkdir -p "$HOME"
  # git reads ~/.gitconfig; tests that make throwaway repos need an identity.
  git config --global user.name ci >/dev/null 2>&1; git config --global user.email ci@localhost >/dev/null 2>&1
fi

if [ -n "${IDX_SLOT_SH:-}" ] && [ -x "$IDX_SLOT_SH" ]; then exec "$IDX_SLOT_SH" nice -n 10 "$@"; fi
exec nice -n 10 "$@"
