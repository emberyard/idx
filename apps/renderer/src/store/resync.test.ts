import { afterEach, describe, expect, it, vi } from 'vitest';
import { cancelResync, registerSource, registerTasks, runResync } from './resync.js';
import { RESYNC } from '#config';

const offs: (() => void)[] = [];
afterEach(() => { cancelResync(); offs.splice(0).forEach((off) => off()); vi.useRealTimers(); });

const gate = () => { let open!: () => void; const wait = new Promise<void>((r) => { open = r; }); return { wait, open }; };

describe('the catch-up queue', () => {
  it('runs a few at once, lowest priority first', async () => {
    const started: number[] = [];
    const gates = new Map<number, () => void>();
    offs.push(registerTasks('chats', () => Array.from({ length: 10 }, (_, i) => 10 - i).map((p) => ({
      priority: () => p,
      run: () => { started.push(p); const g = gate(); gates.set(p, g.open); return g.wait; },
    }))));
    const done = runResync();
    expect(started).toEqual(Array.from({ length: RESYNC.parallel }, (_, i) => i + 1));
    for (let p = 1; p <= 10; p++) { gates.get(p)!(); await new Promise((r) => setTimeout(r)); }
    await done;
    expect(started).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('retries a failed source without holding up the others', async () => {
    vi.useFakeTimers();
    let tries = 0;
    const other = vi.fn();
    offs.push(registerSource('bad', () => { tries += 1; if (tries < 3) throw new Error('not yet'); }), registerSource('good', other));
    const done = runResync();
    await vi.advanceTimersByTimeAsync(0);
    expect([tries, other.mock.calls.length]).toEqual([1, 1]);
    await vi.advanceTimersByTimeAsync(RESYNC.retryMs[0]! + RESYNC.retryMs[1]!);
    await done;
    expect(tries).toBe(3);
  });

  it('starts over on a second reconnect: the first run knows its answers are old', async () => {
    const currents: (() => boolean)[] = [];
    const g = gate();
    offs.push(registerSource('one', async (current) => { currents.push(current); await g.wait; }));
    void runResync();
    void runResync();
    expect(currents.map((c) => c())).toEqual([false, true]);
    g.open();
  });
});
