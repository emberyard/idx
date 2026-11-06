import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanLiveDir, sleepBeforeCheck } from './sleep-check.mjs';

test('a sleep on the line before check is a hit; until and hold are not', () => {
  const src = [
    'await sleep(300);',
    'check("late", ok);',
    'await until("row", () => row);',
    'check("ready", true);',
    'await hold("quiet", () => true, 400);',
    'check("stayed", true);',
  ].join('\n');
  const hits = sleepBeforeCheck(src);
  assert.deepEqual(hits.map((h) => h.line), [2]);
});

// Ceiling after IDX-1030 round 4. Lower it when you convert a site. Do not raise it.
const CEILING = 110;

test('live scripts do not add sleep-then-check pairs', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const rows = scanLiveDir(dir);
  const total = rows.reduce((n, r) => n + r.hits.length, 0);
  assert.ok(total <= CEILING, `${total} sleep-then-check pairs, ceiling ${CEILING}\n` + rows.map((r) => `${r.hits.length} ${r.name}`).join('\n'));
});
