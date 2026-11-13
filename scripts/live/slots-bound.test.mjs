import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runBounded } from './slots.mjs';

test('a non-finite limit does not pretend the work ran', async () => {
  let n = 0;
  await assert.rejects(
    () => runBounded(['a', 'b'], Number.NaN, async (x) => { n += 1; return x; }),
    /limit/,
  );
  assert.equal(n, 0);
});

test('limit 2 keeps input order', async () => {
  const results = await runBounded([1, 2, 3, 4], 2, async (n) => n * 10);
  assert.deepEqual(results, [10, 20, 30, 40]);
});

test('limit 0 still runs the work', async () => {
  const results = await runBounded([1, 2], 0, async (x) => x);
  assert.deepEqual(results, [1, 2]);
});
