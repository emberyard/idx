#!/bin/bash
# ticket 1386: the toolchain for a GitHub Actions job on the owner's Mac Studio runner. Downloads nothing.
#   bash scripts/ci/mac-toolchain.sh            CI jobs: no Electron or browser binaries are fetched
#   bash scripts/ci/mac-toolchain.sh --package  release and nightly: Electron and electron-builder caches stay on the runner's disk
# Node: the newest version already installed by nvm whose major matches .nvmrc. pnpm: corepack, at package.json "packageManager",
# from corepack's own cache with the network off. A missing version fails the job; it is never downloaded here.
# Writes PATH and env lines to $GITHUB_PATH / $GITHUB_ENV (or prints them when run by hand).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
[ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] || { echo "::error::this job runs only on the self-hosted Apple silicon Mac"; exit 1; }

WANT="$(tr -d ' v\n' < "$ROOT/.nvmrc")"
NVM_NODE="${NVM_DIR:-$HOME/.nvm}/versions/node"
NODE_DIR="$(ls -d "$NVM_NODE"/v"$WANT".* "$NVM_NODE"/v"$WANT" 2>/dev/null | sort -V | tail -n1 || true)"
[ -n "$NODE_DIR" ] && [ -x "$NODE_DIR/bin/node" ] || { echo "::error::no node $WANT under $NVM_NODE. Install it once by hand (nvm install $WANT); CI never downloads node."; exit 1; }

PNPM_WANT="$("$NODE_DIR/bin/node" -e "process.stdout.write(require(process.argv[1]).packageManager.split('@')[1])" "$ROOT/package.json")"
COREPACK_HOME="${COREPACK_HOME:-$HOME/.cache/node/corepack}"
[ -d "$COREPACK_HOME/v1/pnpm/$PNPM_WANT" ] || [ -d "$COREPACK_HOME/pnpm/$PNPM_WANT" ] || { echo "::error::pnpm $PNPM_WANT is not in corepack's cache ($COREPACK_HOME). Run 'corepack install' once by hand; CI never downloads pnpm."; exit 1; }

# Caches live inside the runner's work folder (_work), next to the checkout, so a job writes nowhere else. The checkout's own clean step
# does not touch them. Release and nightly keep their caches where release.yml always had them (see --package).
# RUNNER_WORKSPACE is _work/<repo>; by hand (no runner) the store goes to a temp folder.
if [ -n "${RUNNER_WORKSPACE:-}" ]; then CACHE="$(dirname "$RUNNER_WORKSPACE")/_idx-cache"; else CACHE="${TMPDIR:-/tmp}/idx-ci-cache"; fi
mkdir -p "$CACHE/pnpm-store"

envs=(
  "COREPACK_HOME=$COREPACK_HOME"
  "COREPACK_ENABLE_NETWORK=0"
  "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"
  "npm_config_store_dir=$CACHE/pnpm-store"
  "IDX_CI_RUNNER_HOME=$HOME"
)
if [ "${1:-}" != --package ]; then
  # CI never packages: no Electron zip, no browser, no window.
  envs+=("ELECTRON_SKIP_BINARY_DOWNLOAD=1" "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1" "IDX_HIDE_WINDOWS=1")
fi

if [ -n "${GITHUB_PATH:-}" ]; then echo "$NODE_DIR/bin" >> "$GITHUB_PATH"; else echo "PATH=$NODE_DIR/bin:\$PATH"; fi
for e in "${envs[@]}"; do if [ -n "${GITHUB_ENV:-}" ]; then echo "$e" >> "$GITHUB_ENV"; else echo "$e"; fi; done
echo "node $("$NODE_DIR/bin/node" -v) ($NODE_DIR), pnpm $PNPM_WANT (corepack, network off), store $CACHE/pnpm-store"
