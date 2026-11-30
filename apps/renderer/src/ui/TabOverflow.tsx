import { ChevronDown } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { DropdownMenu } from './DropdownMenu';

/**
 * ticket 76: a tab strip with many tabs shows the first `max` (always including the active one, which takes the last
 * visible slot when it would otherwise overflow) and moves the rest into a "N more" menu. Strip width never depends on
 * the tab count beyond `max`, so the strip does not grow a scrollbar or push its buttons away.
 */
export function splitTabs<T extends { id: string }>(tabs: readonly T[], activeId: string | null | undefined, max: number): { visible: T[]; overflow: T[] } {
  if (tabs.length <= max) return { visible: [...tabs], overflow: [] };
  const activeAt = tabs.findIndex((t) => t.id === activeId);
  const head = tabs.slice(0, max);
  if (activeAt >= max) head[max - 1] = tabs[activeAt]!;
  const shown = new Set(head.map((t) => t.id));
  return { visible: head, overflow: tabs.filter((t) => !shown.has(t.id)) };
}

/**
 * ticket 631: how many tabs of at least `tabMin` px (plus `gap` between them) fit in `width` px, never more than `max`. When some
 * do not fit, one more tab's room is kept for the "N more" button. At least one tab (the active one) always shows.
 */
export function tabsThatFit(count: number, width: number, tabMin: number, gap: number, max: number): number {
  if (!(width > 0) || !(tabMin > 0)) return Math.min(count, max);
  const slots = (w: number) => Math.floor((w + gap) / (tabMin + gap));
  const all = Math.min(max, slots(width));
  if (count <= all) return count;
  return Math.max(1, Math.min(max, slots(width - tabMin - gap)));
}

/**
 * ticket 1338: how many tabs to show when the strip's measured `room` may already leave out the "All tabs N" button (`tailShown`: it was on
 * screen when the room was read). Then the room is not reduced for it a second time; otherwise as `tabsThatFit`.
 */
export function tabsToShow(count: number, room: number, tabMin: number, gap: number, max: number, tailShown: boolean): number {
  if (!(room > 0)) return Math.min(count, max);
  if (!tailShown) return tabsThatFit(count, room, tabMin, gap, max);
  return Math.max(1, Math.min(count, max, Math.floor((room + gap) / (tabMin + gap))));
}

/**
 * ticket 631: the room a tab strip has for its tabs, measured: the strip's inner width minus its trailing buttons (`[data-strip-tail]`,
 * each with the strip's gap before it), and that gap. `room` is 0 until measured (callers then show up to their count cap).
 */
export function useStripRoom(ref: React.RefObject<HTMLElement | null>): { room: number; gap: number } {
  const [fit, setFit] = useState({ room: 0, gap: 0 });
  const measure = useRef<() => void>(() => {});
  measure.current = () => {
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const gap = Number.parseFloat(cs.columnGap) || 0;
    const tail = [...el.querySelectorAll<HTMLElement>('[data-strip-tail]')].reduce((n, t) => n + t.offsetWidth + gap, 0);
    const pad = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
    const room = Math.max(0, Math.floor(el.clientWidth - pad - tail));
    setFit((prev) => (prev.room === room && prev.gap === gap ? prev : { room, gap }));
  };
  const ro = useRef<ResizeObserver | null>(null);
  const tails = useRef<HTMLElement[]>([]);
  // ticket 1352: widths as the observer reports them (the strip's content box, each trailing button's border box), so working out the room reads
  // no layout. Reading widths on each render forced a layout of the whole window (~10-15 ms of a 400-turn chat switch).
  const widths = useRef(new Map<Element, number>());
  const gapPx = useRef<number | null>(null);
  const fromObserved = (): void => {
    const el = ref.current;
    const w = el ? widths.current.get(el) : undefined;
    if (!el || w === undefined) return;
    if (gapPx.current === null) gapPx.current = Number.parseFloat(getComputedStyle(el).columnGap) || 0;
    const gap = gapPx.current;
    const tail = tails.current.reduce((n, t) => n + (widths.current.get(t) ?? 0) + gap, 0);
    const room = Math.max(0, Math.floor(w - tail));
    setFit((prev) => (prev.room === room && prev.gap === gap ? prev : { room, gap }));
  };
  const observed = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => () => { ro.current?.disconnect(); ro.current = null; observed.current = null; tails.current = []; widths.current.clear(); }, []);
  // ticket 1338: a trailing button that appears or changes (the "All tabs N" chip once some tabs overflow) changes the room without resizing the
  // row itself. It is observed (a change of its width reports through the observer). Checking which strip and which trailing buttons are on
  // screen reads no layout; the strip element itself can be replaced (the row moves into a group's header), so it is checked on every render.
  useLayoutEffect(() => {
    const el = ref.current;
    if (typeof ResizeObserver === 'undefined') {
      if (!el) return;
      const now = [...el.querySelectorAll<HTMLElement>('[data-strip-tail]')];
      if (el !== observed.current || now.length !== tails.current.length || now.some((t, i) => t !== tails.current[i])) { observed.current = el; tails.current = now; measure.current(); }
      return;
    }
    if (el !== observed.current) {
      ro.current?.disconnect(); widths.current.clear(); tails.current = []; observed.current = el;
      if (!el) { ro.current = null; return; }
      // The first report arrives after the browser lays the strip out, before it paints: no measuring here.
      const obs = new ResizeObserver((entries) => {
        for (const e of entries) widths.current.set(e.target, e.target === observed.current ? e.contentRect.width : (e.borderBoxSize?.[0]?.inlineSize ?? (e.target as HTMLElement).offsetWidth));
        fromObserved();
      });
      ro.current = obs;
      obs.observe(el);
    }
    if (!el) return;
    const obs = ro.current!;
    const now = [...el.querySelectorAll<HTMLElement>('[data-strip-tail]')];
    const was = tails.current;
    if (now.length === was.length && now.every((t, i) => t === was[i])) return;
    tails.current = now;
    for (const t of was) if (!now.includes(t)) { obs.unobserve(t); widths.current.delete(t); }
    for (const t of now) if (!was.includes(t)) obs.observe(t);
    // A button that left gives its room back now; a new one reports its width through the observer.
    if (was.some((t) => !now.includes(t))) fromObserved();
  });
  return fit;
}

/** The "N more" trigger and its menu of overflowed tabs. Renders nothing when nothing overflows. */
export function TabOverflowMenu({ tabs, label, onSelect, className }: { tabs: ReadonlyArray<{ id: string; label: string }>; label: string; onSelect(id: string): void; className?: string }) {
  if (tabs.length === 0) return null;
  return (
    <DropdownMenu label={label}
      entries={tabs.map((t) => ({ kind: 'item' as const, id: t.id, label: t.label, onSelect: () => onSelect(t.id) }))}
      trigger={(p) => (
        <button type="button" {...p} aria-label={`${label}: ${tabs.length} more`}
          className={cn('flex min-h-control-xs shrink-0 items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground transition-quick state-fill hover:text-foreground', className)}>
          {`${tabs.length} more`}<ChevronDown aria-hidden className="size-icon-sm" />
        </button>
      )} />
  );
}
