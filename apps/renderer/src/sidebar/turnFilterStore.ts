import { create } from 'zustand';
import type { TurnFilterId } from '../store/turn';

/** ticket 502: the sidebar's "whose turn" choice. Not remembered: a relaunch always shows every chat. */
export const useTurnFilter = create<{ filter: TurnFilterId; set(f: TurnFilterId): void }>((set) => ({ filter: 'all', set: (filter) => set({ filter }) }));
