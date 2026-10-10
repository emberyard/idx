import { useEffect } from 'react';
import { create } from 'zustand';

/** Counts open DOM overlays so native WebContentsViews can hide beneath them. */
export const useOverlayStore = create<{ count: number; push(): void; pop(): void }>((set) => ({
  count: 0,
  push: () => set((s) => ({ count: s.count + 1 })),
  pop: () => set((s) => ({ count: Math.max(0, s.count - 1) })),
}));

export function useOverlayRegistration(active: boolean) {
  useEffect(() => {
    if (!active) return;
    useOverlayStore.getState().push();
    return () => useOverlayStore.getState().pop();
  }, [active]);
}
