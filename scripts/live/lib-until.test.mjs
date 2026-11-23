import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { assertScratchDir, guardVerdict, dirStamp, hold, quiet, results, see, settled, sleep, until, untilGone, watchUntilEnds, whileLive } from './lib.mjs';

test('a check rejects a string result and a missing result', () => {
  const { check, list } = results();
  assert.throws(() => check('seen', 'the row was there'), /real result/);
  assert.throws(() => check('seen'), /real result/);
  assert.throws(() => check('seen', Promise.resolve(false)), /real result/);
  assert.equal(list.length, 0);
  check('ready', false);
  assert.deepEqual(list.map((r) => r.ok), [false]);
});

test('a real IDX data directory is refused', () => {
  const real = join(homedir(), 'Library', 'Application Support', 'IDX');
  assert.throws(() => assertScratchDir(real), /real IDX directory/);
  assert.throws(() => assertScratchDir(join(real, 'conversations')), /real IDX directory/);
  assert.doesNotThrow(() => assertScratchDir('/tmp/idx-1030-scratch'));
});

test('a symlink into the real IDX directory is refused', () => {
  const real = join(homedir(), 'Library', 'Application Support', 'IDX');
  const link = '/tmp/idx-1030-symlink-guard';
  rmSync(link, { force: true });
  symlinkSync(real, link);
  try {
    assert.throws(() => assertScratchDir(link), /real IDX directory/);
    assert.throws(() => assertScratchDir(join(link, 'conversations')), /real IDX directory/);
  } finally {
    rmSync(link, { force: true });
  }
  const scratch = '/tmp/idx-1030-scratch-link';
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync('/tmp/idx-1030-scratch-target', { recursive: true });
  symlinkSync('/tmp/idx-1030-scratch-target', scratch);
  try {
    assert.doesNotThrow(() => assertScratchDir(scratch));
  } finally {
    rmSync(scratch, { force: true });
  }
});

test('see returns the value it found and the last look when it never appears', async () => {
  const hit = await see('row', () => 'release gate', 200, 10);
  assert.equal(hit.ok, true);
  assert.equal(hit.value, 'release gate');
  let n = 0;
  const miss = await see('row', () => { n += 1; return null; }, 40, 10);
  assert.equal(miss.ok, false);
  assert.equal(miss.value, null);
  assert.ok(n >= 2);
});

test('until returns the first truthy value and ignores false', async () => {
  let n = 0;
  const got = await until('tick', () => { n += 1; return n < 3 ? false : 'yes'; }, 2000, 10);
  assert.equal(got, 'yes');
  assert.equal(n, 3);
});

test('untilGone finishes when the value disappears', async () => {
  let left = 2;
  const got = await untilGone('row', () => { left -= 1; return left > 0 ? 'still here' : null; }, 2000, 10);
  assert.equal(got, true);
  assert.equal(left, 0);
});

test('whileLive fails if the condition dies before the minimum and stops when it ends after', async () => {
  const early = await whileLive('gone', () => false, { minMs: 500, maxMs: 2000, every: 20 });
  assert.equal(early, false);
  let n = 0;
  const t0 = Date.now();
  const ended = await whileLive('brief', () => { n += 1; return n < 4; }, { minMs: 30, maxMs: 2000, every: 20 });
  assert.equal(ended, true);
  assert.ok(Date.now() - t0 < 1500);
});

test('whileLive does not treat a slow first miss as a stream that lived', async () => {
  const lived = await whileLive('slow miss', async () => { await sleep(80); return false; }, { minMs: 40, maxMs: 2000, every: 20 });
  assert.equal(lived, false);
});

test('watchUntilEnds throws when the thing never starts and returns when it lives then ends', async () => {
  await assert.rejects(() => watchUntilEnds('missing', () => false, { startMs: 40, minMs: 20, maxMs: 200, every: 10 }), /missing: it never started/);
  let n = 0;
  const ok = await watchUntilEnds('brief', () => { n += 1; return n < 5; }, { startMs: 200, minMs: 20, maxMs: 2000, every: 10 });
  assert.equal(ok, true);
});

test('settled fails the run when the app is still up and passes when it has already exited', async () => {
  const prev = process.exitCode;
  const stuck = { exitCode: null, signalCode: null };
  assert.equal(await settled({ app: stuck }, 40), false);
  assert.equal(process.exitCode, 1);
  process.exitCode = prev;
  assert.equal(await settled({ app: { exitCode: 0, signalCode: null } }, 40), true);
  assert.equal(await settled({}, 40), true);
});

test('guardVerdict fails a silent timeout and a leaked window, and passes a clean answer', () => {
  assert.deepEqual(guardVerdict(undefined), { answered: false, fail: true, quitAsked: 0 });
  assert.equal(guardVerdict({ dialogs: [], visible: ['a window'], allDialogs: [] }).fail, true);
  assert.equal(guardVerdict({ dialogs: [{ message: 'still working' }], visible: [], allDialogs: [] }).fail, true);
  const clean = guardVerdict({ dialogs: [], visible: [], allDialogs: [{ message: 'still working on it' }] });
  assert.equal(clean.fail, false);
  assert.equal(clean.quitAsked, 1);
});

test('hold fails as soon as the value breaks and waits the window when it holds', async () => {
  const t0 = Date.now();
  const broke = await hold('count', () => false, 2000, 20);
  assert.equal(broke, false);
  assert.ok(Date.now() - t0 < 500);
  const steady = await hold('steady', () => true, 80, 20);
  assert.equal(steady, true);
  assert.ok(Date.now() - t0 >= 80);
});

test('untilGone times out while the value is still there', async () => {
  await assert.rejects(() => untilGone('stuck', () => 'still', 40, 10), /timeout waiting for stuck/);
});

test('quiet returns once the value stops changing, and throws if it never does', async () => {
  let n = 0;
  const v = await quiet('size', async () => (n++ < 3 ? n : 99), { quietMs: 60, every: 10, maxMs: 2000 });
  assert.equal(v, 99);
  let k = 0;
  await assert.rejects(quiet('moving', async () => k++, { quietMs: 60, every: 10, maxMs: 150 }), /go quiet/);
});

test('dirStamp moves when a file is written and is empty for a missing dir', () => {
  assert.deepEqual(dirStamp('/tmp/idx-1195-no-such-dir'), { files: 0, newest: 0 });
  const d = join('/tmp', `idx-1195-stamp-${process.pid}`);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(join(d, 'sub'), { recursive: true });
  try {
    assert.equal(dirStamp(d).files, 0);
    writeFileSync(join(d, 'sub', 'a.json'), '{}');
    assert.equal(dirStamp(d).files, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
