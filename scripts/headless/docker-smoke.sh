#!/bin/sh
# IDX-701 B1: build the headless host image, start it in a Linux container with a fake CLI, drive it with the test client
# over the WebSocket, restart the container, and check that the state persisted. $0, local Docker only.
#   scripts/headless/docker-smoke.sh [keyring]     (keyring = with gnome-keyring + secret-tool: the Secret Service path)
set -eu
ROOT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
DOCKER=${DOCKER:-docker}
VARIANT=${1:-plain}
KEYRING=0; [ "$VARIANT" = keyring ] && KEYRING=1
TAG="idx-headless-smoke:$VARIANT"
NAME="idx-headless-smoke-$VARIANT-$$"
VOL="idx-headless-smoke-data-$VARIANT-$$"
CTX=$(mktemp -d)
cleanup() { "$DOCKER" rm -f "$NAME" >/dev/null 2>&1 || true; "$DOCKER" volume rm "$VOL" >/dev/null 2>&1 || true; rm -rf "$CTX"; }
trap cleanup EXIT INT TERM

# Build context = tracked + new files of the worktree (never node_modules, dist or ignored files).
git -C "$ROOT" ls-files -z -co --exclude-standard | (cd "$ROOT" && xargs -0 tar -cf - 2>/dev/null) | tar -xf - -C "$CTX"
t0=$(date +%s)
"$DOCKER" build -q --build-arg keyring=$KEYRING --label project=idx -t "$TAG" -f "$CTX/scripts/headless/Dockerfile" "$CTX" >/dev/null
echo "build: $(( $(date +%s) - t0 )) s ($TAG, $("$DOCKER" image inspect -f '{{.Size}}' "$TAG" | awk '{printf "%.0f MB", $1/1e6}'))"

"$DOCKER" volume create --label project=idx "$VOL" >/dev/null
"$DOCKER" run -d --name "$NAME" --label project=idx -v "$VOL:/data" "$TAG" >/dev/null

wait_ready() { # $1 = how many "listening on" lines mean ready (one per start); capped at 60 s, a line every 10 s
  i=0
  while [ $i -lt 60 ]; do
    n=$("$DOCKER" logs "$NAME" 2>&1 | grep -c 'listening on' || true)
    [ "$n" -ge "$1" ] && return 0
    [ "$("$DOCKER" inspect -f '{{.State.Running}}' "$NAME")" = true ] || { echo "container stopped"; "$DOCKER" logs "$NAME" 2>&1 | tail -40; exit 1; }
    [ $((i % 10)) -eq 9 ] && echo "waiting for the host ($i s)"
    sleep 1; i=$((i + 1))
  done
  echo "host not ready after 60 s"; "$DOCKER" logs "$NAME" 2>&1 | tail -40; exit 1
}
client() { "$DOCKER" exec "$NAME" node /opt/idx/scripts/headless/smoke-client.mjs /data "$1" /home/node/work/demo /home/node/smoke-state.json; }

wait_ready 1
echo "--- start 1: $("$DOCKER" exec "$NAME" sh -c '. /etc/os-release; echo "$PRETTY_NAME, node $(node -v), $(uname -m), user $(id -un)"')"
"$DOCKER" logs "$NAME" 2>&1 | grep -E 'WARNING|listening on|secrets:' | sed 's/^/host: /' || true
client first
t1=$(date +%s)
"$DOCKER" restart -t 20 "$NAME" >/dev/null
wait_ready 2
echo "--- restarted in $(( $(date +%s) - t1 )) s"
client second
echo "--- data folder (owner-only):"
"$DOCKER" exec "$NAME" sh -c 'stat -c "%a %U %n" /data /data/idx.db /data/host.json /data/host-id; ls /data/secrets.headless.key 2>/dev/null && stat -c "%a %n" /data/secrets.headless.key || echo "no key file (Secret Service holds the key)"'
"$DOCKER" exec "$NAME" sh -c 'grep -c "\"event\":\"start\"" /home/node/fake-claude.jsonl | sed "s/^/fake claude starts: /"'
echo "docker headless smoke ($VARIANT): PASS"
