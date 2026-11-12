import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeLiveRetries, LIVE_RETRY, retryEnabled, retryRecord, retryStatusPhrase, retrySummaryLines } from './live-retry.mjs';

const fail = (suite, line = 'FAIL harness ran to the end') => ({ suite, line });
const pass = { ok: true };
const miss = { ok: false };

test('no failures: nothing is retried and the run is green', () => {
  const v = judgeLiveRetries({ failed: [], enabled: true, alone: {} });
  assert.deepEqual(v, { retried: [], failed: [], skipped: null });
  assert.deepEqual(retrySummaryLines(v.retried), ['retried: 0']);
  assert.equal(retryStatusPhrase({ ok: 129, retried: v.retried }), '');
});

test('one parallel failure is rescued when it then passes twice alone', () => {
  const v = judgeLiveRetries({ failed: [fail('closemany', 'FAIL timeout')], enabled: true, alone: { closemany: [pass, pass] } });
  assert.deepEqual(v.failed, []);
  assert.equal(v.retried.length, 1);
  assert.equal(v.retried[0].suite, 'closemany');
  assert.equal(v.retried[0].alone, '2/2');
  assert.deepEqual(retrySummaryLines(v.retried), [
    'RETRIED live:closemany (failed in parallel: FAIL timeout; passed alone 2/2)',
    'retried: 1',
  ]);
  assert.equal(retryStatusPhrase({ ok: 129, retried: v.retried }), '129 ok, 1 retried: closemany');
  assert.deepEqual(retryRecord(v.retried), { retried: [{ suite: 'closemany', parallelFailure: 'FAIL timeout', alone: '2/2' }] });
});

test('a suite that fails again alone stays red', () => {
  const v = judgeLiveRetries({ failed: [fail('attach')], enabled: true, alone: { attach: [miss] } });
  assert.deepEqual(v.retried, []);
  assert.deepEqual(v.failed, ['attach']);
});

test('a suite that passes once and then fails stays red', () => {
  const v = judgeLiveRetries({ failed: [fail('browsererrors')], enabled: true, alone: { browsererrors: [pass, miss] } });
  assert.deepEqual(v.retried, []);
  assert.deepEqual(v.failed, ['browsererrors']);
});

test('four parallel failures are not retried', () => {
  const failed = ['a', 'b', 'c', 'd'].map((s) => fail(s));
  const v = judgeLiveRetries({ failed, enabled: true, alone: { a: [pass, pass], b: [pass, pass], c: [pass, pass], d: [pass, pass] } });
  assert.equal(v.skipped, 'cap');
  assert.deepEqual(v.retried, []);
  assert.deepEqual(v.failed, ['a', 'b', 'c', 'd']);
  assert.equal(LIVE_RETRY.cap, 3);
  assert.equal(LIVE_RETRY.alonePasses, 2);
});

test('IDX_LIVE_RETRY=0 retries nothing, even a single failure that would have passed alone', () => {
  assert.equal(retryEnabled({}), true);
  assert.equal(retryEnabled({ IDX_LIVE_RETRY: '1' }), true);
  assert.equal(retryEnabled({ IDX_LIVE_RETRY: '0' }), false);
  const v = judgeLiveRetries({ failed: [fail('closemany')], enabled: retryEnabled({ IDX_LIVE_RETRY: '0' }), alone: { closemany: [pass, pass] } });
  assert.equal(v.skipped, 'disabled');
  assert.deepEqual(v.retried, []);
  assert.deepEqual(v.failed, ['closemany']);
});
