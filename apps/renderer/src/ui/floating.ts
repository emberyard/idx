import { layout } from '@idx/tokens';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

export interface Rect { left: number; top: number; width: number; height: number }
export type FloatSide = 'top' | 'bottom';
export interface FloatOpts { side: FloatSide; align: 'start' | 'end' | 'center'; /** Menus and popovers: clear the edge of the box the anchor sits in (`avoidBox`). Tooltips stay on their anchor. */ avoid?: boolean; /** Replaces the usual offset. A path tip above a link passes a larger one so it clears the action bar. */ gap?: number }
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
export function spaceAround(a: Rect, viewport: Viewport, gap: number = layout.floatOffset): Record<FloatSide, number> {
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
  const gap = o.gap ?? layout.floatOffset;
  const m = layout.viewportMargin;
  const room = spaceAround(a, o.viewport, gap);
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

/**
 * ticket 2044: a submenu's place: beside the menu that holds its row, level with the row, 4 px away. The right side when it fits there, else the
 * left, else the roomier of the two, over the menu's edge. It never leaves the window.
 */
export function placeBeside(row: Rect, menu: Rect, f: { width: number; height: number }, view: Viewport): Placement {
  const m = layout.viewportMargin;
  const right = view.width - m - (menu.left + menu.width + BESIDE_GAP);
  const left = menu.left - BESIDE_GAP - m;
  const onRight = right >= f.width || (left < f.width && right >= left);
  const maxHeight = Math.max(0, view.height - 2 * m);
  const h = Math.min(f.height, maxHeight);
  const maxWidth = Math.max(0, view.width - 2 * m);
  const x = onRight ? menu.left + menu.width + BESIDE_GAP : menu.left - BESIDE_GAP - f.width;
  return {
    left: clamp(x, m, Math.max(m, view.width - m - f.width)),
    // The first row stands level with the row that opened it: the box's own edge and padding stand above it.
    top: clamp(row.top - BESIDE_LIFT, m, Math.max(m, view.height - m - h)),
    side: 'bottom', maxHeight, maxWidth,
  };
}
const BESIDE_GAP = 4;
const BESIDE_LIFT = 5;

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

/**
 * ticket 1183 (R2-11): a chip inside the message box opened its menu from the chip's own edge, so the menu covered the top of the box (45 px) and drew over
 * its edge. An anchor that sits inside a box marked `[data-float-clear]` (the message box, `.composer-surface`, is one) places the menu against THAT box's
 * edge instead, keeping the anchor's own left and width for alignment. The gap and the viewport margin are the collision padding.
 */
export const FLOAT_CLEAR = '[data-float-clear], .composer-surface';
export function avoidBox(anchor: Element, a: Rect): Rect {
  const box = anchor.closest(FLOAT_CLEAR);
  if (!box) return a;
  const b = box.getBoundingClientRect();
  return { left: a.left, width: a.width, top: b.top, height: b.height };
}

/**
 * ticket 1339: true when the anchor is gone or can no longer be seen: removed from the page, or scrolled out of the window or out of any
 * ancestor that clips it (a scrolling list, an `overflow: hidden` pane). A floating layer whose trigger is lost closes (`onLost`).
 */
export function anchorLost(el: HTMLElement | null | undefined, viewport: Viewport = { width: window.innerWidth, height: window.innerHeight }): boolean {
  if (!el || !el.isConnected) return true;
  const r = el.getBoundingClientRect();
  // Not measurable (display: none for a moment, or a test DOM with no layout): not lost.
  if (r.width === 0 && r.height === 0) return false;
  const off = (b: { left: number; top: number; right: number; bottom: number }) => r.bottom <= b.top || r.top >= b.bottom || r.right <= b.left || r.left >= b.right;
  if (off({ left: 0, top: 0, right: viewport.width, bottom: viewport.height })) return true;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    if (off(p.getBoundingClientRect())) return true;
  }
  return false;
}

export function useFloating(
  anchor: RefObject<HTMLElement | null>,
  floating: RefObject<HTMLElement | null>,
  open: boolean,
  opts: FloatOpts & { /** ticket 1339: called when the anchor is removed or scrolls out of sight; the layer closes. */ onLost?: () => void },
): Placement | null {
  const [pos, setPos] = useState<Placement | null>(null);
  const lost = useRef(opts.onLost);
  lost.current = opts.onLost;
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      if (lost.current && anchorLost(anchor.current)) { lost.current(); return; }
      const a0 = anchor.current?.getBoundingClientRect();
      const a = a0 && anchor.current && opts.avoid ? avoidBox(anchor.current, a0) : a0;
      const el = floating.current;
      const f = el?.getBoundingClientRect();
      if (!a || !el || !f) return;
      // Natural height: a capped (scrolling) element reports its full content in scrollHeight.
      const placed = { side: opts.side, align: opts.align, viewport: viewport(), ...(opts.gap === undefined ? {} : { gap: opts.gap }) };
      // The laid-out width: an entrance animation scales the box while it is measured, which pushed end-aligned menus past their button.
      const p = placeFloating(a, { width: el.offsetWidth || f.width, height: Math.max(f.height, el.scrollHeight) }, placed);
      setPos((prev) => (same(prev, p) ? prev : p));
    };
    update();
    return watch(update, [anchor.current, floating.current]);
  }, [anchor, floating, open, opts.side, opts.align, opts.gap]);
  return pos;
}

/** `placeBeside`, kept while the submenu is open. `row` is the row that opened it. */
export function useBeside(row: HTMLElement | null, floating: RefObject<HTMLElement | null>, open: boolean): Placement | null {
  const [pos, setPos] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    if (!open || !row) return undefined;
    const update = () => {
      const el = floating.current;
      const menu = row.closest<HTMLElement>('[role="menu"]');
      if (!el || !menu) return;
      const p = placeBeside(row.getBoundingClientRect(), menu.getBoundingClientRect(), { width: el.offsetWidth, height: Math.max(el.offsetHeight, el.scrollHeight) }, viewport());
      setPos((prev) => (same(prev, p) ? prev : p));
    };
    update();
    return watch(update, [row, floating.current]);
  }, [row, floating, open]);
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
