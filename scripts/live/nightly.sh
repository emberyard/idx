#!/bin/bash
# IDX-774: nightly full live set on a clean origin/main checkout in ~/idx-nightly.
# Refuses when `uptime` load is above 8. Does not install a scheduler.
# Hidden windows only (the harness sets IDX_HIDE_WINDOWS). Exit non-zero only when a suite fails alone.
set -u
# IDX-1638: live suites are switched off (scripts/live-switch.mjs); nothing to run, nothing to check out.
if [ "$(node "$(dirname "${BASH_SOURCE[0]}")/../live-switch.mjs")" != true ]; then echo "[nightly] live suites are switched off (IDX-1638)"; exit 0; fi
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(git -C "$HERE/../.." rev-parse --show-toplevel)"
NIGHTLY="${IDX_NIGHTLY_DIR:-$HOME/idx-nightly}"
REPORT_DIR="${IDX_NIGHTLY_REPORT_DIR:-$HOME/Library/Caches/rahul-reset/idx/nightly}"
DATE="$(date +%F)"
mkdir -p "$REPORT_DIR"

LOAD="$(uptime | sed -n 's/.*load averages\{0,1\}: \([0-9.][0-9.]*\).*/\1/p')"
awk -v n="${LOAD:-99}" 'BEGIN { if (n+0 > 8) exit 1; exit 0 }' || {
  echo "[nightly] refusing: uptime load ${LOAD:-unknown} > 8 (the Mac is already busy)" >&2
  exit 2
}
echo "[nightly] load ${LOAD}; checkout $NIGHTLY"

git -C "$REPO" fetch origin main
if [ -d "$NIGHTLY" ]; then
  TOP="$(git -C "$NIGHTLY" rev-parse --show-toplevel 2>/dev/null || true)"
  if [ "$TOP" != "$NIGHTLY" ]; then echo "[nightly] refusing: $NIGHTLY exists and is not a git checkout" >&2; exit 2; fi
  COMMON="$(cd "$(git -C "$NIGHTLY" rev-parse --git-common-dir)" && pwd)"
  REPO_COMMON="$(cd "$(git -C "$REPO" rev-parse --git-common-dir)" && pwd)"
  if [ "$COMMON" != "$REPO_COMMON" ]; then echo "[nightly] refusing: $NIGHTLY is not a worktree of $REPO" >&2; exit 2; fi
  git -C "$NIGHTLY" checkout --detach origin/main
  git -C "$NIGHTLY" reset --hard origin/main
  git -C "$NIGHTLY" clean -fd
else
  git -C "$REPO" worktree add --detach "$NIGHTLY" origin/main
fi

pnpm --dir "$NIGHTLY" install --frozen-lockfile
pnpm --dir "$NIGHTLY" build

LOG="$(mktemp)"
set +e
pnpm --dir "$NIGHTLY" live:affected --full >"$LOG" 2>&1
PACK_RC=$?
set -e
cat "$LOG"

RESULT="$(mktemp)"
: > "$RESULT"
while IFS= read -r line; do
  case "$line" in
    *FAIL\ live:*)
      s="${line#*FAIL live:}"
      s="${s%% *}"
      printf '%s\n' "$s" >> "$RESULT"
      ;;
  esac
done <"$LOG"

ALONE="$(mktemp)"
: > "$ALONE"
while IFS= read -r s; do
  [ -z "$s" ] && continue
  MAP="$NIGHTLY/scripts/live/suite-map.mjs"
  [ -f "$MAP" ] || MAP="$HERE/suite-map.mjs"
  script="$(node --input-type=module -e 'import { pathToFileURL } from "node:url"; const { RUN_AS } = await import(pathToFileURL(process.argv[1]).href); process.stdout.write(RUN_AS[process.argv[2]] ?? process.argv[2]);' "$MAP" "$s")"
  echo "[nightly] rerun $s alone (live:$script)"
  if bash "$NIGHTLY/scripts/live/live-lock.sh" "$s" pnpm --dir "$NIGHTLY" "live:$script"; then
    echo "[nightly] $s passed alone (load flake)"
  else
    echo "[nightly] $s failed alone (real)"
    printf '%s\n' "$s" >> "$ALONE"
  fi
done <"$RESULT"

# The node program reads the pack-failure and alone-failure lists and writes the report. It exits 1 only for real failures.
node --input-type=module "$HERE/nightly-report.mjs" --write \
  --dir "$REPORT_DIR" --date "$DATE" --repo "$NIGHTLY" --failed "$RESULT" --alone "$ALONE"
RC=$?
rm -f "$LOG" "$RESULT" "$ALONE"
exit $RC
