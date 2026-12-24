import type { CalmItem } from './calmTurns';

/**
 * ticket 1901: while a reply streams, each frame hands the thread the same rows with one of them, the running reply, holding more words.
 * How the rows are grouped never depends on those words, so the last grouping is kept and only that row is replaced.
 * `rows` was made from `before`; returns it with the words of `now` in it, or null when anything else changed (then group again).
 */
export function rowsWithWords<T extends CalmItem>(before: readonly CalmItem[], rows: readonly T[], now: readonly CalmItem[]): T[] | null {
  if (before.length !== now.length) return null;
  let at = -1;
  for (let i = now.length - 1; i >= 0; i--) {
    if (before[i] === now[i]) continue;
    if (at >= 0) return null;
    at = i;
  }
  const a = before[at];
  const b = now[at];
  if (a?.kind !== 'text' || b?.kind !== 'text' || !a.streaming || !b.streaming) return null;
  if (a.id !== b.id || a.lead !== b.lead || a.sent !== b.sent || a.answer !== b.answer || a.interim !== b.interim) return null;
  const i = rows.findLastIndex((r) => r.kind === 'text' && r.id === a.id && r.streaming);
  if (i < 0) return null;
  const out = rows.slice();
  out[i] = { ...rows[i]!, text: b.text };
  return out;
}

/** The same list object while its entries are the same objects. */
export const sameEntries = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
