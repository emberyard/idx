import { create } from 'zustand';
import { useSubagentBoard } from '../subagents/boardStore';

/**
 * The chat whose "What the app knows" view fills Details, or null. It lives outside the view so the chat menu can open it in a plain chat:
 * Details closes itself when nothing is opened in it, so the panel reads this too (see `onlyEmptyOpened`).
 */
export const useMemoryShown = create<{ chat: string | null; set(chat: string | null): void }>((set) => ({ chat: null, set: (chat) => set({ chat }) }));

/** The chat menu's "What the app knows": that view in Details, in front of the Sub-agents board, with or without an item opened. */
export function showMemoryView(openDetails: () => void, chat: string): void {
  useSubagentBoard.getState().set(false);
  useMemoryShown.getState().set(chat);
  openDetails();
}
