import { create } from 'zustand';

/** ticket 236: which project's Background agents view is open (mounted once in the App; no UI imports so the project menu can call it). */
export const useBgAgentsView = create<{ projectId: string | null; open(id: string): void; close(): void }>((set) => ({
  projectId: null, open: (projectId) => set({ projectId }), close: () => set({ projectId: null }),
}));
