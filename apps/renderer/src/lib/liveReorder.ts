import { LIVE_REORDER } from '#config';

/**
 * ticket 415 live reorder: ONE engine behind every drag-to-reorder list (project tab strip, sidebar projects and chats, queued messages,
 * browser tabs). While a row is dragged the others slide out of the way (a `transform` with the `base` motion token and the `out`
 * curve), the dragged row's own slot shows where it will land, and the list scrolls when the pointer is near its edge. The browser's
 * drag image is the lifted ghost that follows the pointer. On drop the transforms are cleared in the same frame the real order
 * renders, so rows settle without a jump; the dragged row gets a short settle pulse.
 *
 * The geometry is a pure function (`planReorder`) so it is tested without a browser.
 */
export type Axis = 'x' | 'y';
export interface Span { start: number; end: number }

/** Where the dragged item (index `from`) would land for a pointer at `pos`, and how far every item moves. Spans are as measured before the drag. */
export function planReorder(spans: readonly Span[], from: number, pos: number): { target: number; shifts: number[] } {
  // Target = how many OTHER items have their midpoint before the pointer.
  let target = 0;
  spans.forEach((s, i) => { if (i !== from && (s.start + s.end) / 2 < pos) target++; });
  const shifts = spans.map(() => 0);
  const me = spans[from];
  if (!me) return { target: from, shifts };
  if (target > from) {
    const gap = (spans[from + 1]?.start ?? me.end) - me.end;
    for (let i = from + 1; i <= target; i++) shifts[i] = -((me.end - me.start) + gap);
    shifts[from] = spans[target]!.end - me.end;
  } else if (target < from) {
    const gap = me.start - (spans[from - 1]?.end ?? me.start);
    for (let i = target; i < from; i++) shifts[i] = (me.end - me.start) + gap;
    shifts[from] = spans[target]!.start - me.start;
  }
  return { target, shifts };
}

/** The id the dragged item goes before, or the one it goes after (the last other item); null when the list has no other item. */
export function dropTo(ids: readonly string[], from: number, target: number): { before: string } | { after: string } | null {
  const others = ids.filter((_, i) => i !== from);
  if (others.length === 0) return null;
  return target < others.length ? { before: others[target]! } : { after: others[others.length - 1]! };
}

export interface LiveReorderOptions {
  /** The items in DOM order (the dragged one included). The element that moves is the item itself. */
  items: () => HTMLElement[];
  ids: (el: HTMLElement) => string;
  draggedId: string;
  axis: Axis;
}

interface Active {
  els: HTMLElement[]; ids: string[]; spans: Span[]; from: number; axis: Axis; scroller: HTMLElement | null; scroll0: number;
  start: number | null; pointer: number; moved: boolean; target: number; raf: number; edge: number;
}
let cur: Active | null = null;
let last: { ids: string[]; from: number; target: number } | null = null;
const reduced = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function scrollParent(el: HTMLElement, axis: Axis): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p)[axis === 'y' ? 'overflowY' : 'overflowX'];
    if ((o === 'auto' || o === 'scroll') && (axis === 'y' ? p.scrollHeight > p.clientHeight : p.scrollWidth > p.clientWidth)) return p;
  }
  return null;
}

function apply(a: Active) {
  const scrolled = a.scroller ? (a.axis === 'y' ? a.scroller.scrollTop : a.scroller.scrollLeft) - a.scroll0 : 0;
  const { target, shifts } = planReorder(a.spans, a.from, a.pointer + scrolled);
  a.target = target;
  a.els.forEach((el, i) => {
    const d = shifts[i] ?? 0;
    el.style.transform = d === 0 ? '' : a.axis === 'y' ? `translateY(${d}px)` : `translateX(${d}px)`;
  });
  last = { ids: a.ids, from: a.from, target };
}

function onOver(e: DragEvent) {
  const a = cur;
  if (!a) return;
  const pos = a.axis === 'y' ? e.clientY : e.clientX;
  if (a.start === null) a.start = pos;
  if (!a.moved) {
    if (Math.abs(pos - a.start) < LIVE_REORDER.startPx) return;
    a.moved = true;
  }
  a.pointer = pos;
  apply(a);
  autoScroll(a, pos);
}

function autoScroll(a: Active, pos: number) {
  const sc = a.scroller;
  if (!sc) return;
  const box = sc.getBoundingClientRect();
  const [lo, hi] = a.axis === 'y' ? [box.top, box.bottom] : [box.left, box.right];
  const near = LIVE_REORDER.edgePx;
  a.edge = pos < lo + near ? -Math.min(1, (lo + near - pos) / near) : pos > hi - near ? Math.min(1, (pos - (hi - near)) / near) : 0;
  if (a.edge !== 0 && !a.raf) {
    const tick = () => {
      a.raf = 0;
      if (cur !== a || a.edge === 0) return;
      const step = Math.round(a.edge * LIVE_REORDER.scrollMaxPx);
      if (a.axis === 'y') sc.scrollTop += step; else sc.scrollLeft += step;
      apply(a);
      a.raf = requestAnimationFrame(tick);
    };
    a.raf = requestAnimationFrame(tick);
  }
}

function finish() {
  const a = cur;
  if (!a) return;
  cur = null;
  last = null; // the list's drop handler has run by now; a later event must never read this drag's result
  if (a.raf) cancelAnimationFrame(a.raf);
  window.removeEventListener('dragover', onOver, true);
  window.removeEventListener('dragend', finish, true);
  window.removeEventListener('drop', onEnd, true);
  const dragged = a.els[a.from];
  for (const el of a.els) { el.style.transition = 'none'; el.style.transform = ''; el.removeAttribute('data-live-reorder'); el.removeAttribute('data-live-dragged'); }
  // Back to the stylesheet next frame (the real order has rendered by then).
  requestAnimationFrame(() => { for (const el of a.els) el.style.transition = ''; });
  if (a.moved && dragged && !reduced() && typeof dragged.animate === 'function') {
    dragged.animate([{ opacity: LIVE_REORDER.settleOpacity, transform: `scale(${LIVE_REORDER.settleScale})` }, { opacity: 1, transform: 'none' }], { duration: LIVE_REORDER.settleMs, easing: getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim() || 'ease-out' });
  }
}
// The list's own drop handler runs in the same event; clear after it so it can still read `result()`.
function onEnd() { window.setTimeout(finish, 0); }

export const liveReorder = {
  /** Start on dragstart. Returns false when the list has fewer than two items (nothing to animate). */
  begin(o: LiveReorderOptions): boolean {
    finish();
    const els = o.items();
    const from = els.findIndex((el) => o.ids(el) === o.draggedId);
    if (els.length < 2 || from < 0) { last = null; return false; }
    const spans = els.map((el) => { const r = el.getBoundingClientRect(); return o.axis === 'y' ? { start: r.top, end: r.bottom } : { start: r.left, end: r.right }; });
    const scroller = scrollParent(els[from]!, o.axis);
    cur = { els, ids: els.map(o.ids), spans, from, axis: o.axis, scroller, scroll0: scroller ? (o.axis === 'y' ? scroller.scrollTop : scroller.scrollLeft) : 0, start: null, pointer: 0, moved: false, target: from, raf: 0, edge: 0 };
    last = { ids: cur.ids, from, target: from };
    const ms = reduced() ? '0ms' : 'var(--idx-motion-base)';
    els.forEach((el, i) => {
      el.setAttribute('data-live-reorder', '');
      if (i === from) el.setAttribute('data-live-dragged', '');
      el.style.transition = `transform ${ms} var(--ease-out)`;
    });
    window.addEventListener('dragover', onOver, true);
    window.addEventListener('dragend', finish, true);
    window.addEventListener('drop', onEnd, true);
    return true;
  },
  /** Where the drag in flight (or the one that just dropped) lands: for the list's own drop handler. Null when not dragging. */
  result(): { before: string } | { after: string } | null {
    return last ? dropTo(last.ids, last.from, last.target) : null;
  },
  /** True when the pointer moved the dragged item to a different place. */
  moved(): boolean { return !!last && last.target !== last.from; },
  end: finish,
  active(): boolean { return cur !== null; },
  reset() { last = null; },
};
