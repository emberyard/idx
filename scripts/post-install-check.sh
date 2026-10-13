#!/usr/bin/env bash
# Post-install check for an installed IDX.app. Read-only: never launches, restarts or signals the app.
# Usage: scripts/post-install-check.sh [/Applications/IDX.app]
# Exit 0 only if no item FAILed (SKIP is not a failure). One PASS/FAIL/SKIP line per item.
set -u
APP="${1:-/Applications/IDX.app}"
FAILS=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
skip() { echo "SKIP  $1"; }

if [ ! -d "$APP" ]; then echo "FAIL  $APP not found"; exit 1; fi

# 1. Version
VER="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist" 2>/dev/null || true)"
if [ -n "$VER" ]; then pass "version $VER (Info.plist)"; else fail "version unreadable from Info.plist"; fi

# 2. Gatekeeper: accepted + notarized
SP="$(spctl -a -vv "$APP" 2>&1 || true)"
if echo "$SP" | grep -q 'accepted' && echo "$SP" | grep -q 'source=Notarized Developer ID'; then
  pass "spctl accepted, notarized ($(echo "$SP" | sed -n 's/^source=//p' | head -n1))"
else
  fail "spctl not accepted/notarized: $(echo "$SP" | tr '\n' ' ')"
fi

# 3. Stapled ticket
if ST="$(xcrun stapler validate "$APP" 2>&1)"; then pass "stapler validate"; else fail "stapler validate: $(echo "$ST" | tail -n1)"; fi

# Runtime checks: inspect only, and only if the app is running.
MAIN_PID="$(pgrep -f "^$APP/Contents/MacOS/IDX\$" | head -n1 || true)"
if [ -z "$MAIN_PID" ]; then
  skip "runtime env markers (IDX not running)"
  skip "host child shell PATH (IDX not running)"
else
  # 4. No Claude Code session markers leaked into the app's environment (names only, values never printed).
  # ps -E appends the environment after the command; match the exact variable names.
  LEAKED=""
  for PID in "$MAIN_PID" $(pgrep -f "$APP/Contents/Resources/app/node_modules/@idx/host/dist/main.js" || true); do
    OUT="$(ps -wwE -p "$PID" -o command= 2>/dev/null || true)"
    for V in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_CHILD_SESSION; do
      if echo "$OUT" | grep -Eq "(^| )$V="; then LEAKED="$LEAKED $V(pid $PID)"; fi
    done
  done
  if [ -z "$LEAKED" ]; then pass "no CLAUDECODE/CLAUDE_CODE_SESSION_ID/CLAUDE_CODE_CHILD_SESSION in app env"; else fail "leaked env markers:$LEAKED"; fi

  # 5. A child shell of the host has a full PATH.
  HOST_PID="$(pgrep -f "$APP/Contents/Resources/app/node_modules/@idx/host/dist/main.js" | head -n1 || true)"
  SHELL_PID=""
  if [ -n "$HOST_PID" ]; then
    for C in $(pgrep -P "$HOST_PID" || true); do
      case "$(ps -p "$C" -o comm= 2>/dev/null)" in */zsh|*/bash|*/sh|zsh|-zsh|bash|-bash|sh) SHELL_PID="$C"; break ;; esac
    done
  fi
  if [ -z "$SHELL_PID" ]; then
    skip "host child shell PATH (no child shell open under the host right now)"
  else
    P="$(ps -wwE -p "$SHELL_PID" -o command= 2>/dev/null | tr ' ' '\n' | sed -n 's/^PATH=//p' | head -n1)"
    WHY="live"
    if [ -z "$P" ]; then
      # Apple-signed shells (/bin/zsh) hide their environment from ps. Reproduce instead: start the same shell the
      # same way (login, from the host's own env) in a throwaway process and read its PATH. Never touches the app.
      SH="$(ps -p "$SHELL_PID" -o comm= | tr -d ' ')"
      HP="$(ps -wwE -p "$HOST_PID" -o command= 2>/dev/null | tr ' ' '\n' | sed -n 's/^PATH=//p' | head -n1)"
      P="$(env -i HOME="$HOME" USER="${USER:-}" PATH="$HP" "$SH" -l -i -c 'printf %s "$PATH"' 2>/dev/null || true)"
      WHY="reproduced from host env PATH=$HP"
    fi
    if echo "$P" | grep -Eq '(^|:)/opt/homebrew/bin(:|$)|(^|:)/usr/local/bin(:|$)'; then pass "child shell PATH is full (pid $SHELL_PID, $WHY)"; else fail "child shell PATH looks truncated (pid $SHELL_PID, $WHY): $P"; fi
  fi
fi

if [ "$FAILS" -gt 0 ]; then echo "RESULT: FAIL ($FAILS)"; exit 1; fi
echo "RESULT: PASS"
