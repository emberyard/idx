// Structure checks for the product docs pack. Run with: node --test scripts/ci/product-docs.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const cells = (line) => line.split('|').map((c) => c.trim());

test('the New chat "Where" row is not marked done', () => {
  const section = read('docs/FEATURES.md').split('## New chat')[1]?.split('## Chats/sessions')[0] ?? '';
  const row = section.split('\n').find((l) => l.startsWith('| Where row'));
  assert.ok(row, 'Where row is missing');
  const status = cells(row)[3] ?? '';
  assert.ok(!status.includes('✅'), `status column says ${status}`);
});

test('11 and 12 Nov red-Bypass rulings are marked superseded', () => {
  const rows = read('docs/DECISIONS.md').split('\n').filter((l) => /^\| 1[12] Nov/.test(l) && /quiet red chip|Red means stop/.test(l));
  assert.ok(rows.length >= 2);
  for (const row of rows) assert.match(cells(row)[4] ?? '', /^Superseded 18 Nov/);
});

test('DECISIONS records the 20 Nov safety rules and has no open naming table', () => {
  const d = read('docs/DECISIONS.md');
  assert.match(d, /High risk shows Review, never Allow/);
  assert.match(d, /risk rating is a floor/);
  assert.doesNotMatch(d, /Still waiting on a name/);
});

test('no machine path or handoff file name in the pack', () => {
  const pack = ['docs/FEATURES.md', 'docs/MILESTONES.md', 'docs/DECISIONS.md', 'docs/UX-WRITING.md', 'docs/review/README.md', 'docs/review/FIX-PLAN.md', 'docs/review/PR-OVERLAP.md'];
  const blob = pack.map(read).join('\n');
  assert.doesNotMatch(blob, /Library\/Caches|HANDOFF-|~\//);
});
