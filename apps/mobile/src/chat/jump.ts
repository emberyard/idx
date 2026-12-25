import { create } from 'zustand';

/** Ticket 2013: a message picked in Find in chat. The open thread stands at it (the same way it does for a search hit). */
export const useJump = create<{ to: { chatId: string; id: string; ts: number; n: number } | null }>(() => ({ to: null }));
export const jumpTo = (chatId: string, id: string, ts: number): void => useJump.setState((s) => ({ to: { chatId, id, ts, n: (s.to?.n ?? 0) + 1 } }));
