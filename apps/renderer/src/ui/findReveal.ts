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

/**
 * ticket 1718: text that is NOT in the page while a fold is closed (the rest of a long code block, a step's output, a work group's steps).
 * The fold registers a getter for that text and how to open itself; find counts the matches in the text from the stored data (no render
 * of any fold), shows them in document order next to the matches in the page, and opens only the fold of the match the reader steps to.
 * When it opens, its own text comes into the page (and an inner fold that is still closed registers in its turn), so the next pass finds the
 * match as a real range. A fold find opened stays open (calmer than closing it again behind the reader).
 */
interface Closed { text: () => string; open: () => void }
const closed = new Map<Element, Closed>();
const listeners = new Set<() => void>();
let closedVersion = 0;
const bump = (): void => { closedVersion += 1; for (const fn of listeners) fn(); };
/** Changes whenever a fold registers or leaves (find re-counts then). */
export const closedFoldsStore = {
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
  version: (): number => closedVersion,
};

/** While `hidden` is true, `ref`'s box stands for text that is not in the page: `text()` is read only when find runs, `open` shows it. */
export function useFindHidden(ref: RefObject<HTMLElement | null>, hidden: boolean, text: () => string, open: () => void): void {
  const latest = useRef({ text, open });
  latest.current = { text, open };
  useEffect(() => {
    const el = ref.current;
    if (!el || !hidden) return;
    closed.set(el, { text: () => latest.current.text(), open: () => latest.current.open() });
    bump();
    return () => { closed.delete(el); bump(); };
  }, [ref, hidden]);
}

/** One match in text that is not in the page. `at` is a collapsed range at the end of its fold's box (where it sorts among the page's matches). */
export interface HiddenMatch { el: Element; at: Range; open: () => void }

/** Every match of `query` (lower case) in the registered closed folds under `root`, in document order. */
export function hiddenMatches(root: Node, query: string): HiddenMatch[] {
  const q = query.trim().toLowerCase();
  if (!q || closed.size === 0) return [];
  const els = [...closed.keys()].filter((el) => el.isConnected && root.contains(el) && !el.closest('[data-find-ignore]'));
  els.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const doc = root.ownerDocument ?? document;
  const out: HiddenMatch[] = [];
  for (const el of els) {
    const entry = closed.get(el)!;
    const text = entry.text().toLowerCase();
    let at: Range | null = null;
    for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
      if (!at) { at = doc.createRange(); at.selectNodeContents(el); at.collapse(false); }
      out.push({ el, at, open: entry.open });
    }
  }
  return out;
}
