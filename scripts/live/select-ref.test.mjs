import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mentionsFile, pickBase, select } from './select-suites.mjs';

test('mentionsFile does not treat a longer file name as the shorter one', () => {
  assert.equal(mentionsFile("import './check.mjs'", 'check.mjs'), true);
  assert.equal(mentionsFile('// shell-check.mjs only names itself', 'check.mjs'), false);
  assert.equal(mentionsFile('dogfood-lib.mjs', 'lib.mjs'), false);
  assert.equal(mentionsFile("from './lib.mjs'", 'lib.mjs'), true);
});

test('a script that only contains a longer name does not select that longer suite', () => {
  const root = mkdtempSync(join(tmpdir(), 'idx-1196-sel-'));
  try {
    mkdirSync(join(root, 'scripts/live'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({
      scripts: {
        'live:real': 'node scripts/live/real-check.mjs',
        'live:shell': 'node scripts/live/shell-check.mjs',
      },
    }));
    writeFileSync(join(root, 'scripts/live/check.mjs'), 'export const n = 1;\n');
    writeFileSync(join(root, 'scripts/live/shell-check.mjs'), '// shell-check.mjs only names itself\n');
    writeFileSync(join(root, 'scripts/live/real-check.mjs'), "import './check.mjs';\n");
    const r = select(['scripts/live/check.mjs'], { root, coverageMap: null });
    assert.equal(r.full, false);
    assert.deepEqual(r.suites, ['real']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('pickBase picks the branch the work sits on top of (IDX-1433)', () => {
  const counts = { 'origin/dev': 3, 'origin/main': 140 };
  assert.equal(pickBase(['origin/dev', 'origin/main'], (r) => counts[r] ?? null), 'origin/dev');
  assert.equal(pickBase(['origin/dev', 'origin/main'], (r) => ({ 'origin/dev': 120, 'origin/main': 2 })[r] ?? null), 'origin/main');
  assert.equal(pickBase(['origin/dev', 'origin/main'], (r) => ({ 'origin/dev': 5, 'origin/main': 5 })[r] ?? null), 'origin/dev');
  assert.equal(pickBase(['origin/dev', 'origin/main'], (r) => (r === 'origin/main' ? 9 : null)), 'origin/main');
  assert.equal(pickBase(['origin/dev', 'origin/main'], () => null), 'origin/main');
});
