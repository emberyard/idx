import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { PanelTab } from '../host/rpc';

/**
 * ticket 639 (menus audit, ticket 530 "one place for Pop out"): the right panel has one Pop out, in the same place for every tab; ticket 565
 * moved it from a header button into the panel menu (⋯ after the tabs). The view in front registers what Pop out does right now (the
 * file shown, the diff, the terminal tab, the browser page), or nothing when there is nothing to pop out (no file picked, already popped
 * out); the menu shows the row only then.
 */
interface PanelPopOut { byTab: Partial<Record<PanelTab, () => void>>; set(tab: PanelTab, run: (() => void) | null): void }
export const usePanelPopOut = create<PanelPopOut>((set) => ({
  byTab: {},
  set: (tab, run) => set((s) => {
    const { [tab]: _old, ...rest } = s.byTab;
    return { byTab: run ? { ...rest, [tab]: run } : rest };
  }),
}));

/** A panel view says what Pop out does for it now (`null`: nothing to pop out). The latest closure always runs. */
export function useRegisterPopOut(tab: PanelTab, run: (() => void) | null): void {
  const latest = useRef(run);
  latest.current = run;
  const on = run !== null;
  useEffect(() => {
    if (!on) return undefined;
    usePanelPopOut.getState().set(tab, () => latest.current?.());
    return () => usePanelPopOut.getState().set(tab, null);
  }, [tab, on]);
}
