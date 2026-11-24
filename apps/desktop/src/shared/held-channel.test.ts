import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heldChannel, latestChannel } from './held-channel';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('heldChannel (IDX-41)', () => {
  it('holds messages until the first subscriber, then delivers them in order and live after', () => {
    let deliver: (m: string) => void = () => {};
    const ch = heldChannel<string>((d) => { deliver = d; }, 8);
    deliver('a'); deliver('b');
    const cb = vi.fn();
    ch.subscribe(cb);
    deliver('c'); // arrives while the backlog waits: queued behind it, order kept
    vi.runAllTimers();
    deliver('d');
    expect(cb.mock.calls.map(([m]) => m)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('drops the oldest beyond the cap, and stops delivering after unsubscribe', () => {
    let deliver: (m: number) => void = () => {};
    const ch = heldChannel<number>((d) => { deliver = d; }, 2);
    [1, 2, 3].forEach((n) => deliver(n));
    const cb = vi.fn();
    const off = ch.subscribe(cb);
    vi.runAllTimers();
    off();
    deliver(4);
    expect(cb.mock.calls.map(([m]) => m)).toEqual([2, 3]);
  });
});

it('the backlog reaches every subscriber registered in the same task, not just the first (verify-refute)', () => {
  vi.useFakeTimers();
  let deliver: (m: string) => void = () => {};
  const ch = heldChannel<string>((d) => { deliver = d; }, 8);
  deliver('show-about');
  const startingScreen = vi.fn();
  const aboutHandler = vi.fn();
  ch.subscribe(startingScreen);
  ch.subscribe(aboutHandler);
  vi.runAllTimers();
  expect(startingScreen).toHaveBeenCalledExactlyOnceWith('show-about');
  expect(aboutHandler).toHaveBeenCalledExactlyOnceWith('show-about');
  vi.useRealTimers();
});

it('a throwing subscriber does not drop the backlog or the next live message', () => {
  vi.useFakeTimers();
  let deliver: (m: string) => void = () => {};
  const ch = heldChannel<string>((d) => { deliver = d; }, 8);
  deliver('a');
  deliver('b');
  const bad = vi.fn(() => { throw new Error('nope'); });
  const good = vi.fn();
  ch.subscribe(bad);
  ch.subscribe(good);
  vi.runAllTimers();
  deliver('c');
  expect(good.mock.calls.map(([m]) => m)).toEqual(['a', 'b', 'c']);
  vi.useRealTimers();
});

describe('latestChannel (Polish A)', () => {
  it('replays the latest value to a late subscriber, and never a stale one after a live delivery', async () => {
    const { latestChannel } = await import('./held-channel');
    let deliver: (v: string) => void = () => {};
    const ch = latestChannel<string>((d) => { deliver = d; });
    deliver('A');
    const got: string[] = [];
    ch.subscribe((v) => got.push(v));
    deliver('B'); // arrives live before the replay timer fires
    vi.runAllTimers();
    expect(got).toEqual(['B']);
    const late: string[] = [];
    ch.subscribe((v) => late.push(v));
    vi.runAllTimers();
    expect(late).toEqual(['B']);
  });

  it('a throwing subscriber does not hide the latest value from the others or from a later subscriber', () => {
    let deliver: (v: string) => void = () => {};
    const ch = latestChannel<string>((d) => { deliver = d; });
    const bad = vi.fn(() => { throw new Error('nope'); });
    const good = vi.fn();
    ch.subscribe(bad);
    ch.subscribe(good);
    deliver('live');
    expect(good).toHaveBeenCalledWith('live');
    const late: string[] = [];
    ch.subscribe((v) => late.push(v));
    vi.runAllTimers();
    expect(late).toEqual(['live']);
  });
});
