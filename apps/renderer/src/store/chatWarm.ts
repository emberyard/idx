import { type RefObject, useEffect } from 'react';
import { CHAT_WARM } from '#config';
import type { HostClient } from '../host/rpc';
import { useClient, useIdxStore } from './context';
import { loadMessages } from './hydrate';
import type { IdxState, IdxStore } from './store';

/** ticket 1905: asks for a chat's newest page before it is opened (a chat already read, being read, gone or a plain shell is left alone). The same read opening it makes. */
export function warmChat(client: HostClient, store: IdxStore, sessionId: string): void {
  const s = store.getState();
  const x = s.sessions[sessionId];
  if (!x || x.kind === 'shell' || s.messagesLoad[sessionId]) return;
  void loadMessages(client, store, sessionId);
}

/** ticket 2014: the chats used last: the ones most likely to be opened first after a start. */
export function recentChats(sessions: IdxState['sessions'], n: number): string[] {
  return Object.values(sessions).filter((x) => x.kind !== 'shell' && !x.archivedAt)
    .sort((a, b) => (b.lastActivityAt ?? b.createdAt) - (a.lastActivityAt ?? a.createdAt)).slice(0, n).map((x) => x.id);
}

const ROW = '[data-chat-row], [data-work-row]';
const idOf = (el: Element | null): string | null => { const r = el?.closest<HTMLElement>(ROW); return r?.dataset['chatRow'] ?? r?.dataset['workRow'] ?? null; };

/** The chat row under a pointer that slows down is read ahead, so the click finds it ready. One listener for the whole sidebar; crossing the list quickly reads nothing. */
export function useChatWarm(root: RefObject<HTMLElement | null>): void {
  const client = useClient();
  const store = useIdxStore();
  useEffect(() => {
    if (import.meta.env.MODE === 'test') return undefined;
    const ric = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 0));
    let stopped = false;
    // one chat per idle turn, so a click in between is never kept waiting by more than one
    const next = (ids: string[]): void => { ric(() => { const [id, ...rest] = ids; if (stopped || !id) return; warmChat(client, store, id); next(rest); }); };
    // a little later: the chat lists of the open projects arrive one by one after the window is up
    const timer = window.setTimeout(() => next(recentChats(store.getState().sessions, CHAT_WARM.atStart)), CHAT_WARM.startAfterMs);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [client, store]);
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    let timer = 0;
    let at: string | null = null;
    const over = (e: PointerEvent): void => {
      if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
      const id = idOf(e.target as Element);
      if (id === at) return;
      at = id;
      window.clearTimeout(timer);
      if (id) timer = window.setTimeout(() => warmChat(client, store, id), CHAT_WARM.restMs);
    };
    const out = (): void => { at = null; window.clearTimeout(timer); };
    const down = (e: PointerEvent): void => { const id = idOf(e.target as Element); if (id && e.button === 0) { window.clearTimeout(timer); warmChat(client, store, id); } };
    el.addEventListener('pointerover', over, { passive: true });
    el.addEventListener('pointerleave', out, { passive: true });
    el.addEventListener('pointerdown', down, { passive: true });
    return () => { out(); el.removeEventListener('pointerover', over); el.removeEventListener('pointerleave', out); el.removeEventListener('pointerdown', down); };
  }, [root, client, store]);
}
