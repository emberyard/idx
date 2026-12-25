/** Every case-insensitive occurrence of `query` in the text under `root`, in document order (controls marked `data-find-ignore` are skipped). */
export function findRanges(root: Node, query: string): Range[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const doc = root.ownerDocument ?? document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('[data-find-ignore]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const out: Range[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = (n.nodeValue ?? '').toLowerCase();
    for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
      const r = doc.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + q.length);
      out.push(r);
    }
  }
  return out;
}

/** CSS Custom Highlight API names (styled in styles.css with tokens); absent API (tests) = no paint, counts still work. */
export const FIND_HIGHLIGHT = { all: 'idx-find', current: 'idx-find-current' } as const;

interface HighlightRegistry { set(name: string, h: unknown): void; delete(name: string): void }
type HighlightCtor = new (...ranges: Range[]) => unknown;

export function paintMatches(all: readonly Range[], current: Range | undefined): void {
  const reg = (globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights;
  const H = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  if (!reg || !H) return;
  if (all.length === 0) { reg.delete(FIND_HIGHLIGHT.all); reg.delete(FIND_HIGHLIGHT.current); return; }
  reg.set(FIND_HIGHLIGHT.all, new H(...all));
  if (current) reg.set(FIND_HIGHLIGHT.current, new H(current));
  else reg.delete(FIND_HIGHLIGHT.current);
}

/** ticket 2004: the transcript says it has brought a message's rows to the reader; find marks the `nth` match inside them. */
export const FIND_AT_EVENT = 'idx-find-at';
export interface FindAt { rows: Node[]; nth: number }
/** One stored message with matches (`session.find`), oldest first. */
export interface FindHit { messageId: string; ts: number; n: number }
