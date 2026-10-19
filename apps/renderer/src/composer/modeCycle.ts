import { PERMISSION_CYCLE, type PermissionModeId } from '#config';

/**
 * Ticket 351: the mode Shift+Tab switches to. Walks `PERMISSION_CYCLE`, skipping modes the agent does not offer (Gemini);
 * a mode outside the cycle (Auto, Don't ask, Bypass) goes to the first one, like the CLI leaving auto. Null: nothing to switch to.
 */
export function nextMode(current: PermissionModeId, allowed: readonly PermissionModeId[]): PermissionModeId | null {
  const cycle = PERMISSION_CYCLE.filter((m) => allowed.includes(m));
  if (cycle.length === 0) return null;
  const at = cycle.indexOf(current);
  const next = cycle[(at + 1) % cycle.length]!;
  return next === current ? null : next;
}
