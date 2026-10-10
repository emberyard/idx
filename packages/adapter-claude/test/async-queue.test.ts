import { describe, expect, it } from 'vitest';
import { AsyncQueue } from '../src/async-queue.js';

describe('AsyncQueue', () => {
  it('delivers items pushed before iteration', async () => {
    const q = new AsyncQueue<number>();
    q.push(1); q.push(2); q.close();
    const seen: number[] = [];
    for await (const n of q) seen.push(n);
    expect(seen).toEqual([1, 2]);
  });
  it('wakes a waiting consumer when an item is pushed later', async () => {
    const q = new AsyncQueue<string>();
    const it = q[Symbol.asyncIterator]();
    const pending = it.next();
    q.push('late');
    await expect(pending).resolves.toEqual({ value: 'late', done: false });
  });
  it('close() ends waiting consumers', async () => {
    const q = new AsyncQueue<string>();
    const pending = q[Symbol.asyncIterator]().next();
    q.close();
    await expect(pending).resolves.toEqual({ value: undefined, done: true });
  });
  it('rejects pushes after close', () => {
    const q = new AsyncQueue<string>();
    q.close();
    expect(() => q.push('x')).toThrow('AsyncQueue is closed');
  });
});
