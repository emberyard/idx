// IDX-1275: the per-change gate's planning (scripts/dev/gate.mjs) and the tiers file it reads. Runs daily (node --test), not per change.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { alwaysTests, directTests, importsOf, loadTiers, outsidePackages, patternRe, planTests, safetyFor, testCommand, typecheckSet } from './gate.mjs';
import { configsOf, fastConfig } from './typecheck-fast.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const tiers = loadTiers(root);

test('path patterns: folder prefix, one-folder star, any-depth star, exact', () => {
  assert.ok(patternRe('apps/host/src/db/').test('apps/host/src/db/migrations.ts'));
  assert.ok(patternRe('apps/*/src/**').test('apps/renderer/src/chat/a.tsx'));
  assert.ok(!patternRe('apps/*/src/**').test('apps/renderer/lab/a.tsx'));
  assert.ok(patternRe('apps/phone/src/**/*pprov*').test('apps/phone/src/screens/approvals.tsx'));
  assert.ok(patternRe('package.json').test('package.json'));
  assert.ok(!patternRe('package.json').test('apps/desktop/package.json'));
});

test('every test the tiers name exists, and no test is both safety and daily-only', () => {
  const safety = tiers.safety.flatMap((e) => e.tests);
  const daily = tiers.daily.flatMap((g) => g.tests);
  for (const t of [...safety, ...daily]) assert.ok(existsSync(join(root, t)), t);
  assert.deepEqual(safety.filter((t) => daily.includes(t)), []);
  assert.equal(new Set(tiers.safety.map((e) => e.name)).size, tiers.safety.length);
});

test('a renderer-only change: renderer typecheck, renderer related tests, the source-wide safety scans, no phone suites', () => {
  const files = ['apps/renderer/src/chat/ThreadMarker.tsx', 'packages/protocol/changelog.d/IDX-1-x.json'];
  const deps = { '@idx/renderer': ['@idx/protocol'], '@idx/protocol': [], '@idx/phone': ['@idx/protocol'] };
  assert.deepEqual(typecheckSet(files, deps), ['@idx/renderer']);
  const safety = safetyFor(files, tiers).map((e) => e.name);
  assert.ok(safety.includes('answer-paths') && !safety.includes('phone-core-contract') && !safety.includes('protocol-compat'));
  const tests = {
    'apps/renderer/src/chat/ThreadMarker.test.tsx': "import { ThreadMarker } from './ThreadMarker';",
    'apps/renderer/src/chat/Transcript.test.tsx': "import { Transcript } from './Transcript';",
    'apps/renderer/src/lib/tokenGuard.test.ts': "import { ThreadMarker } from '../chat/ThreadMarker'; readFileSync('x')",
  };
  const groups = planTests({ files, tests, tiers, safety: safetyFor(files, tiers) });
  const r = groups.find((g) => g.dir === 'apps/renderer');
  assert.ok(r.targets.includes('src/chat/ThreadMarker.test.tsx') && !r.targets.includes('src/chat/Transcript.test.tsx'));
  assert.ok(!r.targets.includes('src/lib/tokenGuard.test.ts'), 'look guards never run per change');
  assert.ok(!groups.some((g) => g.dir === 'apps/phone' || g.dir === 'apps/mobile'));
});

test('a protocol change: dependents typechecked, compat snapshot and phone-core contract instead of whole phone suites', () => {
  const files = ['packages/protocol/src/schemas/methods.ts'];
  const safety = safetyFor(files, tiers).map((e) => e.name);
  assert.ok(safety.includes('protocol-compat') && safety.includes('phone-core-contract'));
  const groups = planTests({ files, tests: {}, tiers, safety: safetyFor(files, tiers) });
  assert.deepEqual(groups.find((g) => g.dir === 'packages/phone-core').targets, ['test/compat.test.ts', 'test/contract.test.ts']);
});

test('a daily-only test runs per change only when the change edits it', () => {
  const files = ['apps/renderer/src/lib/tokenGuard.test.ts'];
  const tests = { 'apps/renderer/src/lib/tokenGuard.test.ts': 'scan()' };
  const g = planTests({ files, tests, tiers, safety: [] }).find((x) => x.dir === 'apps/renderer');
  assert.ok(g.targets.includes('src/lib/tokenGuard.test.ts') && !g.exclude.includes('src/lib/tokenGuard.test.ts'));
});

test('IDX-1332: the always set runs whatever changed: every tree guard and migration pin, each with a reason, and the lint rules', () => {
  const always = alwaysTests(tiers);
  assert.ok(always.length >= 40);
  for (const t of tiers.always.tests) { assert.ok(existsSync(join(root, t.path)), `${t.path} does not exist`); assert.ok(t.why && t.why.length > 10, `${t.path} has no reason`); }
  assert.equal(new Set(always).size, always.length);
  // every daily guard group that reads the tree is in it, so a new guard added to those groups cannot be forgotten
  for (const g of tiers.daily.filter((d) => /wording guards|look guards|kit guards|source guards/.test(d.group))) for (const t of g.tests) assert.ok(always.includes(t), `${t} is a tree guard but not in always`);
  for (const t of ['apps/host/test/db.test.ts', 'apps/host/test/migration-collision.test.ts', 'apps/renderer/src/lib/tokenGuard.test.ts', 'apps/renderer/src/ui/rawControls.test.ts']) assert.ok(always.includes(t));
  assert.ok(tiers.always.commands.some((c) => c.join(' ') === 'node scripts/lint/raw-controls.mjs'));
  // ticket 1386: the no-hosted-runners guard and its test run on every change (a test outside apps/ and packages/ must be a command:
  // planTests only groups package tests)
  assert.ok(tiers.always.commands.some((c) => c.join(' ') === 'node scripts/ci/no-hosted-runners.mjs'));
  assert.ok(tiers.always.commands.some((c) => c.join(' ') === 'node --test scripts/ci/no-hosted-runners.test.mjs'));
  // a change that touches one unrelated doc still runs them
  const groups = planTests({ files: ['docs/KT.md'], tests: {}, tiers, safety: [], always });
  const r = groups.find((x) => x.dir === 'apps/renderer');
  assert.ok(r.targets.includes('src/ui/kitGuard.test.ts') && r.targets.includes('src/uxWriting.test.ts'));
  assert.ok(groups.find((x) => x.dir === 'apps/host').targets.includes('test/frecency.test.ts'));
  // and without the set nothing is selected: this is the hole
  assert.equal(planTests({ files: ['docs/KT.md'], tests: {}, tiers, safety: [] }).length, 0);
});

test('commands: one hop names test files; deep mode is vitest related with excludes / jest findRelatedTests', () => {
  const g = { dir: 'apps/mobile', targets: ['test/compat.test.tsx'], exclude: ['test/kitGuard.test.ts'], deep: false };
  assert.deepEqual(testCommand(g, 'jest')[1].slice(-2), ['--runTestsByPath', 'test/compat.test.tsx']);
  assert.deepEqual(testCommand(g, 'vitest')[1], ['exec', 'vitest', 'run', '--passWithNoTests', 'test/compat.test.tsx']);
  assert.deepEqual(testCommand({ ...g, deep: true }, 'jest')[1].slice(-2), ['--findRelatedTests', 'test/compat.test.tsx']);
  assert.ok(testCommand({ ...g, deep: true }, 'vitest')[1].includes('--exclude'));
});

test('one hop: relative imports, the package alias, a test named after the file, mocks', () => {
  assert.deepEqual([...importsOf('src/chat/a.test.tsx', "import x from './Row'; import y from '../ui/Button.js'; import c from '#config'; vi.mock('../store/store'); import z from 'react';", { '#config': './src/config.ts' })].sort(),
    ['src/chat/Row', 'src/config', 'src/store/store', 'src/ui/Button']);
  const tests = { 'src/chat/Row.test.tsx': '', 'src/chat/Row.keys.test.tsx': '', 'src/chat/Other.test.tsx': "import { a } from './Row';", 'src/x/Far.test.tsx': "import { b } from '../chat/Shell';", 'src/ui/index.test.ts': "import k from '.';" };
  assert.deepEqual(directTests(['src/chat/Row.tsx'], tests), ['src/chat/Other.test.tsx', 'src/chat/Row.keys.test.tsx', 'src/chat/Row.test.tsx']);
});

test('fast typecheck: reads every tsc -p config, leaves tests out, is incremental', () => {
  assert.deepEqual(configsOf('tsc -p tsconfig.json --noEmit && tsc -p tsconfig.sw.json --noEmit'), ['tsconfig.json', 'tsconfig.sw.json']);
  const c = fastConfig({ pkgDir: '/r/apps/x', config: 'tsconfig.json', exclude: ['/r/apps/x/src/sw.ts'], buildInfo: '/r/b.tsbuildinfo' });
  assert.equal(c.compilerOptions.incremental, true);
  assert.ok(c.exclude.includes('/r/apps/x/src/sw.ts') && c.exclude.includes('/r/apps/x/**/*.test.tsx'));
});

test('ticket 1384: the doc checks run on every change (a docs line broke dev unseen), and an always test outside the packages still runs', () => {
  const always = alwaysTests(tiers);
  for (const t of ['apps/renderer/src/guide/InAppGuide.test.tsx', 'scripts/ci/product-docs.test.mjs', 'packages/protocol/test/changelog-fragments.test.ts']) assert.ok(always.includes(t), `${t} is not in always`);
  // A docs-only change selects the KT check.
  const r = planTests({ files: ['docs/KT.md'], tests: {}, tiers, safety: [], always }).find((x) => x.dir === 'apps/renderer');
  assert.ok(r.targets.includes('src/guide/InAppGuide.test.tsx'));
  // planTests has no package for scripts/**: those run with node --test from the root, never silently dropped.
  const loose = outsidePackages(always);
  assert.ok(loose.includes('scripts/ci/product-docs.test.mjs') && loose.includes('scripts/live/sleep-check.test.mjs'));
  assert.ok(loose.every((t) => t.startsWith('scripts/')));
});
