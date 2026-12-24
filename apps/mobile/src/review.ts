import { create } from 'zustand';
import { nextReview, reviewRows, type HelperLink, type HeldResult } from '@idx/phone-core';
import type { Connection } from '@idx/phone-core';
import { back, go, swap, useApp } from './store';

/**
 * ticket 1904: walking the finished results on the phone ("2 of 7 · Later · Good, next"). A result keeps its mark until he says so (Good, a message sent, Mark all):
 * opening it or going back clears nothing, here or on the Mac.
 */
interface ReviewState { held: HeldResult | null; /** Results judged in this walk (one put off for later is still in the count, so the total does not grow). */ pass: number; /** The Mac's helper links (empty on an older Mac). */ links: readonly HelperLink[] }
export const useReview = create<ReviewState>(() => ({ held: null, pass: 0, links: [] }));

/** Which chats work for which lead, read with the other lists. An older Mac refuses it: every chat is then a chat of its own, as before. */
export async function loadHelperLinks(conn: Connection): Promise<void> {
  try {
    const r = await conn.call('orchestration.links', {});
    useReview.setState({ links: r.rows.flatMap((x) => (x.sessionId ? [{ sessionId: x.sessionId, mainId: x.mainId }] : [])) });
  } catch { /* today's list stands */ }
}

const doneAt = (id: string): number | null => useApp.getState().attention.find((a) => a.sessionId === id && a.kind === 'done')?.since ?? null;

/** The result is judged: its mark goes on the phone at once and on the Mac; back if the Mac refuses. */
export function reviewed(conn: Connection | null, id: string): void {
  const items = useApp.getState().attention.filter((a) => a.sessionId === id && a.kind === 'done');
  if (items.length === 0) return;
  useApp.setState((s) => ({ attention: s.attention.filter((a) => !items.includes(a)) }));
  if (!conn) return;
  void conn.call('attention.dismiss', { sessionId: id }).catch(() => useApp.setState((s) => (s.attention.some((a) => a.sessionId === id) ? {} : { attention: [...s.attention, ...items] })));
}

/** Opens a finished result: from the list, or in place of the one just judged (Back then returns to the list). */
export function openReview(id: string, opts: { inPlace?: boolean; judged?: boolean } = {}): void {
  useReview.setState((r) => ({ held: { sessionId: id, at: doneAt(id) ?? Date.now() }, pass: opts.inPlace ? r.pass + (opts.judged ? 1 : 0) : 0 }));
  (opts.inPlace ? swap : go)({ name: 'chat', id });
}

/** Good, next (`later`: it stays in the list). With nothing left he is back on the list. */
export function reviewNext(conn: Connection | null, opts: { later?: boolean } = {}): void {
  const { held, links } = useReview.getState();
  const to = nextReview(reviewRows(useApp.getState(), held, links), held);
  if (held && !opts.later) reviewed(conn, held.sessionId);
  if (to) { openReview(to.session.id, { inPlace: held !== null, judged: !opts.later }); return; }
  endReview();
  if (held) back();
}
export const endReview = (): void => useReview.setState({ held: null, pass: 0 });
