import { describe, expect, it } from 'vitest';
import { Idempotency } from '../src/cli-bridge/guard.js';

// IDX-1366 (ports #1052): a call still running is never forgotten, so a retry of its key never runs the change twice.
describe('IDX-1366 Idempotency keeps in-flight calls', () => {
  it('a full map drops a finished call, never a running one', async () => {
    let now = 0;
    const once = new Idempotency<number>(() => now, 60_000, 2);
    let runs = 0;
    let release: (n: number) => void = () => undefined;
    const slow = once.run('write-a', () => { runs += 1; return new Promise<number>((r) => { release = r; }); });
    await once.run('b', async () => 2).p;
    await once.run('c', async () => 3).p;
    await once.run('d', async () => 4).p;
    const retry = once.run('write-a', () => { runs += 1; return Promise.resolve(99); });
    expect(retry.replayed).toBe(true);
    expect(runs).toBe(1);
    release(1);
    expect(await slow.p).toBe(1);
    expect(await retry.p).toBe(1);
  });
  it('a call running longer than the replay window is still not run again; once finished, the window starts', async () => {
    let now = 0;
    const once = new Idempotency<number>(() => now, 1000, 10);
    let runs = 0;
    let release: (n: number) => void = () => undefined;
    once.run('k', () => { runs += 1; return new Promise<number>((r) => { release = r; }); });
    now = 5000;
    expect(once.run('k', () => { runs += 1; return Promise.resolve(2); }).replayed).toBe(true);
    release(1);
    await new Promise((r) => setTimeout(r, 0));
    now = 5500;
    expect(once.run('k', () => { runs += 1; return Promise.resolve(3); }).replayed).toBe(true);
    now = 7000;
    expect(once.run('k', () => { runs += 1; return Promise.resolve(4); }).replayed).toBe(false);
    expect(runs).toBe(2);
  });
});
