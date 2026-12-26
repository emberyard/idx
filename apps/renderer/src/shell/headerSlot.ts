import { create } from 'zustand';

/**
 * ticket 1160: the top bar is the one header row. The chat's own header (title, status pill, meter, chat menu) draws INTO the bar's
 * middle slot instead of making a second row under it. The bar registers its slot element; a single chat column claims it and its ⋯ menu holds chat actions only (ticket 1183:
 * search, open a project, tiles and the window menu are not in it). With no chat in the slot (Home, Settings, a draft, several columns) the bar shows its own page title and its own menu.
 */
interface HeaderSlot {
  el: HTMLElement | null;
  /** Where Back / Forward draw, right after the sidebar toggle. */
  navEl: HTMLElement | null;
  /** ticket 1259: where the chat's ⋯ menu draws: the far end of the bar, after the panel buttons. */
  moreEl: HTMLElement | null;
  /** ticket 1771: where the chat's right group (turn tag, Worked text, Chat | Terminal) draws: the left end of the bar's right group, before the panel buttons. */
  trailEl: HTMLElement | null;
  claimed: boolean;
  setEl(el: HTMLElement | null): void;
  setNavEl(el: HTMLElement | null): void;
  setMoreEl(el: HTMLElement | null): void;
  setTrailEl(el: HTMLElement | null): void;
  setClaimed(claimed: boolean): void;
}

export const useHeaderSlot = create<HeaderSlot>((set) => ({
  el: null,
  navEl: null,
  moreEl: null,
  trailEl: null,
  claimed: false,
  setEl: (el) => set((s) => (s.el === el ? s : { el })),
  setNavEl: (navEl) => set((s) => (s.navEl === navEl ? s : { navEl })),
  setMoreEl: (moreEl) => set((s) => (s.moreEl === moreEl ? s : { moreEl })),
  setTrailEl: (trailEl) => set((s) => (s.trailEl === trailEl ? s : { trailEl })),
  setClaimed: (claimed) => set((s) => (s.claimed === claimed ? s : { claimed })),
}));
