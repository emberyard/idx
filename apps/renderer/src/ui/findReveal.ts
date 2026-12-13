import { type RefObject, useEffect, useRef } from 'react';

/**
 * ticket 1713: text that is in the page but hidden by a fold (a line-clamped long message, a closed retained panel) can be a find match.
 * The fold registers how to open itself while it is closed; find asks `revealMatch` before it scrolls, so the match is shown, not just counted.
 * A fold find opened stays open (nothing folds it back).
 */
const openers = new WeakMap<Element, () => void>();

/** While `hidden` is true, `ref`'s box hides text that `open` would show. */
export function useFindReveal(ref: RefObject<HTMLElement | null>, hidden: boolean, open: () => void): void {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const el = ref.current;
    if (!el || !hidden) return;
    openers.set(el, () => latest.current());
    return () => { openers.delete(el); };
  }, [ref, hidden]);
}

/** Opens every closed fold around the match; true when at least one opened (the caller scrolls after the re-render). */
export function revealMatch(range: Range): boolean {
  let any = false;
  for (let el: Element | null = range.startContainer.parentElement; el; el = el.parentElement) {
    const open = openers.get(el);
    if (open) { open(); any = true; }
  }
  return any;
}
