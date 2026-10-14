import { PERMISSIONS, type PermissionDef, type PermissionGroup, type PermissionStatus } from '#config';

/** ticket 209 pure logic for the Mac permissions page, the setup walk and drift. No React, no IPC. */
export type States = Record<string, { status: PermissionStatus; detail?: string | undefined }>;

export const defsIn = (group: PermissionGroup): readonly PermissionDef[] => PERMISSIONS.defs.filter((d) => d.group === group);
export const statusOf = (states: States, id: string): PermissionStatus => states[id]?.status ?? 'unknown';

/** A row offers "Grant now" when pressing it can make macOS ask and the answer is not yes yet. */
export const canGrant = (d: PermissionDef, s: PermissionStatus): boolean => d.how === 'prompt' && s !== 'granted';

/** "Set up all recommended": the recommended steps still worth asking, in catalog order. */
export function setupSteps(states: States): PermissionDef[] {
  return PERMISSIONS.defs.filter((d) => d.setup === true && (statusOf(states, d.id) === 'not-asked' || statusOf(states, d.id) === 'denied'));
}

/** Rows whose status macOS lets us read live and that a person would not expect to flip by themselves. */
const DRIFT_WATCHED = (d: PermissionDef): boolean => d.detect === 'live' && d.group !== 'never' && d.id !== 'loginItem' && d.id !== 'firewall';

/** What changed since the last look: newly granted rows are remembered; a remembered row now off is drift (unless dismissed). */
export function reconcile(states: States, seen: Record<string, true>, hidden: Record<string, true>): { seen: Record<string, true>; hidden: Record<string, true>; drift: PermissionDef[] } {
  const nextSeen = { ...seen };
  const nextHidden = { ...hidden };
  const drift: PermissionDef[] = [];
  for (const d of PERMISSIONS.defs.filter(DRIFT_WATCHED)) {
    const s = statusOf(states, d.id);
    if (s === 'granted') { nextSeen[d.id] = true; delete nextHidden[d.id]; continue; }
    if (nextSeen[d.id] && (s === 'denied' || s === 'not-asked') && !nextHidden[d.id]) drift.push(d);
  }
  return { seen: nextSeen, hidden: nextHidden, drift };
}

/** The one-click fix for a drifted row: ask again when macOS would ask, else open its System Settings page. */
export const fixFor = (d: PermissionDef, s: PermissionStatus): 'grant' | 'pane' => (d.how === 'prompt' && s === 'not-asked' ? 'grant' : 'pane');

export const sameKeys = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b);
};
