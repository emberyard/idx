import { HISTORY } from '#config';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Message } from '../host/rpc';

/** Nearest scrolling ancestor (the chat column owns the scroller; the transcript only renders rows). */
export function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const y = getComputedStyle(n).overflowY;
    if (y === 'auto' || y === 'scroll') return n;
  }
  return null;
}

interface Anchor { el: Element | null; top: number; height: number }

/** First row whose bottom edge is below the scroller's top edge: what the reader is looking at. */
function snapshot(log: HTMLElement, scroller: HTMLElement): Anchor {
  const top = scroller.getBoundingClientRect().top;
  const rows = [...log.children].filter((c) => !c.classList.contains('sr-only'));
  const row = rows.find((c) => c.getBoundingClientRect().bottom > top) ?? null;
  return { el: row, top: row ? row.getBoundingClientRect().top : 0, height: scroller.scrollHeight };
}

/**
 * Bottom-first history paging for a transcript:
 * - when the first page is ready the scroller starts at the bottom;
 * - near the top (`HISTORY.loadOlderPx`) the previous page is requested (`loadOlder` is a no-op while one is
 *   in flight or when nothing older exists, so this never loops);
 * - a prepended page keeps the row the reader was looking at in place (no jump).
 */
export function useHistoryPaging(opts: {
  logRef: RefObject<HTMLElement | null>;
  sessionId: string | null;
  ready: boolean;
  messages: readonly Message[];
  canLoadOlder: boolean;
  loadOlder: () => void;
}): void {
  const { logRef, sessionId, ready, messages, canLoadOlder, loadOlder } = opts;
  const firstId = messages[0]?.id;
  const prevFirst = useRef<string | undefined>(undefined);
  const anchor = useRef<Anchor | null>(null);
  const latest = useRef({ canLoadOlder, loadOlder });
  latest.current = { canLoadOlder, loadOlder };

  // Render phase, before the DOM changes: a new oldest message means a page is about to be prepended.
  if (firstId !== prevFirst.current && prevFirst.current !== undefined && messages.some((m) => m.id === prevFirst.current)) {
    const log = logRef.current; const scroller = scrollParent(log);
    anchor.current = log && scroller ? snapshot(log, scroller) : null;
  }

  useLayoutEffect(() => {
    const scroller = scrollParent(logRef.current);
    const a = anchor.current;
    anchor.current = null;
    prevFirst.current = firstId;
    if (!scroller || !a) return;
    if (a.el?.isConnected) scroller.scrollTop += a.el.getBoundingClientRect().top - a.top;
    else scroller.scrollTop += scroller.scrollHeight - a.height;
  }, [firstId, logRef]);

  // First page: start at the bottom.
  useLayoutEffect(() => {
    if (!ready) return;
    const scroller = scrollParent(logRef.current);
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [ready, sessionId, logRef]);

  // Near the top (or content too short to scroll): ask for the previous page.
  useEffect(() => {
    if (!ready) return;
    const scroller = scrollParent(logRef.current);
    if (!scroller) return;
    const check = () => { if (latest.current.canLoadOlder && scroller.scrollTop <= HISTORY.loadOlderPx) latest.current.loadOlder(); };
    scroller.addEventListener('scroll', check, { passive: true });
    check();
    return () => scroller.removeEventListener('scroll', check);
  }, [ready, sessionId, firstId, canLoadOlder, logRef]);
}

/** True once `on` has stayed true for `ms` (a skeleton that only appears for slow loads). */
export function useDelayedFlag(on: boolean, ms: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!on) { setShown(false); return; }
    const id = window.setTimeout(() => setShown(true), ms);
    return () => window.clearTimeout(id);
  }, [on, ms]);
  return on && shown;
}

/**
 * True when `next` only gained older messages at the top (a history page), i.e. nothing new arrived at the
 * bottom. Follow-the-bottom logic (the "Latest" pill) must ignore these changes.
 */
export function isPrependOnly(prev: readonly Message[], next: readonly Message[]): boolean {
  if (prev.length === 0 || next.length <= prev.length) return false;
  return prev.at(-1) === next.at(-1) && prev[0]?.id !== next[0]?.id && next[next.length - prev.length]?.id === prev[0]?.id;
}

/** `isPrependOnly` against the messages of the previous commit: true during the render that prepended a history page. */
export function usePrependOnly(messages: readonly Message[]): boolean {
  const prev = useRef(messages);
  const prepended = isPrependOnly(prev.current, messages);
  useEffect(() => { prev.current = messages; }, [messages]);
  return prepended;
}

/** Length and the two end ids. A streamed token keeps the same last id, so the column shell does not wake up. */
export function threadEdge(messages: readonly { id: string }[] | undefined): string {
  if (!messages || messages.length === 0) return '';
  return `${messages.length}\0${messages[0]!.id}\0${messages[messages.length - 1]!.id}`;
}

/** True when the edge grew by older rows at the top (same last id, new first id, longer). */
export function edgePrepended(prev: string, next: string): boolean {
  if (!prev || !next) return false;
  const [pl, pf, plast] = prev.split('\0');
  const [nl, nf, nlast] = next.split('\0');
  return plast === nlast && pf !== nf && Number(nl) > Number(pl);
}

export function useEdgePrepend(edge: string): boolean {
  const prev = useRef(edge);
  const prepended = edgePrepended(prev.current, edge);
  useEffect(() => { prev.current = edge; }, [edge]);
  return prepended;
}
