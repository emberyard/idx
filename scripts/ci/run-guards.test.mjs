import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { runGuardProcs } from './run-guards.mjs';

test('a spawn error fails the guard run instead of hanging', async () => {
  const results = await runGuardProcs([['apps/renderer', ['a.test.ts']]], () => {
    const p = new EventEmitter();
    queueMicrotask(() => p.emit('error', Object.assign(new Error('spawn pnpm'), { code: 'ENOENT' })));
    return p;
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].code, 1);
  assert.equal(results[0].dir, 'apps/renderer');
});

test('close and error together settle once', async () => {
  const results = await runGuardProcs([['packages/protocol', ['t.test.ts']]], () => {
    const p = new EventEmitter();
    queueMicrotask(() => {
      p.emit('error', new Error('ENOENT'));
      p.emit('close', 0);
    });
    return p;
  });
  assert.equal(results[0].code, 1);
});
