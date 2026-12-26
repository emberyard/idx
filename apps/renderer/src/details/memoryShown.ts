import { create } from 'zustand';
import { useSubagentBoard } from '../subagents/boardStore';
import { detailsMemory, useChatDetails } from './detailsMemory';

/** A view about the chat itself that takes the place of the opened item: what the app knows, what the chat was given, what its agent loaded, its timeline. */
export type ChatView = 'memory' | 'given' | 'loaded' | 'layers' | 'timeline';

/**
 * The chat whose view fills Opened, or null. It lives outside the view so the chat menu and Details can open it in a plain chat: Opened is not
 * shown while nothing is in it, so the panel reads this too (see `nothingOpened`).
 */
export const useMemoryShown = create<{ chat: string | null; view: ChatView; set(chat: string | null, view?: ChatView): void }>((set) => ({ chat: null, view: 'memory', set: (chat, view = 'memory') => set({ chat, view }) }));

/** The chat menu's "What the app knows", and the like of it in Details: that view in Opened, in front of the Sub-agents board, with or without an item opened. */
export function showMemoryView(openDetails: () => void, chat: string, view: ChatView = 'memory'): void {
  useSubagentBoard.getState().set(false);
  useMemoryShown.getState().set(chat, view);
  openDetails();
}

/**
 * ticket 2049: Opened has nothing to show for a chat (null = no chat): no item, no view about the chat, no board, and Follow is off. Then its tab is
 * not drawn and asking for it leaves Files on the view it is on: an empty page opens for nobody.
 */
export function nothingOpened(chat: string | null): boolean {
  const d = chat ? detailsMemory.get(chat) : null;
  return (d === null || (d.active === null && !d.follow)) && !useSubagentBoard.getState().open && (chat === null || useMemoryShown.getState().chat !== chat);
}
export function useNothingOpened(chat: string | null): boolean {
  useChatDetails(chat);
  useSubagentBoard((s) => s.open);
  useMemoryShown((s) => s.chat);
  return nothingOpened(chat);
}
