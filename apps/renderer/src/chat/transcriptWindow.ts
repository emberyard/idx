/** How many timeline rows to mount, counted from the bottom. */
export function tailStart(count: number, tail: number): number {
  if (count <= 0) return 0;
  return Math.max(0, count - Math.max(0, tail));
}

/** Grow the mounted tail so `index` is on screen, with one page of context above it. */
export function tailForIndex(count: number, index: number, page: number): number {
  if (index < 0) return Math.min(count, page);
  return Math.min(count, count - index + page);
}

/**
 * Ticket 1869: where the mounted rows start for a reader further up. They stay from `from` until more than `max` would be mounted; then
 * rows go from the top, but never past one `page` above the row in view (`inView`, -1 = not found, asked only when needed).
 */
export function heldStart(count: number, from: number, max: number, page: number, inView: () => number): number {
  if (count - from <= max) return from;
  return Math.max(from, Math.min(count - max, inView() - page));
}

/** A part of the chat that does not reach the newest row: the last message row of its first and last mounted items. */
export interface Slice { from: string; to: string }

/**
 * ticket 1975: the rows to mount for a jump to `index`, when mounting everything from there to the end would be far more than a screen: a page
 * above and a tail below, the same cost wherever the hit is. Null = close enough to the end to be shown the usual way.
 */
export function sliceFor(count: number, index: number, page: number, tail: number): { start: number; end: number } | null {
  if (index < 0 || count - index + page <= tail + 2 * page) return null;
  return { start: Math.max(0, index - page), end: Math.min(count, index + tail) };
}
