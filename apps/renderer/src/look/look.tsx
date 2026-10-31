import { NEW_LOOK, type NewLookPhase } from '#config';
import { LOOK } from '@idx/tokens';
import { useEffect, type ReactNode } from 'react';
import { create } from 'zustand';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { useTheme } from '../theme/theme';

/**
 * ticket 670 New look, phase P0: the scaffolding every later phase uses.
 *
 * Settings ▸ Labs ▸ New look (`NEW_LOOK.labId`, ships Off) decides per window: On = every window, Limited = only windows whose project
 * in front is one of the chosen ones, Off = the old look. `<LookRoot />` (one per window, inside the store provider) puts
 * `data-look="v2"` on the root while it applies, and `data-tone="balanced"` when the Balanced scheme is picked; `@idx/tokens` holds the
 * CSS for both, scoped under that attribute, so with the switch Off nothing changes. A flip arrives over `labs.changed` and applies at
 * once, with no restart.
 *
 * A later phase switches a component with `useNewLook()` or `<ByLook phase="pa-sidebar" next={<NewSidebar />}>…old…</ByLook>`, and the
 * old branch is deleted when that phase's old path goes. Code outside React reads `newLookOn()`.
 */
interface LookState { on: boolean }
export const useLookStore = create<LookState>(() => ({ on: false }));

/** Is the new look on in this window right now? */
export const useNewLook = (): boolean => useLookStore((s) => s.on);
/** The same, outside React (a timer, a store action, the display-size picker). */
export const newLookOn = (): boolean => useLookStore.getState().on;

/** Old or new value by the look: `byLook(on, 'old', 'new')`. */
export const byLook = <T,>(on: boolean, classic: T, next: T): T => (on ? next : classic);

/** Renders `next` while the new look is on in this window, else its children (the old look). `phase` names the plan step it belongs to. */
export function ByLook({ next, children }: { phase: NewLookPhase; next: ReactNode; children: ReactNode }) {
  return <>{useNewLook() ? next : children}</>;
}

/** Puts the look on the root element (or takes it off). Pure, so tests and the hidden live check can drive it. */
export function applyLook(on: boolean, balanced: boolean, root: HTMLElement = document.documentElement): void {
  const look = LOOK.attr.replace(/^data-/, '');
  const tone = LOOK.toneAttr.replace(/^data-/, '');
  if (on) root.dataset[look] = LOOK.value; else delete root.dataset[look];
  if (on && balanced) root.dataset[tone] = LOOK.balanced; else delete root.dataset[tone];
}

/** One per window: follows the Labs switch, the project in front (Limited) and the colour scheme (Balanced). */
export function LookRoot() {
  const lab = useLab(NEW_LOOK.labId);
  const projectId = useIdx((s) => s.activeProjectId ?? null);
  const balanced = useTheme((t) => t.preference === 'balanced');
  const on = lab.allows({ projectId });
  useEffect(() => {
    useLookStore.setState({ on });
    applyLook(on, balanced);
  }, [on, balanced]);
  useEffect(() => () => { useLookStore.setState({ on: false }); applyLook(false, false); }, []);
  return null;
}
