import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import { create } from 'zustand';

/* ticket 1887: side questions of each chat. This window's memory only: nothing is stored, and closing a chat's card drops it. */

export interface Aside {
  id: string;
  question: string;
  state: 'asking' | 'done';
  answer?: string;
  /** A plain line in place of an answer (refused, failed, stopped). */
  note?: string;
}
export interface AsideChat {
  items: readonly Aside[];
  /** The person opened it with no question: the card may take the cursor, once. */
  wantsFocus: boolean;
}

/** A chat has a card exactly while it has an entry here. */
export const useAside = create<{ chats: Readonly<Record<string, AsideChat>> }>(() => ({ chats: {} }));

function change(sessionId: string, to: (c: AsideChat) => AsideChat): void {
  useAside.setState((s) => {
    const c = s.chats[sessionId];
    return c ? { chats: { ...s.chats, [sessionId]: to(c) } } : s;
  });
}

/** Open the card, and with a question add it (one in flight per chat: the one before ends here, the host cancels it too). */
export function openAside(sessionId: string, question: string, id: string): void {
  useAside.setState((s) => {
    const before = s.chats[sessionId]?.items ?? [];
    const items = question === '' ? before : [
      ...before.map((i): Aside => (i.state === 'done' ? i : { ...i, state: 'done', note: SIDE_QUESTION.copy.cancelled })),
      { id, question, state: 'asking' as const },
    ].slice(-SIDE_QUESTION.maxHistory);
    return { chats: { ...s.chats, [sessionId]: { items, wantsFocus: question === '' } } };
  });
}

/** Only an item still waiting takes a result: a late reply to a replaced or closed question is dropped. */
export function settleAside(sessionId: string, id: string, patch: Partial<Aside>): void {
  change(sessionId, (c) => ({ ...c, items: c.items.map((i) => (i.id === id && i.state === 'asking' ? { ...i, ...patch, state: 'done' } : i)) }));
}

export function focusTaken(sessionId: string): void {
  change(sessionId, (c) => ({ ...c, wantsFocus: false }));
}

export function dropAside(sessionId: string): void {
  useAside.setState((s) => {
    const { [sessionId]: _gone, ...chats } = s.chats;
    return { chats };
  });
}
