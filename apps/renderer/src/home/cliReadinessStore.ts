import type { CliId } from '#config';
import { create } from 'zustand';

/**
 * ticket 1162: which CLIs the New chat page found not set up. The page no longer draws a "Not set up: ..." line under the message box;
 * the CLI picker and Settings ▸ Accounts read it from here. `showCards` asks the page to open every CLI's full set-up card.
 */
export const useCliReadiness = create<{ notSetUp: readonly CliId[]; showCards: boolean; setNotSetUp(list: readonly CliId[]): void; requestCards(): void }>((set) => ({
  notSetUp: [],
  showCards: false,
  setNotSetUp: (notSetUp) => set((s) => (s.notSetUp.length === notSetUp.length && s.notSetUp.every((c, i) => c === notSetUp[i]) ? s : { notSetUp })),
  requestCards: () => set({ showCards: true }),
}));
