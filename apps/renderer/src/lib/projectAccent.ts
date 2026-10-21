import { PROJECT_ACCENT } from '#config';
import { usePrefs } from '../theme/prefs';

/** FNV-1a: tiny, stable across runs and machines (a project keeps its colour for ever). */
function hash(s: string): number {
  let h: number = PROJECT_ACCENT.hashSeed;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, PROJECT_ACCENT.hashPrime) >>> 0; }
  return h;
}

/** 1-based accent slot of a project, from its id alone. */
export const accentSlot = (projectId: string): number => (hash(projectId) % PROJECT_ACCENT.count) + 1;

/** ticket 379: the slot a project shows: the one the person chose, else the one from its id (Automatic). */
export const effectiveSlot = (projectId: string, chosen: number | undefined): number => (chosen !== undefined && chosen >= 1 && chosen <= PROJECT_ACCENT.count ? chosen : accentSlot(projectId));

/** CSS colour of an accent slot (a design token, never purple). */
export const slotColor = (slot: number): string => `var(--idx-project-${slot})`;

/** CSS colour of a project's accent from its id alone (Automatic). */
export const projectAccent = (projectId: string): string => slotColor(accentSlot(projectId));

/** ticket 379: a project's colour as the UI shows it, following the person's choice live on every surface. */
export function useProjectAccent(projectId: string | undefined): { slot: number; color: string; name: string; chosen: boolean } | null {
  const chosen = usePrefs((s) => (projectId ? s.accentByProject[projectId] : undefined));
  if (!projectId) return null;
  const slot = effectiveSlot(projectId, chosen);
  return { slot, color: slotColor(slot), name: PROJECT_ACCENT.names[slot - 1] ?? '', chosen: chosen !== undefined };
}

/** ticket 379: choose a project's colour (a slot), or null for Automatic. Stored with the other per-project prefs. */
export function setProjectAccent(projectId: string, slot: number | null): void {
  const prefs = usePrefs.getState();
  const { [projectId]: _old, ...rest } = prefs.accentByProject;
  prefs.update({ accentByProject: slot === null ? rest : { ...rest, [projectId]: slot } });
}
