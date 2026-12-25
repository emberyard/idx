import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RENDERER } from '#config';
import { JumpToLatest, useFollowLatest, type ScrollMemory } from './JumpToLatest';

/**
 * IDX-1196: the transcript stays pinned to the newest line, and a scroll up is the reader's, not a row leaving above.
 * jsdom does not lay out, so the scroller's scroll metrics are installed on the node before the hook's effects run.
 */

interface Metrics {
  top: () => number;
  setHeight: (h: number) => void;
  userScroll: (top: number) => void;
}

function install(el: HTMLElement, height = 2000, client = 400): Metrics {
  let scrollTop = 0;
  let scrollHeight = height;
  const setTop = (v: number) => {
    if (v === scrollTop) return;
    scrollTop = v;
    el.dispatchEvent(new Event('scroll'));
  };
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => scrollTop, set: setTop });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => client });
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => 640 });
  return { top: () => scrollTop, setHeight: (h) => { scrollHeight = h; }, userScroll: setTop };
}

function memory(initial: Record<string, number | null> = {}) {
  const map = new Map<string, number | null>(Object.entries(initial));
  const store: ScrollMemory = {
    get: (k) => (map.has(k) ? map.get(k)! : null),
    set: (k, v) => { map.set(k, v); },
  };
  return { store, map };
}

const observers: ResizeObserver[] = [];
const OriginalRO = globalThis.ResizeObserver;

beforeEach(() => {
  observers.length = 0;
  class RO {
    cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) { this.cb = cb; observers.push(this as unknown as ResizeObserver); }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = RO as unknown as typeof ResizeObserver;
});
afterEach(() => { globalThis.ResizeObserver = OriginalRO; });

function flushObservers() {
  for (const ro of observers) (ro as unknown as { cb: ResizeObserverCallback }).cb([], ro);
}

function Probe({
  tick, session, working = false, olderOnly = false, ready = true, store, metrics,
}: {
  tick: number;
  session: string;
  working?: boolean;
  olderOnly?: boolean;
  ready?: boolean;
  store?: ScrollMemory;
  metrics: { current: Metrics | null };
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const follow = useFollowLatest(ref, [tick], session, working, olderOnly, store ? { store, ready } : undefined);
  return (
    <div
      data-testid="scroller"
      ref={(node) => {
        ref.current = node;
        if (node && metrics.current === null) metrics.current = install(node);
      }}
    >
      {follow.showJump ? <JumpToLatest onJump={follow.jump} /> : null}
    </div>
  );
}

describe('follow latest', () => {
  it('pins to the new bottom when output arrives while the reader is following', () => {
    const metrics = { current: null as Metrics | null };
    const { rerender } = render(<Probe tick={1} session="a" metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2000);
    metrics.current!.setHeight(2600);
    rerender(<Probe tick={2} session="a" metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2600);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('a hidden window does not pin a running turn; showing it again does', () => {
    let vis = 'hidden';
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    try {
      const metrics = { current: null as Metrics | null };
      render(<Probe tick={1} session="a" working metrics={metrics} />);
      flushObservers();
      expect(document.querySelector('[data-pin-probe]')?.getAttribute('data-arm')).toBeNull();
      expect(metrics.current!.top()).toBe(0);
      vis = 'visible';
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(document.querySelector('[data-pin-probe]')?.getAttribute('data-arm')).toBe('1');
      flushObservers();
      expect(metrics.current!.top()).toBe(2000);
    } finally {
      if (desc) Object.defineProperty(Document.prototype, 'visibilityState', desc);
      else delete (document as { visibilityState?: string }).visibilityState;
    }
  });

  it('scrolling up during a turn shows Jump to latest; choosing it pins again and hides it', () => {
    const metrics = { current: null as Metrics | null };
    const { rerender } = render(<Probe tick={1} session="a" metrics={metrics} />);
    rerender(<Probe tick={1} session="a" working metrics={metrics} />);
    act(() => { metrics.current!.userScroll(300); });
    const jump = screen.getByRole('button', { name: 'Jump to latest' });
    fireEvent.click(jump);
    expect(metrics.current!.top()).toBe(2000);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  // Ticket 1975: a saved place is the distance from the top edge of the view to the end.
  it('a rapid switch restores each chat and does not keep the other chat\'s scroll', () => {
    const mem = memory({ a: 500 });
    const metrics = { current: null as Metrics | null };
    const { rerender } = render(<Probe tick={1} session="a" store={mem.store} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2000 - 500);
    rerender(<Probe tick={1} session="b" store={mem.store} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2000);
    expect(mem.map.has('b')).toBe(false);
    rerender(<Probe tick={1} session="a" store={mem.store} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2000 - 500);
    expect(mem.map.get('a')).toBe(500);
  });

  it('a saved offset waits until the first page is ready, then applies once', () => {
    const mem = memory({ a: 500 });
    const metrics = { current: null as Metrics | null };
    const { rerender } = render(<Probe tick={1} session="a" store={mem.store} ready={false} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(0);
    rerender(<Probe tick={2} session="a" store={mem.store} ready metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2000 - 500);
  });

  it('rows leaving above the fold are not read as the reader scrolling up', () => {
    const metrics = { current: null as Metrics | null };
    const { rerender } = render(<Probe tick={1} session="a" metrics={metrics} />);
    metrics.current!.setHeight(1600);
    act(() => { metrics.current!.userScroll(1600); });
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    metrics.current!.setHeight(2400);
    rerender(<Probe tick={2} session="a" metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2400);
  });

  it('scrolling back near the bottom follows again', () => {
    const metrics = { current: null as Metrics | null };
    const { rerender } = render(<Probe tick={1} session="a" metrics={metrics} />);
    act(() => { metrics.current!.userScroll(400); });
    act(() => { metrics.current!.userScroll(2000 - 400 - RENDERER.followLatestPx + 10); });
    metrics.current!.setHeight(2800);
    rerender(<Probe tick={2} session="a" metrics={metrics} />);
    expect(metrics.current!.top()).toBe(2800);
  });

  it('older history does not count as unseen; output below does', () => {
    const metrics = { current: null as Metrics | null };
    const { rerender } = render(<Probe tick={1} session="a" metrics={metrics} />);
    act(() => { metrics.current!.userScroll(400); });
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    rerender(<Probe tick={2} session="a" olderOnly metrics={metrics} />);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    rerender(<Probe tick={3} session="a" metrics={metrics} />);
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
  });
});
