import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bareTrueChecks, longSleeps, oneArgChecks, scanBareTrue, scanLiveDir, scanLongSleeps, scanOneArg, scanSleepInsideCheck, scanStringOk, sleepBeforeCheck, sleepInsideCheck, stringOkChecks } from './sleep-check.mjs';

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

test('a literal true is a bare check; a real condition is not', () => {
  const src = [
    "check('seen', true);",
    "check('seen', true, detail);",
    "check('ready', ready === true);",
    "check('links', has(path, true));",
    "check('draft', (await sleep(1500), true) && surface === 'chat');",
    '// a comment check (name, true) is not code',
  ].join('\n');
  assert.deepEqual(bareTrueChecks(src).map((h) => h.line), [1, 2]);
  assert.deepEqual(sleepInsideCheck(src).map((h) => h.line), [5]);
});

test('a string where the result belongs is a hit; a label after the result is not', () => {
  const src = [
    "check('seen', 'the row was there');",
    "check(alive, 'host still running');",
    "check('gone');",
    "const f = await M.eval(`document.fonts.check('14px \"Inter\"')`);",
  ].join('\n');
  assert.deepEqual(stringOkChecks(src).map((h) => h.line), [1]);
  assert.deepEqual(oneArgChecks(src).map((h) => h.line), [3]);
});

// Ceilings after IDX-1030 round 5. Lower them when you convert a site. Do not raise them.
const CEILING = 0;
const BARE_CEILING = 0;
const SLEEP_IN_CHECK_CEILING = 0;
const STRING_OK_CEILING = 0;
const ONE_ARG_CEILING = 0;
const LONG_SLEEP_CEILING = 111;

test('live scripts do not add sleep-then-check pairs', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const rows = scanLiveDir(dir);
  const total = rows.reduce((n, r) => n + r.hits.length, 0);
  assert.ok(total <= CEILING, `${total} sleep-then-check pairs, ceiling ${CEILING}\n` + rows.map((r) => `${r.hits.length} ${r.name}`).join('\n'));
});

test('live scripts do not pass the literal true', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const rows = scanBareTrue(dir);
  const total = rows.reduce((n, r) => n + r.hits.length, 0);
  assert.ok(total <= BARE_CEILING, `${total} bare true checks, ceiling ${BARE_CEILING}\n` + rows.map((r) => `${r.hits.length} ${r.name}`).join('\n'));
});

test('live scripts do not pass a string as the result', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const rows = scanStringOk(dir);
  const total = rows.reduce((n, r) => n + r.hits.length, 0);
  assert.ok(total <= STRING_OK_CEILING, `${total} string results, ceiling ${STRING_OK_CEILING}\n` + rows.map((r) => `${r.hits.length} ${r.name} ${r.hits.map((h) => h.line).join(',')}`).join('\n'));
});

test('live scripts do not call check with only a name', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const rows = scanOneArg(dir);
  const total = rows.reduce((n, r) => n + r.hits.length, 0);
  assert.ok(total <= ONE_ARG_CEILING, `${total} one-arg checks, ceiling ${ONE_ARG_CEILING}\n` + rows.map((r) => `${r.hits.length} ${r.name} ${r.hits.map((h) => h.line).join(',')}`).join('\n'));
});

test('a sleep of a second or more is counted, a short poll is not', () => {
  const hits = longSleeps(`await sleep(250);\nawait sleep(1500);\n// await sleep(2000);\n`);
  assert.deepEqual(hits.map((h) => h.ms), [1500]);
});

test('live scripts keep fewer fixed waits of a second or more', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const rows = scanLongSleeps(dir);
  const total = rows.reduce((n, r) => n + r.hits.length, 0);
  assert.ok(total <= LONG_SLEEP_CEILING, `${total} long sleeps, ceiling ${LONG_SLEEP_CEILING}\n` + rows.map((r) => `${r.hits.length} ${r.name}`).join('\n'));
});

test('a sleep is not hidden inside a check', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const rows = scanSleepInsideCheck(dir);
  const total = rows.reduce((n, r) => n + r.hits.length, 0);
  assert.ok(total <= SLEEP_IN_CHECK_CEILING, `${total} sleeps inside check, ceiling ${SLEEP_IN_CHECK_CEILING}\n` + rows.map((r) => `${r.hits.length} ${r.name}`).join('\n'));
});
