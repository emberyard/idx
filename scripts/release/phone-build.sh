#!/usr/bin/env bash
# IDX-866: build and upload the phone app (apps/mobile) to TestFlight from a merged commit. Runs on Rahul's Mac (needs Xcode, CocoaPods and the vault
# for the App Store Connect key, same as apps/mobile/scripts/testflight.sh). release.mjs starts it in the background right after the merge when
# scripts/release/phone-policy.mjs says phone code changed, so it overlaps the desktop build.
#   scripts/release/phone-build.sh <merge-sha> [--background] [--dry-run]
# It works in its own detached worktree at <merge-sha> (default ~/idx-wt/phone-<sha8>), never in the checkout that is releasing. It does not touch the
# desktop release; a failure here only writes the log. Log: ${IDX_PHONE_LOG_DIR:-/tmp}/idx-phone-<sha8>.log
set -uo pipefail
SHA=""; BG=0; DRY=0
for a in "$@"; do case "$a" in --background) BG=1 ;; --dry-run) DRY=1 ;; -*) echo "unknown option $a" >&2; exit 2 ;; *) SHA="$a" ;; esac; done
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: phone-build.sh <40-char merge sha> [--background] [--dry-run]" >&2; exit 2; }
S8="${SHA:0:8}"; HERE="$(cd "$(dirname "$0")/../.." && pwd)"
WT="${IDX_PHONE_WT:-$HOME/idx-wt/phone-$S8}"; LOG="${IDX_PHONE_LOG_DIR:-/tmp}/idx-phone-$S8.log"
if [ "$DRY" = 1 ]; then echo "would run in $WT at $SHA: pnpm install, pod install, apps/mobile/scripts/testflight.sh; log $LOG"; exit 0; fi
if [ "$BG" = 1 ]; then
  nohup bash "$0" "$SHA" > "$LOG" 2>&1 < /dev/null &
  echo "phone build started in the background (pid $!), log: $LOG"
  exit 0
fi
ts() { echo "$(date +%H:%M:%S) $*"; }
git -C "$HERE" fetch origin main >/dev/null 2>&1 || true
git -C "$HERE" cat-file -e "$SHA^{commit}" 2>/dev/null || { ts "commit $SHA is not here; git fetch origin main"; exit 1; }
[ -d "$WT" ] || git -C "$HERE" worktree add --detach "$WT" "$SHA" || { ts "could not create worktree $WT"; exit 1; }
ts "pnpm install"; pnpm --dir "$WT" install --frozen-lockfile >"$LOG.install" 2>&1 || { ts "install failed, see $LOG.install"; exit 1; }
ts "pod install (without ANTHROPIC_API_KEY in the environment)"
(cd "$WT/apps/mobile/ios" 2>/dev/null && env -u ANTHROPIC_API_KEY pod install >"$LOG.pod" 2>&1) || ts "pod install exit $? (see $LOG.pod); testflight.sh may prebuild"
ts "testflight.sh"
if (cd "$WT/apps/mobile" && bash scripts/testflight.sh); then ts "TESTFLIGHT OK $S8"; else ts "TESTFLIGHT FAILED $S8"; exit 1; fi
