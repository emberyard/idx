import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { CI_JOBS, line, packageOf, parseArgs, plan, ticketFromBranch } from './check-pr-lib.mjs';

test('ticket key comes from the branch name', () => {
  assert.equal(ticketFromBranch('feat/IDX-843-check-pr'), 'IDX-843');
  assert.equal(ticketFromBranch('main'), null);
});

test('files map to the longest package dir', () => {
  assert.equal(packageOf('apps/renderer/src/a.tsx'), 'apps/renderer');
  assert.equal(packageOf('scripts/dev/x.mjs'), null);
  assert.equal(packageOf('docs/KT.md'), null);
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

test('every job in ci.yml and ci-dev.yml has a local counterpart in CI_JOBS, and no stale entries', () => {
  const names = new Set();
  for (const f of ['ci.yml', 'ci-dev.yml']) {
    const yml = readFileSync(new URL(`../../.github/workflows-mac/${f}`, import.meta.url), 'utf8');
    for (const m of yml.slice(yml.indexOf('\njobs:')).matchAll(/^  ([a-z][a-z0-9-]*):\s*$/gm)) names.add(m[1]);
  }
  assert.ok(names.has('gate') && names.has('ticket-key'));
  assert.deepEqual([...names].sort(), Object.keys(CI_JOBS).sort());
});

test('arguments: --base (two spellings), --rebase, --no-fetch, --build, --full; unknown ones are reported', () => {
  assert.equal(parseArgs(['--base', 'dev'], {}).base, 'dev');
  assert.equal(parseArgs(['--base=main'], {}).base, 'main');
  const o = parseArgs([], {});
  assert.deepEqual([o.base, o.rebase, o.fetch, o.build, o.full], ['', false, true, false, false]); // rebase is off unless asked
  assert.equal(parseArgs(['--rebase'], {}).rebase, true);
  assert.equal(parseArgs(['--no-fetch'], {}).fetch, false);
  assert.equal(parseArgs([], { CHECK_PR_NO_FETCH: '1' }).fetch, false);
  assert.deepEqual(parseArgs(['--build', '--full'], {}).unknown, []);
  assert.deepEqual(parseArgs(['--bogus'], {}).unknown, ['--bogus']);
});

// IDX-1513: changed words (protocol config text, renderer, phone, native source) run the glossary and plain-wording guards.
test('wording flag: config text and UI source yes; tests, fragments and host code no', () => {
  assert.ok(plan(['packages/protocol/src/config.ts']).flags.wording);
  assert.ok(plan(['packages/protocol/src/config-home.ts']).flags.wording);
  assert.ok(plan(['apps/renderer/src/home/HomePage.tsx']).flags.wording);
  assert.ok(plan(['apps/phone/src/parts/ui.tsx']).flags.wording);
  assert.ok(!plan(['apps/renderer/src/home/HomePage.test.tsx']).flags.wording);
  assert.ok(!plan(['packages/protocol/changelog.d/IDX-1.json']).flags.wording);
  assert.ok(!plan(['apps/host/src/db/x.ts']).flags.wording);
});
