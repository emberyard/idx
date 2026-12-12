import { create } from 'zustand';

/**
 * ticket 1707: which picker of the "Harness · Account · Model · Effort" group is open, per composer (scope = the chat id, or the draft's
 * project). The Model word opens the model tray (`useSwitcher`); the other three and the narrow panel ("all") open here. One at a time.
 */
export type PickerId = 'harness' | 'account' | 'effort' | 'all';
export const usePickers = create<{
  scope: string | null; which: PickerId | null;
  open(scope: string, which: PickerId): void;
  toggle(scope: string, which: PickerId): void;
  close(): void;
}>((set, get) => ({
  scope: null, which: null,
  open: (scope, which) => set({ scope, which }),
  toggle: (scope, which) => { const s = get(); if (s.scope === scope && s.which === which) set({ scope: null, which: null }); else set({ scope, which }); },
  close: () => set({ scope: null, which: null }),
}));
