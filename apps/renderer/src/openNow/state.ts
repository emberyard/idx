import { create } from 'zustand';

/** ticket 598: the small store behind the close-many confirm (no UI imports, so the store's actions can use it). */
export type CloseAsk =
  | { kind: 'terminals'; projectId: string; ids: string[]; running: number }
  | { kind: 'chats'; projectId: string; ids: string[] }
  | { kind: 'all'; projectId: string; ids: string[]; running: number; tabs: Array<{ id: string; url: string }>; servers: Array<{ pid: number; port: number }> };

export const useCloseMany = create<{ ask: CloseAsk | null; set(a: CloseAsk | null): void }>((set) => ({ ask: null, set: (ask) => set({ ask }) }));

/** Ask to put away these chats (the confirm shows the count); false when there are none. */
export function askPutAwayFinished(ids: readonly string[], projectId: string): boolean {
  if (ids.length === 0) return false;
  useCloseMany.getState().set({ kind: 'chats', projectId, ids: [...ids] });
  return true;
}
