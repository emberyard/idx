import { create } from 'zustand';

/** ticket 598: the two small stores behind the Open now list and the close-many confirm (no UI imports, so the store's actions can use them). */
export type CloseAsk =
  | { kind: 'terminals'; projectId: string; ids: string[]; running: number }
  | { kind: 'chats'; projectId: string; ids: string[] };

export const useCloseMany = create<{ ask: CloseAsk | null; set(a: CloseAsk | null): void }>((set) => ({ ask: null, set: (ask) => set({ ask }) }));

export const useOpenNow = create<{ projectId: string | null; open(id: string): void; close(): void }>((set) => ({
  projectId: null, open: (projectId) => set({ projectId }), close: () => set({ projectId: null }),
}));

/** Ask to put away these chats (the confirm shows the count); false when there are none. */
export function askPutAwayFinished(ids: readonly string[], projectId: string): boolean {
  if (ids.length === 0) return false;
  useCloseMany.getState().set({ kind: 'chats', projectId, ids: [...ids] });
  return true;
}
