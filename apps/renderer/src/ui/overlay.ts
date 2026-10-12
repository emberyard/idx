import { useEffect } from 'react';
import { create } from 'zustand';

/**
 * Counts open DOM overlays so native WebContentsViews can hide beneath them. `nativeLeft`: the left edge (CSS px) of a
 * native browser page on screen now, so toasts sit clear of it (nothing HTML can draw over a native view).
 */
export const useOverlayStore = create<{ count: number; nativeLeft: number | null; push(): void; pop(): void; setNativeLeft(x: number | null): void }>((set) => ({
  count: 0,
  nativeLeft: null,
  push: () => set((s) => ({ count: s.count + 1 })),
  pop: () => set((s) => ({ count: Math.max(0, s.count - 1) })),
  setNativeLeft: (x) => set((s) => (s.nativeLeft === x ? s : { nativeLeft: x })),
}));

export function useOverlayRegistration(active: boolean) {
  useEffect(() => {
    if (!active) return;
    useOverlayStore.getState().push();
    return () => useOverlayStore.getState().pop();
  }, [active]);
}
