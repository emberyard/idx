import { describe, expect, it } from 'vitest';
import { clampViewRect } from './view-bounds';

const CONTENT = { width: 1400, height: 900 };

describe('clampViewRect', () => {
  it('passes through a rect inside the content, rounded', () => {
    expect(clampViewRect({ x: 700.4, y: 100.6, width: 600, height: 700 }, CONTENT, 52)).toEqual({ x: 700, y: 101, width: 600, height: 700 });
  });
  it('never overlaps the top bar or leaves the window', () => {
    expect(clampViewRect({ x: -10, y: 0, width: 2000, height: 2000 }, CONTENT, 52)).toEqual({ x: 0, y: 52, width: 1400, height: 848 });
  });
  it('applies the renderer zoom factor', () => {
    expect(clampViewRect({ x: 100, y: 100, width: 200, height: 200 }, CONTENT, 52, 1.25)).toEqual({ x: 125, y: 125, width: 250, height: 250 });
  });
  it('returns null for empty or invalid rects', () => {
    expect(clampViewRect({ x: 0, y: 0, width: 100, height: 40 }, CONTENT, 52)).toBeNull();
    expect(clampViewRect({ x: Number.NaN, y: 0, width: 10, height: 10 }, CONTENT, 52)).toBeNull();
    expect(clampViewRect({ x: 1500, y: 100, width: 10, height: 10 }, CONTENT, 52)).toBeNull();
  });
});
