import { create } from 'zustand';

/** ticket 205: whether Help ▸ Guide is open. */
export const useInAppGuide = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
export const openInAppGuide = (): void => useInAppGuide.getState().setOpen(true);
