import { create } from 'zustand';
import type { MenuEntry } from '../ui';

/**
 * ticket 1160: the top bar is the one header row. The chat's own header (title, status pill, meter, chat menu) draws INTO the bar's
 * middle slot instead of making a second row under it. The bar registers its slot element and the app-level menu entries
 * (search, project tabs, window); a single chat column claims the slot and appends those entries to its chat menu, so there is one
 * more menu. With no chat in the slot (Home, Settings, a draft, several columns) the bar shows its own page title and its own menu.
 */
interface HeaderSlot {
  el: HTMLElement | null;
  /** Where Back / Forward draw, right after the sidebar toggle. */
  navEl: HTMLElement | null;
  claimed: boolean;
  appEntries: (() => MenuEntry[]) | null;
  setEl(el: HTMLElement | null): void;
  setNavEl(el: HTMLElement | null): void;
  setClaimed(claimed: boolean): void;
  setAppEntries(build: (() => MenuEntry[]) | null): void;
}

export const useHeaderSlot = create<HeaderSlot>((set) => ({
  el: null,
  navEl: null,
  claimed: false,
  appEntries: null,
  setEl: (el) => set((s) => (s.el === el ? s : { el })),
  setNavEl: (navEl) => set((s) => (s.navEl === navEl ? s : { navEl })),
  setClaimed: (claimed) => set((s) => (s.claimed === claimed ? s : { claimed })),
  setAppEntries: (appEntries) => set({ appEntries }),
}));
