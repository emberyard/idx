#!/usr/bin/env bash
# IDX-1207: the files a pull request changes, as they would land on its base. Used by the CI jobs `changes`, `light` and `renderer-test-light`.
#   scripts/ci/changed-files.sh <name-status out> [<version-lines diff out>]
# On `pull_request`, the checkout is GitHub's test merge commit (GITHUB_SHA, refs/pull/N/merge): first parent = the base branch tip,
# second parent = the PR head. Diffing parent 1 against the merge commit gives exactly what the merge brings, so a branch that is behind
# its base no longer "changes" everything merged into the base since it forked (that sent stale dev branches onto the full lane).
# Needs the checkout with fetch-depth: 2 (the merge commit and its parents). If HEAD is not a merge commit, it falls back to the
# event's base sha (PR_BASE_SHA), which is then an ancestor of HEAD, so the two-dot diff is the same thing.
set -euo pipefail
OUT="${1:?usage: changed-files.sh <name-status out> [<diff out>]}"
DIFF_OUT="${2:-}"
if git rev-parse -q --verify 'HEAD^2' >/dev/null; then
  BASE="$(git rev-parse 'HEAD^1')"
  echo "changed-files: test merge commit $(git rev-parse --short HEAD); base = first parent ${BASE:0:9}, head = second parent $(git rev-parse --short 'HEAD^2')" >&2
else
  BASE="${PR_BASE_SHA:?HEAD is not a merge commit and PR_BASE_SHA is not set}"
  git cat-file -e "$BASE^{commit}" 2>/dev/null || git fetch --no-tags --depth=1 origin "$BASE"
  echo "changed-files: HEAD $(git rev-parse --short HEAD) is not a merge commit; base = PR_BASE_SHA ${BASE:0:9}" >&2
fi
git diff --name-status --no-renames "$BASE" HEAD > "$OUT"
if [ -n "$DIFF_OUT" ]; then
  # Changed lines of the version-bearing files only (the release-bump lane checks them line by line).
  git diff -U0 --no-color --no-ext-diff --no-renames "$BASE" HEAD -- \
    package.json 'apps/*/package.json' 'packages/*/package.json' README.md packages/protocol/src/config.ts > "$DIFF_OUT"
fi
