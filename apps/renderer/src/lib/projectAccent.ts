import { useEffect } from 'react';
import { PROJECT_ACCENT } from '#config';
import { useIdx } from '../store/context';
import { isListedProject } from '../store/selectors';
import { usePrefs } from '../theme/prefs';

/** FNV-1a: tiny, stable across runs and machines (a project keeps its colour for ever). */
function hash(s: string): number {
  let h: number = PROJECT_ACCENT.hashSeed;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, PROJECT_ACCENT.hashPrime) >>> 0; }
  return h;
}

/** 1-based accent slot of a project, from its id alone. */
export const accentSlot = (projectId: string): number => (hash(projectId) % PROJECT_ACCENT.count) + 1;

const validSlot = (n: number | undefined): n is number => n !== undefined && Number.isInteger(n) && n >= 1 && n <= PROJECT_ACCENT.count;

/**
 * ticket 379 / ticket 414: the slot a project shows: the one the person chose, else the one assigned to it (see `planAccents`), else, only
 * until the assignment has run, the one from its id.
 */
export const effectiveSlot = (projectId: string, chosen: number | undefined, assigned?: number): number =>
  (validSlot(chosen) ? chosen : validSlot(assigned) ? assigned : accentSlot(projectId));

/**
 * ticket 414: give every listed (not archived, not quick) project without a colour of its own the LEAST-USED slot, so colours tell projects
 * apart (a hash of the id alone put 4 of 5 projects on one slot). Pure; returns the new `accentAssigned` map.
 *  - A person's pick (`chosen`) is never touched; it counts as a use of its slot.
 *  - An assigned slot never changes once given (it is persisted), so a colour does not move under the person when projects come and go.
 *  - `spread` (once, the first run after this fix) drops the old assignments of listed projects and deals them out again, in id order.
 *  - Ties: the first free slot at or after the id's own hash slot, so the order of arrival does not matter and slot 1 is not always first.
 *  - Archived projects keep their entry (they come back with their colour) but do not count as a use.
 */
export function planAccents(listedIds: readonly string[], chosen: Readonly<Record<string, number>>, assigned: Readonly<Record<string, number>>, spread: boolean): Record<string, number> {
  const out: Record<string, number> = { ...assigned };
  const ids = [...new Set(listedIds)].sort();
  const counts = new Array<number>(PROJECT_ACCENT.count).fill(0);
  const todo: string[] = [];
  for (const id of ids) {
    const own = chosen[id];
    if (validSlot(own)) { counts[own - 1]!++; continue; }
    const kept = spread ? undefined : assigned[id];
    if (validSlot(kept)) counts[kept - 1]!++; else todo.push(id);
  }
  for (const id of todo) {
    const start = hash(id) % PROJECT_ACCENT.count;
    let best = start;
    for (let k = 1; k < PROJECT_ACCENT.count; k++) {
      const i = (start + k) % PROJECT_ACCENT.count;
      if (counts[i]! < counts[best]!) best = i;
    }
    counts[best]!++;
    out[id] = best + 1;
  }
  return out;
}

/** ticket 414: keeps `accentAssigned` current: runs when the set of listed projects, a pick or the saved assignment changes. Mount once per window. */
export function useAssignProjectAccents(): void {
  const projects = useIdx((s) => s.projects);
  const ready = useIdx((s) => s.boot.status === 'ready');
  const chosen = usePrefs((s) => s.accentByProject);
  const assigned = usePrefs((s) => s.accentAssigned);
  const spread = usePrefs((s) => s.accentSpread);
  useEffect(() => {
    if (!ready) return;
    const listed = Object.values(projects).filter(isListedProject).map((p) => p.id);
    if (listed.length === 0) return;
    const next = planAccents(listed, chosen, assigned, !spread);
    const changed = Object.keys(next).some((id) => next[id] !== assigned[id]);
    if (changed || !spread) usePrefs.getState().update({ ...(changed ? { accentAssigned: next } : {}), accentSpread: true });
  }, [projects, ready, chosen, assigned, spread]);
}

/** CSS colour of an accent slot (a design token, never purple). */
export const slotColor = (slot: number): string => `var(--idx-project-${slot})`;

/** CSS colour of a project's accent from its id alone (Automatic). */
export const projectAccent = (projectId: string): string => slotColor(effectiveSlot(projectId, usePrefs.getState().accentByProject[projectId], usePrefs.getState().accentAssigned[projectId]));

/** ticket 379: a project's colour as the UI shows it, following the person's choice live on every surface. */
export function useProjectAccent(projectId: string | undefined): { slot: number; color: string; name: string; chosen: boolean } | null {
  const chosen = usePrefs((s) => (projectId ? s.accentByProject[projectId] : undefined));
  const assigned = usePrefs((s) => (projectId ? s.accentAssigned[projectId] : undefined));
  if (!projectId) return null;
  const slot = effectiveSlot(projectId, chosen, assigned);
  return { slot, color: slotColor(slot), name: PROJECT_ACCENT.names[slot - 1] ?? '', chosen: chosen !== undefined };
}

/** ticket 379: choose a project's colour (a slot), or null for Automatic. Stored with the other per-project prefs. */
export function setProjectAccent(projectId: string, slot: number | null): void {
  const prefs = usePrefs.getState();
  const { [projectId]: _old, ...rest } = prefs.accentByProject;
  prefs.update({ accentByProject: slot === null ? rest : { ...rest, [projectId]: slot } });
}
