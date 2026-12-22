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
