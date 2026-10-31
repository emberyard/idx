import { create } from 'zustand';

/** ticket 704: whether the Details panel shows the Sub-agents board instead of an item. A click or ⌘K turns it on; nothing opens it by itself. */
export const useSubagentBoard = create<{ open: boolean; set(open: boolean): void }>((set) => ({ open: false, set: (open) => set({ open }) }));
