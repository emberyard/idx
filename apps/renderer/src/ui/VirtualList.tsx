import { LISTS } from '#config';
import { type CSSProperties, type KeyboardEvent, type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';

export interface VirtualListHandle {
  /** Brings row `index` into view (keyboard navigation), scrolling as little as possible. */
  scrollToIndex(index: number): void;
}

/** The rows to render for a viewport: [start, end) with `overscan` rows either side. Pure, for tests. */
export function visibleRange(count: number, rowPx: number, scrollTop: number, viewportPx: number, overscan: number = LISTS.overscanRows): { start: number; end: number } {
  if (count <= 0 || rowPx <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowPx);
  const last = Math.ceil((Math.max(0, scrollTop) + Math.max(viewportPx, rowPx)) / rowPx);
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + overscan) };
}

export interface VirtualListProps<T> {
  items: readonly T[];
  /** Every row is exactly this tall (px, from config `LISTS.rowPx`): no measuring, no layout jumps. */
  rowPx: number;
  getKey: (item: T, index: number) => string;
  renderRow: (item: T, index: number) => ReactNode;
  className?: string;
  /** Accessible list semantics: rows render as `role` children of this container. */
  role?: 'listbox' | 'list' | 'menu';
  label: string;
  /** Lists at or under this size render every row (plain DOM, cheap); bigger ones are windowed. */
  virtualizeOver?: number;
  /** ticket 2030: while every row is in the DOM, a row may be taller than `rowPx` (a name that wraps). A windowed list keeps the fixed height. */
  grow?: boolean;
  handle?: Ref<VirtualListHandle>;
  id?: string;
  activeId?: string | undefined;
  /** ticket 1264: a list that takes focus itself (arrow keys, Space to select), and lets several rows be selected. */
  tabIndex?: number;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  multiselectable?: boolean;
}

/**
 * ticket 76: a fixed-row-height windowed list. Only the rows in (and `LISTS.overscanRows` around) the viewport are in the
 * DOM, so 500 projects or 300 chats scroll at frame rate; total height is reserved up front so nothing jumps.
 */
export const VIRTUAL_LIST_VARIANTS = ['list'] as const;
export function VirtualList<T>({ items, rowPx, getKey, renderRow, className, role = 'list', label, virtualizeOver = LISTS.virtualizeOver, grow = false, handle, id, activeId, tabIndex, onKeyDown, multiselectable }: VirtualListProps<T>) {
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState<number>(LISTS.fallbackViewportPx);
  const windowed = items.length > virtualizeOver;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => { if (el.clientHeight > 0) setViewport(el.clientHeight); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const frame = useRef(0);
  const onScroll = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      setScrollTop(scroller.current?.scrollTop ?? 0);
    });
  }, []);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);

  useImperativeHandle(handle, () => ({
    scrollToIndex(index: number) {
      const el = scroller.current;
      if (!el) return;
      if (grow && !windowed) { el.querySelector(`[data-row-index="${index}"]`)?.scrollIntoView?.({ block: 'nearest' }); return; }
      const top = index * rowPx;
      const view = el.clientHeight || viewport;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + rowPx > el.scrollTop + view) el.scrollTop = top + rowPx - view;
      setScrollTop(el.scrollTop);
    },
  }), [rowPx, viewport, grow, windowed]);

  const { start, end } = windowed ? visibleRange(items.length, rowPx, scrollTop, viewport) : { start: 0, end: items.length };
  const rows: ReactNode[] = [];
  for (let i = start; i < end; i++) {
    const item = items[i] as T;
    const style: CSSProperties = windowed ? { position: 'absolute', top: i * rowPx, left: 0, right: 0, height: rowPx } : grow ? { minHeight: rowPx } : { height: rowPx };
    rows.push(<div key={getKey(item, i)} style={style} data-row-index={i}>{renderRow(item, i)}</div>);
  }
  return (
    <div ref={scroller} onScroll={onScroll} id={id} role={role} data-kit="virtual-list" data-variant="list" aria-label={label} aria-activedescendant={activeId}
      tabIndex={tabIndex} onKeyDown={onKeyDown} aria-multiselectable={multiselectable || undefined}
      data-virtual={windowed || undefined} data-rendered={end - start} data-total={items.length}
      className={cn('min-h-0 overflow-y-auto overscroll-contain', className)}>
      <div style={windowed ? { position: 'relative', height: items.length * rowPx } : undefined}>{rows}</div>
    </div>
  );
}
