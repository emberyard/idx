import { LIVE_REORDER } from '#config';

/**
 * ticket 415 live reorder: ONE engine behind every drag-to-reorder list (project tab strip, sidebar projects and chats, queued messages,
 * browser tabs), in two looks (ticket 421):
 *  - `glide` (default): the other items slide out of the way (a `transform`, a motion token and the `standard`/`out` curve) and the
 *    dragged item's own slot shows where it will land. The project tab strip uses the `fast` token (120 ms).
 *  - `line` (every sidebar list): calm. Nothing but the dragged row changes: it is lifted (opacity + shadow) and ONE thin insertion line
 *    shows where it will land. No neighbour ever moves.
 * The browser's drag image (the OS ghost) follows the pointer in both. Geometry is measured ONCE at pick-up and never again while
 * transforms are applied; nothing re-renders per pointer move (inline styles only). On drop the transforms / lift are kept until the new
 * order has rendered (at most `commitWaitMs`), then cleared in the same frame, so a list never snaps back and forward; a cancelled drag
 * (Esc, a drop outside) glides back instead of snapping. Under prefers-reduced-motion nothing animates.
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

export type Look = 'glide' | 'line';

export interface LiveReorderOptions {
  /** The items in DOM order (the dragged one included). The element that moves is the item itself. */
  items: () => HTMLElement[];
  ids: (el: HTMLElement) => string;
  draggedId: string;
  axis: Axis;
  /** `glide` (default) or the calm sidebar `line`. */
  look?: Look;
  /** Which glide duration token: `base` (default) or `fast` (the project tab strip). */
  glide?: keyof typeof LIVE_REORDER.glideToken;
}

interface Active {
  els: HTMLElement[]; ids: string[]; spans: Span[]; from: number; axis: Axis; scroller: HTMLElement | null; scroll0: number;
  start: number | null; pointer: number; moved: boolean; target: number; raf: number; edge: number;
  look: Look; glide: keyof typeof LIVE_REORDER.glideToken; itemsFn: () => HTMLElement[]; idsFn: (el: HTMLElement) => string;
  cross: { lo: number; hi: number }; inside: boolean; dropped: boolean; shifts: number[]; line: HTMLElement | null;
}
interface Pending { a: Active; raf: number; timer: number }
let cur: Active | null = null;
let pending: Pending | null = null;
let last: { ids: string[]; from: number; target: number } | null = null;
const reduced = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const translate = (axis: Axis, d: number) => (d === 0 ? '' : axis === 'y' ? `translateY(${d}px)` : `translateX(${d}px)`);

function scrollParent(el: HTMLElement, axis: Axis): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p)[axis === 'y' ? 'overflowY' : 'overflowX'];
    if ((o === 'auto' || o === 'scroll') && (axis === 'y' ? p.scrollHeight > p.clientHeight : p.scrollWidth > p.clientWidth)) return p;
  }
  return null;
}

/** The glide duration in ms, read from its token (a fallback when the token is not readable). */
function glideMs(a: Active): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(LIVE_REORDER.glideToken[a.glide]));
  return Number.isFinite(v) ? v : LIVE_REORDER.commitWaitMs;
}

/** First movement past the threshold: the only moment anything is written to the page (a click that wobbles never changes it). */
function engage(a: Active) {
  const dragged = a.els[a.from]!;
  if (a.look === 'line') {
    dragged.setAttribute('data-live-reorder', 'line');
    dragged.setAttribute('data-live-dragged', '');
    dragged.style.opacity = String(LIVE_REORDER.liftOpacity);
    const line = document.createElement('div');
    line.setAttribute('data-live-line', a.axis);
    line.style.display = 'none';
    // The line spans the list's cross axis (the rows' width), measured once with the rows.
    if (a.axis === 'y') { line.style.left = `${a.cross.lo}px`; line.style.width = `${a.cross.hi - a.cross.lo}px` }
    else { line.style.top = `${a.cross.lo}px`; line.style.height = `${a.cross.hi - a.cross.lo}px`; }
    document.body.append(line);
    a.line = line;
    return;
  }
  const ms = reduced() ? '0ms' : `var(${LIVE_REORDER.glideToken[a.glide]})`;
  const ease = a.glide === 'fast' ? 'var(--ease-standard)' : 'var(--ease-out)';
  a.els.forEach((el, i) => {
    el.setAttribute('data-live-reorder', 'glide');
    if (i === a.from) el.setAttribute('data-live-dragged', '');
    el.style.transition = `transform ${ms} ${ease}`;
  });
}

function placeLine(a: Active, scrolled: number) {
  const line = a.line;
  if (!line) return;
  if (a.target === a.from) { line.style.display = 'none'; return; }
  const others = a.spans.filter((_, i) => i !== a.from);
  const t = a.target;
  const at = t <= 0 ? others[0]!.start : t >= others.length ? others[others.length - 1]!.end : (others[t - 1]!.end + others[t]!.start) / 2;
  line.style.display = '';
  line.style.transform = translate(a.axis, at - scrolled) || 'none';
}

function apply(a: Active) {
  const scrolled = a.scroller ? (a.axis === 'y' ? a.scroller.scrollTop : a.scroller.scrollLeft) - a.scroll0 : 0;
  const me = a.spans[a.from]!;
  // A pointer that strayed off the list (across its axis) no longer lands in it: everything returns to rest.
  // The sidebar line also needs the pointer on the list itself: only its rows accept a drop, so past the first / last row nothing lands.
  const along = a.pointer + scrolled;
  const onList = a.look !== 'line' || (along >= a.spans[0]!.start && along <= a.spans[a.spans.length - 1]!.end);
  const pos = a.inside && onList ? along : (me.start + me.end) / 2;
  const { target, shifts } = planReorder(a.spans, a.from, pos);
  a.target = target;
  if (a.look === 'glide') {
    a.els.forEach((el, i) => {
      const d = shifts[i] ?? 0;
      if (d !== (a.shifts[i] ?? 0)) el.style.transform = translate(a.axis, d);
    });
    a.shifts = shifts;
  } else placeLine(a, scrolled);
  last = { ids: a.ids, from: a.from, target };
}

function onOver(e: DragEvent) {
  const a = cur;
  if (!a) return;
  const pos = a.axis === 'y' ? e.clientY : e.clientX;
  const cross = a.axis === 'y' ? e.clientX : e.clientY;
  if (a.start === null) a.start = pos;
  if (!a.moved) {
    if (Math.abs(pos - a.start) < LIVE_REORDER.startPx) return;
    a.moved = true;
    engage(a);
  }
  a.pointer = pos;
  a.inside = cross >= a.cross.lo - LIVE_REORDER.crossSlackPx && cross <= a.cross.hi + LIVE_REORDER.crossSlackPx;
  apply(a);
  autoScroll(a, pos);
}

function autoScroll(a: Active, pos: number) {
  const sc = a.scroller;
  if (!sc) return;
  const box = sc.getBoundingClientRect();
  const [lo, hi] = a.axis === 'y' ? [box.top, box.bottom] : [box.left, box.right];
  const near = LIVE_REORDER.edgePx;
  a.edge = !a.inside ? 0 : pos < lo + near ? -Math.min(1, (lo + near - pos) / near) : pos > hi - near ? Math.min(1, (pos - (hi - near)) / near) : 0;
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

/** Everything the drag put on the page, gone. `pulse`: the dropped item's short settle (glide only, never under reduced motion). */
function cleanup(a: Active, pulse: boolean) {
  const dragged = a.els[a.from];
  for (const el of a.els) {
    el.style.transition = 'none'; el.style.transform = '';
    el.removeAttribute('data-live-reorder'); el.removeAttribute('data-live-dragged');
  }
  if (dragged) dragged.style.opacity = '';
  a.line?.remove();
  a.line = null;
  // Back to the stylesheet next frame (the real order has rendered by then).
  requestAnimationFrame(() => { for (const el of a.els) el.style.transition = ''; });
  if (pulse && a.look === 'glide' && dragged && !reduced() && typeof dragged.animate === 'function') {
    dragged.animate([{ opacity: LIVE_REORDER.settleOpacity, transform: `scale(${LIVE_REORDER.settleScale})` }, { opacity: 1, transform: 'none' }], { duration: LIVE_REORDER.settleMs, easing: getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim() || 'ease-out' });
  }
}

/** Ends whatever is still held from the last drag (a new drag, or the hold's own limit). */
function flush(pulse = false) {
  const p = pending;
  if (!p) return;
  pending = null;
  if (p.raf) cancelAnimationFrame(p.raf);
  if (p.timer) window.clearTimeout(p.timer);
  cleanup(p.a, pulse);
}

/** A drop that changed the order: keep the transforms / lift until the list has rendered the new order, then clear in that same frame. */
function holdUntilRendered(a: Active) {
  const p: Pending = { a, raf: 0, timer: 0 };
  pending = p;
  const t0 = performance.now();
  const rendered = () => { const now = a.itemsFn().map(a.idsFn); return now.length !== a.ids.length || now.some((x, i) => x !== a.ids[i]); };
  const tick = () => {
    p.raf = 0;
    if (pending !== p) return;
    if (rendered() || performance.now() - t0 >= LIVE_REORDER.commitWaitMs) flush(true);
    else p.raf = requestAnimationFrame(tick);
  };
  tick();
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
  if (!a.moved) { cleanup(a, false); return; }
  if (a.dropped && a.target !== a.from) { holdUntilRendered(a); return; }
  // Cancelled (Esc, a drop outside the list) or dropped where it started: the items glide back to rest, then the marks go.
  if (a.look === 'glide' && !reduced() && a.shifts.some((d) => d !== 0)) {
    a.els.forEach((el) => { el.style.transform = ''; });
    const p: Pending = { a, raf: 0, timer: window.setTimeout(() => flush(false), glideMs(a) + LIVE_REORDER.returnSlackMs) };
    pending = p;
    return;
  }
  cleanup(a, false);
}
// The list's own drop handler runs in the same event; clear after it so it can still read `result()`.
function onEnd() { if (cur) cur.dropped = true; window.setTimeout(finish, 0); }

export const liveReorder = {
  /** Start on dragstart. Returns false when the list has fewer than two items (nothing to animate). */
  begin(o: LiveReorderOptions): boolean {
    finish();
    flush();
    const els = o.items();
    const from = els.findIndex((el) => o.ids(el) === o.draggedId);
    if (els.length < 2 || from < 0) { last = null; return false; }
    const rects = els.map((el) => el.getBoundingClientRect());
    const spans = rects.map((r) => (o.axis === 'y' ? { start: r.top, end: r.bottom } : { start: r.left, end: r.right }));
    const cross = o.axis === 'y'
      ? { lo: Math.min(...rects.map((r) => r.left)), hi: Math.max(...rects.map((r) => r.right)) }
      : { lo: Math.min(...rects.map((r) => r.top)), hi: Math.max(...rects.map((r) => r.bottom)) };
    const scroller = scrollParent(els[from]!, o.axis);
    cur = {
      els, ids: els.map(o.ids), spans, from, axis: o.axis, scroller, scroll0: scroller ? (o.axis === 'y' ? scroller.scrollTop : scroller.scrollLeft) : 0,
      start: null, pointer: 0, moved: false, target: from, raf: 0, edge: 0,
      look: o.look ?? 'glide', glide: o.glide ?? 'base', itemsFn: o.items, idsFn: o.ids,
      cross, inside: true, dropped: false, shifts: els.map(() => 0), line: null,
    };
    last = { ids: cur.ids, from, target: from };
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
  /** Ends the drag and clears everything at once (also what is still held after a drop). */
  end() { finish(); flush(); },
  active(): boolean { return cur !== null; },
  reset() { last = null; },
};
