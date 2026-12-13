import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { HISTORY } from '#config';
import { makeMessage, textPart } from '../test/fixtures';
import type { Message } from '../host/rpc';
import { scrollParent, useDelayedFlag, useHistoryPaging, usePrependOnly } from './useHistoryPaging';

/** IDX-1196: history paging pins the first page to the bottom and asks for older rows only near the top. */

function install(el: HTMLElement, height = 5000) {
  let scrollTop = 0;
  let scrollHeight = height;
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (v: number) => {
      if (v === scrollTop) return;
      scrollTop = v;
      el.dispatchEvent(new Event('scroll'));
    },
  });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 400 });
  return { top: () => scrollTop, userScroll: (v: number) => { el.scrollTop = v; } };
}

const msg = (id: string): Message => makeMessage({ id, role: 'assistant', parts: [textPart(id)] });

describe('scrollParent', () => {
  it('walks to the nearest ancestor that scrolls and skips one that does not', () => {
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    const mid = document.createElement('div');
    const inner = document.createElement('div');
    scroller.append(mid); mid.append(inner);
    document.body.append(scroller);
    expect(scrollParent(inner)).toBe(scroller);
    expect(scrollParent(null)).toBeNull();
    scroller.style.overflowY = 'visible';
    expect(scrollParent(inner)).toBeNull();
    scroller.remove();
  });
});

function Page({
  sessionId, ready, messages, canLoadOlder, loadOlder, metrics,
}: {
  sessionId: string;
  ready: boolean;
  messages: Message[];
  canLoadOlder: boolean;
  loadOlder: () => void;
  metrics: { current: ReturnType<typeof install> | null };
}) {
  const logRef = useRef<HTMLDivElement>(null);
  useHistoryPaging({ logRef, sessionId, ready, messages, canLoadOlder, loadOlder });
  return (
    <div
      data-testid="scroller"
      style={{ overflowY: 'auto' }}
      ref={(node) => { if (node && metrics.current === null) metrics.current = install(node); }}
    >
      <div ref={logRef}>{messages.map((m) => <div key={m.id}>{m.id}</div>)}</div>
    </div>
  );
}

describe('useHistoryPaging', () => {
  it('starts a ready page at the bottom and does not ask for older rows there', () => {
    const loadOlder = vi.fn();
    const metrics = { current: null as ReturnType<typeof install> | null };
    render(<Page sessionId="a" ready messages={[msg('c')]} canLoadOlder loadOlder={loadOlder} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(5000);
    expect(loadOlder).not.toHaveBeenCalled();
  });

  it('does not pin or page before the first page is ready', () => {
    const loadOlder = vi.fn();
    const metrics = { current: null as ReturnType<typeof install> | null };
    render(<Page sessionId="a" ready={false} messages={[]} canLoadOlder loadOlder={loadOlder} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(0);
    expect(loadOlder).not.toHaveBeenCalled();
  });

  it('asks for the previous page only when the reader is near the top, and a switch back to the bottom does not', () => {
    const loadOlder = vi.fn();
    const metrics = { current: null as ReturnType<typeof install> | null };
    const { rerender } = render(<Page sessionId="a" ready messages={[msg('c')]} canLoadOlder loadOlder={loadOlder} metrics={metrics} />);
    act(() => { metrics.current!.userScroll(HISTORY.loadOlderPx); });
    expect(loadOlder).toHaveBeenCalledTimes(1);
    act(() => { metrics.current!.userScroll(HISTORY.loadOlderPx + 50); });
    expect(loadOlder).toHaveBeenCalledTimes(1);
    rerender(<Page sessionId="b" ready messages={[msg('c')]} canLoadOlder={false} loadOlder={loadOlder} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(5000);
    act(() => { metrics.current!.userScroll(0); });
    expect(loadOlder).toHaveBeenCalledTimes(1);
  });
});

function Flag({ on, ms }: { on: boolean; ms: number }) {
  const shown = useDelayedFlag(on, ms);
  return <span data-testid="flag">{shown ? 'on' : 'off'}</span>;
}

describe('useDelayedFlag', () => {
  it('stays off when the flag drops before the wait, and turns on only after a full wait', () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<Flag on={false} ms={400} />);
      rerender(<Flag on ms={400} />);
      act(() => { vi.advanceTimersByTime(399); });
      expect(screen.getByTestId('flag')).toHaveTextContent('off');
      rerender(<Flag on={false} ms={400} />);
      act(() => { vi.advanceTimersByTime(400); });
      expect(screen.getByTestId('flag')).toHaveTextContent('off');
      rerender(<Flag on ms={400} />);
      act(() => { vi.advanceTimersByTime(400); });
      expect(screen.getByTestId('flag')).toHaveTextContent('on');
    } finally { vi.useRealTimers(); }
  });
});

function Prepend({ messages }: { messages: Message[] }) {
  return <span data-testid="pre">{usePrependOnly(messages) ? 'yes' : 'no'}</span>;
}

describe('usePrependOnly', () => {
  it('is true only on the render that added older rows', () => {
    const c = msg('c');
    const d = msg('d');
    const page = [c, d];
    const older = [msg('a'), msg('b'), c, d];
    const { rerender } = render(<Prepend messages={page} />);
    expect(screen.getByTestId('pre')).toHaveTextContent('no');
    rerender(<Prepend messages={older} />);
    expect(screen.getByTestId('pre')).toHaveTextContent('yes');
    rerender(<Prepend messages={older} />);
    expect(screen.getByTestId('pre')).toHaveTextContent('no');
  });

  it('IDX-1690: a background reload of an open chat (ready off, then on) does not pull a reader who scrolled up back down', () => {
    const loadOlder = vi.fn();
    const metrics = { current: null as ReturnType<typeof install> | null };
    const { rerender } = render(<Page sessionId="a" ready messages={[msg('c')]} canLoadOlder={false} loadOlder={loadOlder} metrics={metrics} />);
    act(() => { metrics.current!.userScroll(1200); });
    rerender(<Page sessionId="a" ready={false} messages={[msg('c')]} canLoadOlder={false} loadOlder={loadOlder} metrics={metrics} />);
    rerender(<Page sessionId="a" ready messages={[msg('c')]} canLoadOlder={false} loadOlder={loadOlder} metrics={metrics} />);
    expect(metrics.current!.top()).toBe(1200);
  });
});
