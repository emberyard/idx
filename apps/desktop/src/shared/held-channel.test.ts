import { describe, expect, it, vi } from 'vitest';
import { heldChannel } from './held-channel';

describe('heldChannel (IDX-41)', () => {
  it('holds messages until the first subscriber, then delivers them in order and live after', () => {
    let deliver: (m: string) => void = () => {};
    const ch = heldChannel<string>((d) => { deliver = d; }, 8);
    deliver('a'); deliver('b');
    const cb = vi.fn();
    ch.subscribe(cb);
    deliver('c');
    expect(cb.mock.calls.map(([m]) => m)).toEqual(['a', 'b', 'c']);
  });

  it('drops the oldest beyond the cap, and stops delivering after unsubscribe', () => {
    let deliver: (m: number) => void = () => {};
    const ch = heldChannel<number>((d) => { deliver = d; }, 2);
    [1, 2, 3].forEach((n) => deliver(n));
    const cb = vi.fn();
    const off = ch.subscribe(cb);
    off();
    deliver(4);
    expect(cb.mock.calls.map(([m]) => m)).toEqual([2, 3]);
  });
});
