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
  /** ticket 2043: a windowed list whose rows may be taller than `rowPx` (a title that wraps): each row drawn is measured; one not drawn yet counts as `rowPx`. */
  measure?: boolean;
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
export function VirtualList<T>({ items, rowPx, getKey, renderRow, className, role = 'list', label, virtualizeOver = LISTS.virtualizeOver, grow = false, measure = false, handle, id, activeId, tabIndex, onKeyDown, multiselectable }: VirtualListProps<T>) {
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState<number>(LISTS.fallbackViewportPx);
  const windowed = items.length > virtualizeOver;
  const heights = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState(0);
  const [width, setWidth] = useState(0);
  // The top of every row (and the total at the end), only when rows are measured.
  let tops: number[] | null = null;
  if (measure && windowed) {
    tops = [0];
    for (let i = 0; i < items.length; i++) tops.push(tops[i]! + (heights.current.get(getKey(items[i] as T, i)) ?? rowPx));
  }
  const topOf = (i: number) => (tops ? tops[i]! : i * rowPx);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const size = () => { if (el.clientHeight > 0) setViewport(el.clientHeight); setWidth(el.clientWidth); };
    size();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(size);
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

  // Reads the rows on screen after they are laid out; a changed height places the rows under it again.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!measure || !windowed || !el) return;
    let changed = false;
    for (const row of el.querySelectorAll<HTMLElement>('[data-row-index]')) {
      const i = Number(row.dataset.rowIndex);
      const h = row.offsetHeight;
      const item = items[i];
      if (h <= 0 || item === undefined) continue;
      const key = getKey(item, i);
      if ((heights.current.get(key) ?? rowPx) !== h) { heights.current.set(key, h); changed = true; }
    }
    if (changed) setMeasured((n) => n + 1);
  });
  void measured;
  void width;

  useImperativeHandle(handle, () => ({
    scrollToIndex(index: number) {
      const el = scroller.current;
      if (!el) return;
      if ((grow || measure) && !windowed) { el.querySelector(`[data-row-index="${index}"]`)?.scrollIntoView?.({ block: 'nearest' }); return; }
      const top = topOf(index);
      const height = tops ? tops[index + 1]! - top : rowPx;
      const view = el.clientHeight || viewport;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + height > el.scrollTop + view) el.scrollTop = top + height - view;
      setScrollTop(el.scrollTop);
    },
  }));

  let { start, end } = windowed ? visibleRange(items.length, rowPx, scrollTop, viewport) : { start: 0, end: items.length };
  if (tops) {
    const at = (y: number) => { let lo = 0; let hi = items.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tops[mid]! <= y) lo = mid; else hi = mid - 1; } return lo; };
    start = Math.max(0, at(scrollTop) - LISTS.overscanRows);
    end = Math.min(items.length, at(scrollTop + Math.max(viewport, rowPx)) + 1 + LISTS.overscanRows);
  }
  const rows: ReactNode[] = [];
  for (let i = start; i < end; i++) {
    const item = items[i] as T;
    const style: CSSProperties = windowed ? { position: 'absolute', top: topOf(i), left: 0, right: 0, ...(tops ? { minHeight: rowPx } : { height: rowPx }) } : grow || measure ? { minHeight: rowPx } : { height: rowPx };
    rows.push(<div key={getKey(item, i)} style={style} data-row-index={i}>{renderRow(item, i)}</div>);
  }
  return (
    <div ref={scroller} onScroll={onScroll} id={id} role={role} data-kit="virtual-list" data-variant="list" aria-label={label} aria-activedescendant={activeId}
      tabIndex={tabIndex} onKeyDown={onKeyDown} aria-multiselectable={multiselectable || undefined}
      data-virtual={windowed || undefined} data-rendered={end - start} data-total={items.length}
      className={cn('min-h-0 overflow-y-auto overscroll-contain', className)}>
      <div style={windowed ? { position: 'relative', height: tops ? tops[items.length] : items.length * rowPx } : undefined}>{rows}</div>
    </div>
  );
}
