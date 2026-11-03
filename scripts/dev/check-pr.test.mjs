import assert from 'node:assert/strict';
import test from 'node:test';
import { isFragmentFor, line, packageOf, plan, ticketFromBranch } from './check-pr-lib.mjs';

test('ticket key comes from the branch name', () => {
  assert.equal(ticketFromBranch('feat/IDX-843-check-pr'), 'IDX-843');
  assert.equal(ticketFromBranch('main'), null);
});

test('files map to the longest package dir', () => {
  assert.equal(packageOf('apps/renderer/src/a.tsx'), 'apps/renderer');
  assert.equal(packageOf('scripts/dev/x.mjs'), null);
  assert.equal(packageOf('docs/KT.md'), null);
});

test('fragment names: KEY.json and KEY-suffix.json only', () => {
  assert.ok(isFragmentFor('packages/protocol/changelog.d/IDX-9.json', 'IDX-9'));
  assert.ok(isFragmentFor('packages/protocol/changelog.d/IDX-9-a.json', 'IDX-9'));
  assert.ok(!isFragmentFor('packages/protocol/changelog.d/IDX-90.json', 'IDX-9'));
  assert.ok(!isFragmentFor('packages/protocol/src/x.json', 'IDX-9'));
  assert.ok(!isFragmentFor('packages/protocol/changelog.d/IDX-9.json', null));
});

test('a small renderer change: renderer guards, KT, budgets, typecheck renderer only', () => {
  const p = plan(['apps/renderer/src/chat/Row.tsx', 'packages/protocol/changelog.d/IDX-1.json']);
  assert.deepEqual(p.typecheck, ['apps/renderer']);
  assert.deepEqual(p.byPackage.get('apps/renderer'), ['src/chat/Row.tsx']);
  assert.ok(p.flags.renderer && p.flags.kt && p.flags.rendererGuards);
  assert.ok(!p.flags.notices && !p.flags.host && !p.flags.versionBump);
});

test('a host change: host flag, no renderer guards, no dependents', () => {
  const p = plan(['apps/host/src/db/x.ts']);
  assert.deepEqual(p.typecheck, ['apps/host']);
  assert.ok(p.flags.host && !p.flags.renderer && !p.flags.rendererGuards && !p.flags.kt);
});

test('a protocol change type-checks every dependent and runs renderer guards', () => {
  const p = plan(['packages/protocol/src/config.ts']);
  assert.ok(p.typecheck.includes('apps/renderer') && p.typecheck.includes('apps/host') && p.typecheck.includes('packages/protocol'));
  assert.ok(p.flags.kt && p.flags.rendererGuards && p.flags.host);
});

test('a dependency change triggers the notices test; a version bump the rollback check', () => {
  assert.ok(plan(['pnpm-lock.yaml']).flags.notices);
  assert.ok(plan(['apps/host/package.json']).flags.notices);
  assert.ok(plan(['package.json']).flags.versionBump);
});

test('docs-only and fragment-only changes trigger nothing heavy', () => {
  const p = plan(['docs/DEVELOPING.md', 'packages/protocol/changelog.d/IDX-2.json']);
  assert.deepEqual(p.typecheck, []);
  assert.ok(!p.flags.anySource && !p.flags.rendererGuards && !p.flags.kt);
  assert.deepEqual(plan(['docs/KT.md']).flags.kt, true);
});

test('a protocol test-only change type-checks protocol only', () => {
  assert.deepEqual(plan(['packages/protocol/test/x.test.ts']).typecheck, ['packages/protocol']);
});

test('result lines: FAIL carries the fix command', () => {
  assert.match(line('x', true, 1500), /^PASS\s+1\.5s\s+x$/);
  assert.match(line('x', false, 100, 'run it'), /FAIL[\s\S]*fix: run it/);
  assert.match(line('x', 'skip', 0), /^SKIP/);
});
