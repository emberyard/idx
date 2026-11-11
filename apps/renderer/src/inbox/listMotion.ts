import { type RefObject, useLayoutEffect, useRef } from 'react';

/**
 * ticket 1179 (polish I13 / R8): how rows of the Inbox move. Nothing here animates anything but opacity and transform.
 *
 * - `useArrivals`: ids that joined a list AFTER it first showed. Those rows rise in once (`rail-in`: opacity + a few px, base 180, out curve); the rows
 *   a page opens with just are there.
 * - `useListFlip`: when rows change place (a row left, a row joined, the order changed) every row that moved slides from where it was to where it is
 *   (FLIP: measure, invert with a transform, play to none) at the base duration and the standard curve, so the rows below a row that left close up
 *   instead of jumping. Positions are read once per commit, relative to the list's own top (so scrolling is not a move). Nothing under reduced motion.
 */
export function useArrivals(keys: readonly string[]): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null);
  const entered = useRef(new Set<string>());
  const ready = useRef(false);
  if (seen.current === null) seen.current = new Set(keys);
  for (const k of keys) {
    if (seen.current.has(k)) continue;
    seen.current.add(k);
    if (ready.current) entered.current.add(k);
  }
  for (const k of [...entered.current]) if (!keys.includes(k)) { entered.current.delete(k); seen.current.delete(k); }
  useLayoutEffect(() => { ready.current = true; }, []);
  return entered.current;
}

const reduced = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Where each row (a direct child with `data-session`) is, relative to the list's own top (so scrolling is not a move). */
function measureTops(list: HTMLElement): Map<string, number> {
  const base = list.getBoundingClientRect().top;
  return new Map([...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.session !== undefined).map((r) => [r.dataset.session!, r.getBoundingClientRect().top - base]));
}

/** Rows are the direct children of `ref` that carry `data-session`; `shapeKey` changes whenever the set or the order of rows or their heights can have changed. */
export function useListFlip(ref: RefObject<HTMLElement | null>, shapeKey: string): void {
  const tops = useRef(new Map<string, number>());
  const lastKey = useRef(shapeKey);
  // A row that grows or shrinks by itself (a card opening its confirm, an answer line) moves the rows below it without a commit of this list. Their places are
  // read again whenever the list's own size changes, so the slide that follows a later change starts from where the rows really were, not from where they were
  // when the list last changed shape (it used to replay a move that had already happened).
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { tops.current = measureTops(list); });
    ro.observe(list);
    return () => ro.disconnect();
  }, [ref, shapeKey]); // the list may mount after the first commit (nothing waiting yet), so it is looked for again whenever its rows change
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const rows = [...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.session !== undefined);
    const now = measureTops(list);
    const before = tops.current;
    const moved = lastKey.current !== shapeKey;
    lastKey.current = shapeKey;
    tops.current = now;
    if (!moved || before.size === 0 || reduced()) return;
    const css = getComputedStyle(document.documentElement);
    const duration = Number.parseFloat(css.getPropertyValue('--idx-motion-base')) || 0;
    const easing = css.getPropertyValue('--ease-standard').trim() || 'linear';
    if (duration <= 0) return;
    for (const r of rows) {
      const was = before.get(r.dataset.session!);
      const dy = was === undefined ? 0 : was - now.get(r.dataset.session!)!;
      if (Math.abs(dy) < 1 || typeof r.animate !== 'function') continue;
      r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration, easing });
    }
  }, [ref, shapeKey]);
}
