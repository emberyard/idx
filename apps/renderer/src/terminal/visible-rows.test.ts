import { describe, expect, it } from 'vitest'
import { clampRows, rowsFor, rowsInside } from './visible-rows'

/** ticket 1663: the bottom row is always inside the visible area, for many container heights, paddings and display zooms. */
describe('ticket 1663 rows that fit', () => {
  const heights = [120, 333.5, 480, 719.9, 1080, 1440, 2160]
  const paddings = [0, 8, 12, 24]
  const zooms = [0.8, 1, 1.1, 1.25, 1.5, 2]
  const cells = [15, 16.5, 17.2, 19]

  it('rows * cell height never exceeds the container minus padding, for every size, padding and zoom', () => {
    for (const h of heights) for (const pad of paddings) for (const z of zooms) for (const c of cells) {
      // Chromium page zoom z: CSS heights are h / z, a cell in CSS px is c / z; the product is the same.
      const rows = rowsFor(h / z, c / z, pad / z)
      if (h / z - pad / z < c / z) { expect(rows).toBe(1); continue }
      expect(rows * (c / z)).toBeLessThanOrEqual(h / z - pad / z + 0.01)
      expect(rowsInside(rows, c / z, h / z)).toBe(true)
      // one more row would not fit: no row is wasted either
      expect((rows + 1) * (c / z)).toBeGreaterThan(h / z - pad / z)
    }
  })

  it('a clip cutting the bottom row in half lowers the rows until the last row is whole', () => {
    // 40 rows of 18 px = 720 px, but only 702 px are visible: the last row is cut in half and the rows below are gone
    expect(clampRows(40, 18, 702)).toBe(39)
    expect(clampRows(40, 18, 700)).toBe(38)
    expect(clampRows(40, 18, 720)).toBe(40)
    expect(clampRows(40, 18, 900)).toBe(40)
  })

  it('a clip that hides most of the terminal still leaves one row, and an unmeasured size changes nothing', () => {
    expect(clampRows(40, 18, 5)).toBe(1)
    expect(clampRows(40, 18, 0)).toBe(40)
    expect(clampRows(40, 0, 600)).toBe(40)
    expect(rowsFor(Number.NaN, 18)).toBe(1)
  })

  it('a fractional cell height on a fractional zoom still fits exactly N rows when the height is N cells', () => {
    const cell = 16.5 / 1.25
    expect(rowsFor(55 * cell, cell)).toBe(55)
    expect(rowsFor(55 * cell - 1e-9, cell)).toBe(55)
  })
})

describe('ticket 1663 visibleHeight', () => {
  it('cuts the height at the bottom of a clipping ancestor', async () => {
    const { visibleHeight } = await import('./visible-rows')
    const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    const outer = document.createElement('div')
    outer.style.overflowY = 'hidden'
    const inner = document.createElement('div')
    outer.append(inner)
    document.body.append(outer)
    outer.getBoundingClientRect = () => rect(0, 700)
    inner.getBoundingClientRect = () => rect(40, 760)
    expect(visibleHeight(inner)).toBe(660)
    outer.style.overflowY = 'visible'
    expect(visibleHeight(inner)).toBe(720)
    outer.remove()
  })
})
