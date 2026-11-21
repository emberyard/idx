// IDX-1275: the daily report (scripts/dev/daily.mjs): failing tests are found in vitest/jest JSON and node:test output, and land in their group.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { failuresOf, filesRan, groupOf, renderReport, tapFailures } from './daily.mjs';
import { loadTiers } from './gate.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const tiers = loadTiers(root);

test('groups: daily-only, safety, other unit tests', () => {
  assert.equal(groupOf('apps/renderer/src/lib/tokenGuard.test.ts', tiers), 'look guards');
  assert.equal(groupOf('apps/host/test/db-safety.test.ts', tiers), 'safety: db-safety');
  assert.equal(groupOf('apps/host/test/router.test.ts', tiers), 'unit tests @idx/host');
});

test('failures from a vitest JSON report, including a file that failed to load', () => {
  const json = { testResults: [
    { name: `${root}/apps/host/test/a.test.ts`, status: 'failed', assertionResults: [{ status: 'passed', fullName: 'ok' }, { status: 'failed', fullName: 'a breaks' }] },
    { name: `${root}/apps/host/test/b.test.ts`, status: 'failed', message: 'SyntaxError: x\nmore', assertionResults: [] },
  ] };
  assert.deepEqual(failuresOf(json, root), [{ file: 'apps/host/test/a.test.ts', name: 'a breaks' }, { file: 'apps/host/test/b.test.ts', name: 'SyntaxError: x' }]);
  assert.deepEqual(filesRan(json, root), ['apps/host/test/a.test.ts', 'apps/host/test/b.test.ts']);
});

test('node:test failures and the report lines', () => {
  assert.deepEqual(tapFailures('ok 1 - fine\nnot ok 2 - plans the gate\n'), ['plans the gate']);
  const groups = new Map([['look guards', { files: new Set(['x']), failed: [{ file: 'x', name: 'amber means Needs you' }], ran: 1 }], ['kit guards', { files: new Set(['y']), failed: [], ran: 0 }]]);
  const text = renderReport({ head: 'abc', started: 't', steps: [{ name: 'full typecheck', ok: true, secs: 9 }], groups });
  assert.match(text, /^IDX daily run: RED \(1 group/);
  assert.match(text, /FAIL {2}look guards .*\n {8}x: amber means Needs you/);
  assert.match(text, /NOT RUN {2}kit guards/);
});
