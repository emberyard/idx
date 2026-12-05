/*
 * ticket 1663: a terminal never has more rows than can be seen. xterm's fit reads its own parent's height; when something between
 * that parent and the window clips it (a row above that took height, a parent that could not shrink), the bottom rows are drawn
 * but cut off, and the program's own footer is out of sight. The rows are checked against what is really visible after every fit.
 */

/** Rows that fit in `height` px when a row is `cell` px tall and `padding` px is used above and below (never fewer than one). */
export function rowsFor(height: number, cell: number, padding = 0): number {
  if (!(cell > 0) || !Number.isFinite(height)) return 1
  // 0.01 px of slack: a height of exactly N cells that arrives as N*cell - 1e-9 still holds N rows.
  return Math.max(1, Math.floor((height - padding + 0.01) / cell))
}

/** True when `rows` rows of `cell` px fit inside `visible` px. */
export const rowsInside = (rows: number, cell: number, visible: number): boolean => rows * cell <= visible + 0.01

/**
 * The height of `el` that is actually on screen: its own height, cut at the bottom edge of every ancestor that clips
 * (overflow hidden or clip; a scrolling ancestor can still be scrolled to it). Measured in CSS px, the unit of a cell's height.
 */
export function visibleHeight(el: HTMLElement): number {
  const r = el.getBoundingClientRect()
  let bottom = r.bottom
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p)
    if (o.overflowY === 'hidden' || o.overflowY === 'clip') bottom = Math.min(bottom, p.getBoundingClientRect().bottom)
  }
  return Math.max(0, bottom - r.top)
}

/** The rows to use after a fit: the fitted rows, lowered until `rows` rows of `cell` px are inside `visible` px. */
export function clampRows(rows: number, cell: number, visible: number): number {
  if (!(cell > 0) || !(visible > 0)) return rows
  return rowsInside(rows, cell, visible) ? rows : Math.max(1, Math.min(rows, rowsFor(visible, cell)))
}
