import type { CliId } from '#config';
import { create } from 'zustand';

/**
 * ticket 1162: which CLIs the New chat page found not set up. The page no longer draws a "Not set up: ..." line under the message box;
 * the CLI picker and Settings ▸ Accounts read it from here. `showCards` asks the page to open every CLI's full set-up card.
 */
/**
 * ticket 1436: `blocked` = the CLI the new chat's composer is on, when its pre-flight found it missing or signed out (null otherwise).
 * The first Enter of a draft is then held (text kept) and its notice, with the fix, is pointed at; a second Enter sends anyway.
 */
export const useCliReadiness = create<{ notSetUp: readonly CliId[]; showCards: boolean; blocked: CliId | null; /** ticket 1436: a send was just held (the page says why). */ held: boolean; setNotSetUp(list: readonly CliId[]): void; requestCards(): void }>((set) => ({
  notSetUp: [],
  showCards: false,
  blocked: null,
  held: false,
  setNotSetUp: (notSetUp) => set((s) => (s.notSetUp.length === notSetUp.length && s.notSetUp.every((c, i) => c === notSetUp[i]) ? s : { notSetUp })),
  requestCards: () => set({ showCards: true }),
}));
