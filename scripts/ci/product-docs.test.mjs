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

test('no doc contradicts the 20 Nov rulings', () => {
  const vision = read('docs/VISION.md');
  assert.doesNotMatch(vision, /Antigravity as a chat|One word for every idea, yet/);
  assert.doesNotMatch(read('docs/review/FIX-PLAN.md'), /Owner decisions needed|needs owner names/);
  assert.doesNotMatch(read('README.md'), /still wait on the owner|stay in the research folder/);
  const qa = read('docs/DESIGN-QA.md');
  assert.doesNotMatch(qa, /are decided/);
  assert.match(qa, /never Allow/);
  assert.match(qa, /2560 and 3840/);
});

test('IA.md applies the 20 Nov naming rulings and leaves no undecided cell', () => {
  const ia = read('docs/IA.md');
  assert.doesNotMatch(ia, /\| decide/);
  assert.doesNotMatch(ia, /proposal: "Run without asking"|ticket proposes the rename/i);
  const row = (name) => ia.split('\n').find((l) => l.startsWith(`| ${name}`)) ?? '';
  assert.match(cells(row('Remove from the list'))[3] ?? '', /^Archive/);
  assert.match(cells(row('Risky permission mode'))[3] ?? '', /^Run without asking/);
  assert.match(cells(row('The landing page'))[3] ?? '', /^Inbox/);
});

test('CI runs this test on every pull request', () => {
  const ci = read('.github/workflows/ci.yml');
  const changes = ci.split('\n  changes:')[1]?.split('\n  release-bump-fast:')[0] ?? '';
  assert.match(changes, /node --test scripts\/ci\/product-docs\.test\.mjs/);
  assert.match(read('package.json'), /"test:docs": "node --test scripts\/ci\/product-docs\.test\.mjs"/);
});
