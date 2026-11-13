import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOAD_ABORT, parseLoadAverage, waitForLoad } from './load-guard.mjs';

test('a missing load sample aborts instead of looking idle', async () => {
  await assert.rejects(
    () => waitForLoad({ max: 8, load: async () => null, sleep: async () => {}, now: () => 0 }),
    (err) => err?.code === LOAD_ABORT,
  );
});

test('an empty string is not a load of zero', async () => {
  await assert.rejects(
    () => waitForLoad({ max: 8, load: async () => '', sleep: async () => {}, now: () => 0 }),
    (err) => err?.code === LOAD_ABORT,
  );
});

test('a non-finite load aborts instead of polling forever', async () => {
  let calls = 0;
  await assert.rejects(
    () => waitForLoad({
      max: 8,
      load: async () => {
        calls += 1;
        if (calls > 3) throw Object.assign(new Error('kept polling'), { code: 'KEPT_POLLING' });
        return Number.NaN;
      },
      sleep: async () => {},
      now: () => 0,
    }),
    (err) => err?.code === LOAD_ABORT,
  );
  assert.equal(calls, 1);
});

test('zero is a real idle load', async () => {
  assert.equal(await waitForLoad({ max: 8, load: async () => 0, sleep: async () => {}, now: () => 0 }), 0);
});

test('a high load that then falls under the cap resolves', async () => {
  const samples = [30, 12];
  const n = await waitForLoad({ max: 12, load: async () => samples.shift(), sleep: async () => {}, now: () => 0 });
  assert.equal(n, 12);
});

test('a comma decimal is the real 1-minute load, not the integer before the comma', () => {
  assert.equal(parseLoadAverage('load average: 8,50, 9,00, 9,00'), 8.5);
  assert.equal(parseLoadAverage('load averages: 51.36 68.92 65.56'), 51.36);
  assert.equal(parseLoadAverage('no load here'), null);
});
