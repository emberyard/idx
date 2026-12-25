import { RENDERER } from '#config';
import { ease, motion } from '@idx/tokens';
import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

/**
 * ticket 1181 (polish P6, 1b-2): the one FLIP helper. Layout that changes at once (a docked panel or the sidebar appearing, a list re-sorting)
 * is made smooth by moving every element that visually jumped BACK to where it was with a transform, then animating that transform to none.
 * Only `transform` animates (never a width), nothing runs per frame in JS, and the duration and curve are the motion tokens.
 *
 *   flip(roots, mutate)   read, run `mutate` (flushSync), read, play. For code that owns the change.
 *   useFlipOnChange(key)  for a change that comes from anywhere (the store, a shortcut): the old positions are read in the render that
 *                         sees `key` change (the DOM still shows the old layout), the animation plays in the layout effect after it.
 *
 * Elements are found from `roots` down (pre-order, capped), not named one by one: an element is moved only when it jumped by more than its
 * parent did, so a centred column inside a column that moved too gets the difference, and the two compose into one rigid slide.
 * Reduced motion, a jump under 2 px, or a detached node: nothing plays and the layout is simply the new one.
 * A second toggle mid-flight starts from where the elements are NOW (the old animation is read, then cancelled).
 */
export interface FlipOptions {
  /** Which duration token: `slow` (240, things arriving) or `base` (180, things leaving). */
  ms?: 'slow' | 'base' | 'fast';
  /** Which curve: `drawer` for edge surfaces, `standard` for in-place. */
  curve?: 'drawer' | 'standard' | 'out';
}

export interface FlipNode { el: HTMLElement; parent: HTMLElement | null; x: number }
export const FLIP_MIN_PX = 2;
const DEPTH = 12;
const CAP = RENDERER.flipMaxElements;
const running = new WeakMap<HTMLElement, Animation>();

/** ticket 2016: when the window itself last changed size. A resize snaps; a glide would trail the window's edge. */
let resizedAt = -Infinity;
if (typeof window !== 'undefined') window.addEventListener('resize', () => { resizedAt = performance.now(); });
export const windowResizing = (): boolean => performance.now() - resizedAt < RENDERER.windowResizeQuietMs;

/** Subtrees whose rows move rigidly with their container; never walked (a 2,000-message transcript must not be measured row by row). */
const LEAF = '[role="log"], [role="tree"], [role="grid"], pre, table, textarea, svg, canvas, [data-flip-leaf]';

/**
 * What a page really shows (the transcript, the message box, a page's column). It sits deeper than the walk reaches, and a centred column's words
 * move with its middle, not its left edge. A full-width thing that reads from the left marks itself `data-flip-deep="left"`; a full-width page
 * with things at both edges marks itself `data-flip-deep="parts"` (a `data-page-column` is one already), so each part moves by its own way
 * and what is held to the right edge holds still (ticket 2016).
 */
export const FLIP_DEEP = '[role="log"], [data-flip-deep], [data-page-column]';
/** A page's column is measured by its parts too: its side gutters grow with the room, so its middle is a few px off where its words go. */
const parts = (el: HTMLElement): boolean => el.dataset.flipDeep === 'parts' || el.dataset.pageColumn !== undefined;
/** The words of the transcript and of the message box read from their column's left edge: that edge, not the middle, is what must not step. */
const textColumn = (el: HTMLElement): HTMLElement | null => (el.matches('[role="log"]') ? el : el.querySelector<HTMLElement>(':scope > form[aria-label="Composer"], :scope > * > form[aria-label="Composer"]'));
const spot = (el: HTMLElement): number => {
  const column = el.matches(FLIP_DEEP) ? textColumn(el) : null;
  const r = (column ?? el).getBoundingClientRect();
  // Not drawn (hidden, or a wrapper with no box of its own): there is no place to slide from or to.
  if (r.x === 0 && r.y === 0 && r.width === 0 && r.height === 0) return Number.NaN;
  return !column && el.matches(FLIP_DEEP) && el.dataset.flipDeep !== 'left' && !parts(el) ? r.x + r.width / 2 : r.x;
};

/** The outermost of them under `root`: a column inside a column moves with it, never twice. */
export const flipDeepRoots = (root: HTMLElement | null | undefined): HTMLElement[] =>
  [...(root?.querySelectorAll<HTMLElement>(FLIP_DEEP) ?? [])].filter((el) => !el.parentElement?.closest(FLIP_DEEP));

/** How far an element still is from its place while it slides. */
function offsetOf(el: Element | null): { x: number; y: number } {
  if (!(el instanceof HTMLElement) || !running.has(el) || typeof DOMMatrixReadOnly === 'undefined') return { x: 0, y: 0 };
  const t = getComputedStyle(el).transform;
  if (!t || t === 'none') return { x: 0, y: 0 };
  const m = new DOMMatrixReadOnly(t);
  return { x: m.m41, y: m.m42 };
}
/** The way still to go up or down (positive = below its place). */
export const slideY = (el: Element | null): number => offsetOf(el).y;
/** The part of it below its place: a scroll box counts that as content, so the bottom pin takes it off. */
export const slideOffset = (el: Element | null): number => Math.max(0, slideY(el));

/** A scroll the app starts itself: it glides, or jumps straight there with Reduce Motion (the CSS override does not reach a scroll asked for in code). */
export const scrollGlide = (): ScrollBehavior => (prefersReducedMotion() ? 'auto' : 'smooth');
export const prefersReducedMotion = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Where each element under `roots` is now (viewport x, including any transform still running). Pre-order, so a parent comes before its children. */
export function snapshot(roots: readonly (HTMLElement | null | undefined)[]): FlipNode[] {
  const out: FlipNode[] = [];
  const walk = (el: HTMLElement, parent: HTMLElement | null, depth: number): void => {
    if (out.length >= CAP) return;
    out.push({ el, parent, x: spot(el) });
    if (depth >= DEPTH || el.matches(LEAF) || (el.matches(FLIP_DEEP) && !parts(el))) return;
    for (const c of Array.from(el.children)) if (c instanceof HTMLElement && !c.hasAttribute('data-flip-skip')) walk(c, el, depth + 1);
  };
  for (const r of roots) if (r) walk(r, null, 0);
  const seen = new Set(out.map((n) => n.el));
  for (const r of roots) {
    for (const el of r ? r.querySelectorAll<HTMLElement>(FLIP_DEEP) : []) {
      if (seen.has(el)) continue;
      let parent = el.parentElement;
      while (parent && !seen.has(parent)) parent = parent.parentElement;
      seen.add(el);
      out.push({ el, parent, x: spot(el) });
    }
    // What hangs from the right of a column (the person's own messages, the message box's trailing controls): each one on screen moves by its own left edge.
    const own = [...(r?.querySelectorAll<HTMLElement>('[data-flip-own]') ?? [])].filter((el) => { const b = el.getBoundingClientRect(); return b.bottom > 0 && b.top < window.innerHeight; });
    for (const el of own.slice(-RENDERER.flipMaxOwnRows)) {
      const column = el.closest<HTMLElement>(FLIP_DEEP);
      if (column && seen.has(column)) out.push({ el, parent: column, x: spot(el) });
    }
  }
  return out;
}

/** Pure: which elements move, and by how much each (relative to its parent's slide). `before`/`after` are viewport x per element. */
export function planFlip(nodes: readonly { id: number; parent: number | null; before: number; after: number }[]): { id: number; dx: number }[] {
  const total = new Map<number, number>();
  const moves: { id: number; dx: number }[] = [];
  for (const n of nodes) {
    const parentTotal = n.parent === null ? 0 : (total.get(n.parent) ?? 0);
    const d = Number.isNaN(n.before - n.after) ? parentTotal : n.before - n.after;
    total.set(n.id, d);
    const own = d - parentTotal;
    if (Math.abs(own) >= FLIP_MIN_PX) moves.push({ id: n.id, dx: own });
  }
  return moves;
}

const ms = (m: NonNullable<FlipOptions['ms']>): number => Number.parseFloat(motion[m]);

/** Cancel what an earlier toggle left running, so the layout can be read clean. Returns nothing: the visual position was already captured. */
function settle(nodes: readonly FlipNode[]): void {
  for (const n of nodes) { const a = running.get(n.el); if (a) { a.cancel(); running.delete(n.el); delete n.el.dataset.sliding; n.el.style.willChange = ''; } }
}

/** Play the slide for a snapshot taken before a layout change. Returns how many elements moved. */
export function play(before: readonly FlipNode[], opts: FlipOptions = {}): number {
  if (before.length === 0) return 0;
  // Up or down still to go (a thread glide): a sideways slide carries it on instead of dropping it.
  const rising = before.map((node) => slideY(node.el));
  settle(before);
  if (prefersReducedMotion()) return 0;
  const index = new Map(before.map((n, i) => [n.el, i]));
  const live = before.filter((n) => n.el.isConnected);
  const moves = planFlip(live.map((n) => ({
    id: index.get(n.el)!, parent: n.parent ? (index.get(n.parent) ?? null) : null, before: n.x, after: spot(n.el),
  })));
  const sideways = new Map(moves.map((m) => [m.id, m.dx]));
  let n = 0;
  before.forEach((node, id) => {
    const x = sideways.get(id) ?? 0;
    const y = rising[id]!;
    if ((x !== 0 || Math.abs(y) >= FLIP_MIN_PX) && slide(node.el, { x, y }, opts)) n++;
  });
  return n;
}

/**
 * Play one element from an offset back to where it is: the single place a FLIP animation is created (token duration and curve, will-change only while it runs).
 * An axis left out keeps whatever that element still has to go on it, so a thread glide and a sideways slide do not cut each other.
 */
export function slide(el: HTMLElement, from: { x?: number; y?: number }, opts: FlipOptions = {}): boolean {
  if (typeof el.animate !== 'function' || prefersReducedMotion()) return false;
  const duration = ms(opts.ms ?? 'slow');
  if (duration <= 0) return false;
  const left = offsetOf(el);
  running.get(el)?.cancel();
  el.style.willChange = 'transform';
  el.dataset.sliding = '';
  const a = el.animate([{ transform: `translate(${from.x ?? left.x}px, ${from.y ?? left.y}px)` }, { transform: 'none' }], { duration, easing: ease[opts.curve ?? 'drawer'] });
  running.set(el, a);
  const done = (): void => { if (running.get(el) !== a && running.has(el)) return; el.style.willChange = ''; delete el.dataset.sliding; running.delete(el); };
  a.addEventListener('finish', done); a.addEventListener('cancel', done);
  return true;
}

/** Read, change the layout synchronously, play. */
export function flip(roots: readonly (HTMLElement | null | undefined)[], mutate: () => void, opts: FlipOptions = {}): void {
  const before = snapshot(roots);
  flushSync(mutate);
  play(before, opts);
}

/**
 * Slide neighbours when a layout-changing flag flips. Call in the component that renders the change. `key` is any value whose
 * change reshapes the layout (a boolean or a small string); `roots()` returns the elements to measure from.
 * No slide on the first render, and none when `skip` says so (a window resize or a route swap re-mounts things that were already there).
 */
export function useFlipOnChange(key: unknown, roots: () => (HTMLElement | null | undefined)[], opts: FlipOptions = {}, skip = false): void {
  const last = useRef(key);
  const pending = useRef<FlipNode[] | null>(null);
  if (!Object.is(last.current, key) && pending.current === null && !skip && typeof document !== 'undefined') pending.current = snapshot(roots());
  const optsRef = useRef(opts); optsRef.current = opts;
  useLayoutEffect(() => {
    const changed = !Object.is(last.current, key);
    last.current = key;
    const before = pending.current;
    pending.current = null;
    if (changed && before) play(before, optsRef.current);
  }, [key]);
}
