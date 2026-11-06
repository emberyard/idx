import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hold, until, untilGone } from './lib.mjs';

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
