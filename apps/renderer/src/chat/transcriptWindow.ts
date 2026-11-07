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
