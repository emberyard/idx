import { PROJECT_ACCENT } from '#config';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 424: a project's folder icon is ONE calm shared colour (token `project-icon`) unless the person picked a colour for that
 * project in its menu ("Project colour"). Nothing assigns colours automatically any more: the per-id hash (ticket 182) and the
 * least-used spreading (ticket 414) are retired, because a different hue per folder made every project pop for no reason. Saved
 * picks (`accentByProject`) keep working; old saved automatic assignments (`accentAssigned`) are ignored.
 */
export const DEFAULT_ICON_COLOR = 'var(--idx-project-icon)';

const validSlot = (n: number | undefined): n is number => n !== undefined && Number.isInteger(n) && n >= 1 && n <= PROJECT_ACCENT.count;

/** The slot a project shows: the one the person chose, else none (the shared calm colour). */
export const chosenSlot = (chosen: number | undefined): number | null => (validSlot(chosen) ? chosen : null);

/** CSS colour of an accent slot (a design token, never purple). */
export const slotColor = (slot: number): string => `var(--idx-project-${slot})`;

/** CSS colour of a project's folder icon right now (its pick, else the shared calm colour). */
export const projectAccent = (projectId: string): string => {
  const slot = chosenSlot(usePrefs.getState().accentByProject[projectId]);
  return slot === null ? DEFAULT_ICON_COLOR : slotColor(slot);
};

/** A project's icon colour as the UI shows it, following the person's choice live on every surface. `slot` is null when none is chosen. */
export function useProjectAccent(projectId: string | undefined): { slot: number | null; color: string; name: string | null; chosen: boolean } | null {
  const chosen = usePrefs((s) => (projectId ? s.accentByProject[projectId] : undefined));
  if (!projectId) return null;
  const slot = chosenSlot(chosen);
  return slot === null
    ? { slot: null, color: DEFAULT_ICON_COLOR, name: null, chosen: false }
    : { slot, color: slotColor(slot), name: PROJECT_ACCENT.names[slot - 1] ?? '', chosen: true };
}

/** Choose a project's colour (a slot), or null for None (the shared calm colour). Stored with the other per-project prefs. */
export function setProjectAccent(projectId: string, slot: number | null): void {
  const prefs = usePrefs.getState();
  const { [projectId]: _old, ...rest } = prefs.accentByProject;
  prefs.update({ accentByProject: slot === null ? rest : { ...rest, [projectId]: slot } });
}
