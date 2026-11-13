import { describe, expect, it } from 'vitest';
import { Idempotency } from '../src/cli-bridge/guard.js';

describe('Idempotency', () => {
  it('does not drop a call that is still running when the map is over its cap', async () => {
    const idem = new Idempotency(() => 0, 60_000, 1);
    let release: (n: number) => void = () => undefined;
    const gate = new Promise<number>((resolve) => { release = resolve; });
    const a = idem.run('a', () => gate);
    const b = idem.run('b', () => Promise.resolve(2));
    let calls = 0;
    const again = idem.run('a', () => { calls += 1; return Promise.resolve(3); });
    expect(again.replayed).toBe(true);
    expect(again.p).toBe(a.p);
    expect(calls).toBe(0);
    release(1);
    await expect(a.p).resolves.toBe(1);
    await expect(b.p).resolves.toBe(2);
  });
});
