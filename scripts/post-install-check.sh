#!/usr/bin/env bash
# Post-install check for an installed IDX.app. Read-only: never launches, restarts or signals the app.
# Usage: scripts/post-install-check.sh [/Applications/IDX.app]
# Exit 0 only if no item FAILed (SKIP and WARN are not failures). One PASS/FAIL/WARN/SKIP line per item.
set -u
APP="${1:-/Applications/IDX.app}"
FAILS=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
skip() { echo "SKIP  $1"; }
warn() { echo "WARN  $1"; }
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
# Where the release app must run from. A CI build copy registered with LaunchServices can win `open -a IDX`.
EXPECTED=/Applications/IDX.app
# Paths that are build output or runner workspaces, never an install location.
BUILD_RE='/(_work|actions-runner[^/]*|github-runners|node_modules|release|dist|out|build|DerivedData)/|^/(private/)?(tmp|var/folders)/'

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

# 4. The running IDX main process and the host must execute from /Applications/IDX.app (not a CI/build copy).
# `ps comm` is the full executable path on macOS. Read-only.
RUNNING="$( { ps -axww -o pid=,comm= | awk '$2 ~ /\/IDX\.app\/Contents\/MacOS\/IDX$/ { print $1 " " $2 }'; } 2>/dev/null || true)"
if [ -z "$RUNNING" ]; then
  skip "running executable path (IDX not running)"
else
  BAD=""; OKN=0
  while read -r PID EXE; do
    [ -n "$PID" ] || continue
    case "$EXE" in "$EXPECTED"/*) OKN=$((OKN + 1)) ;; *) BAD="$BAD pid $PID=$EXE" ;; esac
  done <<EOF_RUN
$RUNNING
EOF_RUN
  HOSTS="$(pgrep -f '@idx/host/dist/main.js' || true)"
  for HP in $HOSTS; do
    EXE="$(ps -p "$HP" -o comm= 2>/dev/null | sed 's/^ *//')"
    case "$EXE" in "$EXPECTED"/*) ;; *) [ -n "$EXE" ] && BAD="$BAD host pid $HP=$EXE" ;; esac
  done
  if [ -z "$BAD" ]; then pass "running main/host executables are all under $EXPECTED ($OKN process(es), host pid(s): ${HOSTS:-none})"; else fail "IDX running from outside $EXPECTED:$BAD"; fi
fi

# 5. LaunchServices must know exactly one release IDX.app outside build dirs (the others make `open -a IDX` ambiguous).
BID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist" 2>/dev/null || true)"
if [ -z "$BID" ] || [ ! -x "$LSREGISTER" ]; then
  skip "LaunchServices registrations (bundle id or lsregister unavailable)"
else
  REG="$("$LSREGISTER" -dump 2>/dev/null | awk -v id="$BID" 'BEGIN{RS="--------------------------------------------------------------------------------\n"}
    { p=""; i=""; n=split($0, L, "\n")
      for (k=1; k<=n; k++) {
        if (p=="" && L[k] ~ /^path:/) { p=L[k]; sub(/^path:[ \t]+/, "", p); sub(/ \(0x[0-9a-f]+\)$/, "", p) }
        if (i=="" && L[k] ~ /^identifier:/) { i=L[k]; sub(/^identifier:[ \t]+/, "", i) } }
      if (i==id && p!="") print p }' | sort -u)"
  SRC=""; SRCN=0; SRC_ONE=""; BLD=""; BLDN=0
  while IFS= read -r RP; do
    [ -n "$RP" ] || continue
    TAG=""; [ -d "$RP" ] || TAG=" [missing on disk]"
    if echo "$RP" | grep -Eq "$BUILD_RE"; then BLD="$BLD
        $RP$TAG"; BLDN=$((BLDN + 1)); else SRC="$SRC
        $RP$TAG"; SRCN=$((SRCN + 1)); SRC_ONE="$RP"; fi
  done <<EOF_REG
$REG
EOF_REG
  if [ "$SRCN" -eq 1 ] && [ "$SRC_ONE" = "$APP" ] && [ -d "$SRC_ONE" ]; then
    pass "LaunchServices lists exactly one $BID bundle outside build dirs: $APP"
  else
    warn "LaunchServices lists $SRCN $BID bundle(s) outside build dirs (want exactly $APP):$SRC"
  fi
  if [ "$BLDN" -gt 0 ]; then
    warn "$BLDN stale build/workspace $BID registration(s) can hijack \`open -a IDX\`. Fix each with: $LSREGISTER -u <path>:$BLD"
  fi
fi

# Runtime checks: inspect only, and only if the app is running.
MAIN_PID="$(pgrep -f "^$APP/Contents/MacOS/IDX\$" | head -n1 || true)"
if [ -z "$MAIN_PID" ]; then
  skip "runtime env markers (IDX not running)"
  skip "host child shell PATH (IDX not running)"
else
  # 6. No Claude Code session markers leaked into the app's environment (names only, values never printed).
  # ps -E appends the environment after the command; match the exact variable names.
  LEAKED=""
  for PID in "$MAIN_PID" $(pgrep -f "$APP/Contents/Resources/app/node_modules/@idx/host/dist/main.js" || true); do
    OUT="$(ps -wwE -p "$PID" -o command= 2>/dev/null || true)"
    for V in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_CHILD_SESSION; do
      if echo "$OUT" | grep -Eq "(^| )$V="; then LEAKED="$LEAKED $V(pid $PID)"; fi
    done
  done
  if [ -z "$LEAKED" ]; then pass "no CLAUDECODE/CLAUDE_CODE_SESSION_ID/CLAUDE_CODE_CHILD_SESSION in app env"; else fail "leaked env markers:$LEAKED"; fi

  # 7. A child shell of the host has a full PATH.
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
