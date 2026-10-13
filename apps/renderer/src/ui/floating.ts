import { layout } from '@idx/tokens';
import { type RefObject, useLayoutEffect, useState } from 'react';

export interface Rect { left: number; top: number; width: number; height: number }
export type FloatSide = 'top' | 'bottom';
export interface FloatOpts { side: FloatSide; align: 'start' | 'end' | 'center' }
export interface Viewport { width: number; height: number }
/**
 * Where a floating element goes. `maxHeight` is the room on the chosen side (the element scrolls inside it);
 * `maxWidth` is the viewport width less its margins (the element wraps or truncates inside it, never runs off-screen).
 */
export interface Placement { left: number; top: number; side: FloatSide; maxHeight: number; maxWidth: number }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/**
 * Topmost y a floating element may use: below the top bar (window buttons + drag strip, ticket 82). A viewport too short
 * to spare it (tests, tiny windows) falls back to the plain margin.
 */
export function floatTop(viewport: Viewport): number {
  return viewport.height > layout.floatTopInset * 4 ? layout.floatTopInset : layout.viewportMargin;
}

/** Room for a floating element on each side of an anchor (gap, top bar and viewport margin taken off). */
export function spaceAround(a: Rect, viewport: Viewport): Record<FloatSide, number> {
  const gap = layout.floatOffset;
  const m = layout.viewportMargin;
  return {
    bottom: Math.max(0, viewport.height - m - (a.top + a.height + gap)),
    top: Math.max(0, a.top - gap - floatTop(viewport)),
  };
}

/**
 * Collision-aware placement. Keeps the preferred side when the element fits there, else the side where it fits,
 * else the side with more room (and caps the element to that room). Then shifts it inside the viewport margin.
 * `f.height` is the element's natural height (use its scrollHeight when it is already capped).
 */
export function placeFloating(a: Rect, f: { width: number; height: number }, o: FloatOpts & { viewport: Viewport }): Placement {
  const gap = layout.floatOffset;
  const m = layout.viewportMargin;
  const room = spaceAround(a, o.viewport);
  const other: FloatSide = o.side === 'bottom' ? 'top' : 'bottom';
  let side = o.side;
  // An unmeasured element (height 0) still needs some room: never keep a side with none.
  const need = Math.max(f.height, 1);
  if (room[side] < need && (room[other] >= need || room[other] > room[side])) side = other;
  const maxHeight = room[side];
  const h = Math.min(f.height, maxHeight);
  const rawTop = side === 'bottom' ? a.top + a.height + gap : a.top - gap - h;
  const minTop = side === 'top' ? floatTop(o.viewport) : m;
  const top = clamp(rawTop, minTop, Math.max(minTop, o.viewport.height - m - h));
  const maxWidth = Math.max(0, o.viewport.width - 2 * m);
  const w = Math.min(f.width, maxWidth);
  const rawLeft = o.align === 'start' ? a.left : o.align === 'end' ? a.left + a.width - w : a.left + (a.width - w) / 2;
  const left = clamp(rawLeft, m, Math.max(m, o.viewport.width - m - w));
  return { left, top, side, maxHeight, maxWidth };
}

const viewport = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight });
const same = (a: Placement | null, b: Placement) => !!a && a.left === b.left && a.top === b.top && a.side === b.side && a.maxHeight === b.maxHeight && a.maxWidth === b.maxWidth;

/** Calls `update` on window resize/scroll and whenever one of `els` changes size (a list that loads late). */
function watch(update: () => void, els: (HTMLElement | null | undefined)[]): () => void {
  window.addEventListener('resize', update);
  window.addEventListener('scroll', update, true);
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
  for (const el of els) if (el && ro) ro.observe(el);
  return () => {
    window.removeEventListener('resize', update);
    window.removeEventListener('scroll', update, true);
    ro?.disconnect();
  };
}

export function useFloating(
  anchor: RefObject<HTMLElement | null>,
  floating: RefObject<HTMLElement | null>,
  open: boolean,
  opts: FloatOpts,
): Placement | null {
  const [pos, setPos] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const a = anchor.current?.getBoundingClientRect();
      const el = floating.current;
      const f = el?.getBoundingClientRect();
      if (!a || !el || !f) return;
      // Natural height: a capped (scrolling) element reports its full content in scrollHeight.
      const p = placeFloating(a, { width: f.width, height: Math.max(f.height, el.scrollHeight) }, { ...opts, viewport: viewport() });
      setPos((prev) => (same(prev, p) ? prev : p));
    };
    update();
    return watch(update, [anchor.current, floating.current]);
  }, [anchor, floating, open, opts.side, opts.align]);
  return pos;
}

/**
 * Room left between an in-flow popover's edge and the viewport, for popovers positioned by CSS (e.g. `bottom-full`
 * above the composer). `side: 'top'` = the popover grows upward from its bottom edge.
 */
export function useAvailableHeight(el: RefObject<HTMLElement | null>, side: FloatSide, active = true): number | null {
  const [h, setH] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    const update = () => {
      const r = el.current?.getBoundingClientRect();
      if (!r) return;
      const m = layout.viewportMargin;
      const next = Math.max(0, side === 'top' ? r.bottom - floatTop(viewport()) : viewport().height - m - r.top);
      setH((prev) => (prev === next ? prev : next));
    };
    update();
    return watch(update, [el.current]);
  }, [el, side, active]);
  return h;
}
