#!/bin/bash
# IDX-778: time one live suite. On a display/startup failure, retry once with IDX_HIDE_WINDOWS=1.
set -u
name="$1"
cmd="$2"
log="${RUNNER_TEMP:-/tmp}/mac-probe-${name}.log"

run_once() {
  local start end
  start=$(date +%s)
  set +e
  bash -lc "$cmd" >"$log" 2>&1
  local code=$?
  set -e
  end=$(date +%s)
  echo $((end - start))
  return "$code"
}

echo "=== $name attempt 1 ==="
set +e
seconds=$(run_once)
code=$?
set -e
cat "$log"
if [ "$code" -ne 0 ] && grep -Eiq 'exited before its inspector|no display|could not connect to display|kCGError|CGSSession|WindowServer|unable to open display|failed to create display' "$log"; then
  echo "=== $name attempt 2 (IDX_HIDE_WINDOWS=1, harness already supports this) ==="
  export IDX_HIDE_WINDOWS=1
  set +e
  seconds=$(run_once)
  code=$?
  set -e
  cat "$log"
fi
{
  echo "seconds=$seconds"
} >> "$GITHUB_OUTPUT"
if [ "$code" -ne 0 ]; then
  echo "first error lines:"
  grep -E 'Error|FAIL|exited before' "$log" | head -n 8 || true
  exit "$code"
fi
