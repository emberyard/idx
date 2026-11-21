import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUMPED_PACKAGE_JSON, classify, parseDiff } from './classify-changes.mjs';

const V = '0.1.73';
const PREV = '0.1.72';

const pkgDiff = (f, extra = '') => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -3 +3 @@\n-  "version": "${PREV}",\n+  "version": "${V}",\n${extra}`;
const readmeDiff = `diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -9 +9 @@\n-&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v${PREV}&nbsp;·&nbsp;private beta\n+&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v${V}&nbsp;·&nbsp;private beta\n`;
const configDiff = `diff --git a/packages/protocol/src/config.ts b/packages/protocol/src/config.ts\n--- a/packages/protocol/src/config.ts\n+++ b/packages/protocol/src/config.ts\n@@ -11890 +11890 @@ export const ROLLBACK = {\n-    '0.1.70': 49,\n+    '0.1.70': 49, '${PREV}': 49,\n`;

function bump(extra = '') {
  const rows = [
    ...BUMPED_PACKAGE_JSON.map((path) => ({ status: 'M', path })),
    { status: 'M', path: 'README.md' },
    { status: 'M', path: 'packages/protocol/src/config.ts' },
    { status: 'M', path: 'packages/protocol/src/changelog.ts' },
    { status: 'D', path: 'packages/protocol/changelog.d/IDX-899.json' },
    { status: 'A', path: `packages/protocol/fixtures/host/${PREV}.json` },
  ];
  const diffs = BUMPED_PACKAGE_JSON.map((f) => pkgDiff(f, f === 'apps/host/package.json' ? extra : ''));
  return {
    branch: `feat/IDX-900-release-v${V}`,
    title: `IDX-900 Release v${V}: version bump`,
    sameRepo: true,
    nameStatus: rows.map((r) => `${r.status}\t${r.path}`).join('\n') + '\n',
    diff: [...diffs, readmeDiff, configDiff].join(''),
  };
}

test('a plain version bump stays on the fast lane', () => {
  assert.equal(classify(bump()).lane, 'release-bump');
});

test('an added line whose text starts with ++ is not a diff header and forces the full lane', () => {
  const input = bump('+++not a version line\n');
  const lines = parseDiff(input.diff).get('apps/host/package.json');
  assert.ok(lines.some((l) => l === '+++not a version line'));
  assert.equal(classify(input).lane, 'full');
});

test('a deleted line whose text starts with -- forces the full lane', () => {
  const input = bump('---not a version line\n');
  const lines = parseDiff(input.diff).get('apps/host/package.json');
  assert.ok(lines.some((l) => l === '---not a version line'));
  assert.equal(classify(input).lane, 'full');
});

test('a hunk line that looks like a +++ b/ header is still a changed line', () => {
  const input = bump('+++ b/not-a-header\n');
  const lines = parseDiff(input.diff).get('apps/host/package.json');
  assert.ok(lines.some((l) => l === '+++ b/not-a-header'));
  assert.equal(classify(input).lane, 'full');
});
