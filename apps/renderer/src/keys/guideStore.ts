import type { ShortcutGuideGroup } from '#config';
import { create } from 'zustand';

/** ticket 167: whether the shortcuts guide is open, and which group to list first (the one the user was in). */
export const useShortcutsGuide = create<{ open: boolean; focus: ShortcutGuideGroup | null; setOpen(open: boolean, focus?: ShortcutGuideGroup | null): void }>((set) => ({
  open: false,
  focus: null,
  setOpen: (open, focus = null) => set({ open, focus: open ? focus : null }),
}));
export const openShortcutsGuide = (focus: ShortcutGuideGroup | null = null): void => useShortcutsGuide.getState().setOpen(true, focus);
