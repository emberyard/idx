/** App lock window. The owner may set 1 to 30 minutes. The default is 5. Off until Use anywhere is on. */
export const LOCK_DEFAULT_MIN = 5;
export const LOCK_MIN = 1;
export const LOCK_MAX = 30;

export function clampLockMinutes(n: number): number {
  if (!Number.isFinite(n)) return LOCK_DEFAULT_MIN;
  return Math.min(LOCK_MAX, Math.max(LOCK_MIN, Math.round(n)));
}

/**
 * Locked when the app has been in the background for at least `minutes`.
 * `backgroundAt` is null while the app is in front.
 */
export function lockDue(backgroundAt: number | null, now: number, minutes: number): boolean {
  if (backgroundAt === null) return false;
  const windowMs = clampLockMinutes(minutes) * 60_000;
  return now - backgroundAt >= windowMs;
}
