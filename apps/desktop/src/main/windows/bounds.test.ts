import { describe, expect, it } from 'vitest';
import { centeredBounds, clampWindowBounds, contains } from './bounds';

const PRIMARY = { x: 0, y: 25, width: 1728, height: 1092 };
const MIN = { width: 720, height: 480 };

describe('clampWindowBounds', () => {
  it('keeps a fully visible window unchanged', () => {
    expect(clampWindowBounds({ x: 100, y: 100, width: 1200, height: 800 }, [PRIMARY], MIN, 52)).toEqual({ x: 100, y: 100, width: 1200, height: 800 });
  });
  it('recentres a window whose display is gone', () => {
    expect(clampWindowBounds({ x: 3000, y: 100, width: 1200, height: 800 }, [PRIMARY], MIN, 52)).toEqual({ x: 264, y: 171, width: 1200, height: 800 });
  });
  it('shrinks an oversized window to its display', () => {
    expect(clampWindowBounds({ x: 0, y: 25, width: 4000, height: 3000 }, [PRIMARY], MIN, 52)).toEqual({ x: 0, y: 25, width: 1728, height: 1092 });
  });
  it('raises a window below the minimum size', () => {
    expect(clampWindowBounds({ x: 100, y: 100, width: 300, height: 200 }, [PRIMARY], MIN, 52)).toEqual({ x: 100, y: 100, width: 720, height: 480 });
  });
  it('pulls a title bar out from under the menu bar', () => {
    expect(clampWindowBounds({ x: 100, y: 0, width: 1200, height: 800 }, [PRIMARY], MIN, 52)).toEqual({ x: 100, y: 25, width: 1200, height: 800 });
  });
  it('keeps a window on a secondary display', () => {
    const second = { x: 1728, y: 0, width: 2560, height: 1440 };
    expect(clampWindowBounds({ x: 2000, y: 200, width: 1200, height: 800 }, [PRIMARY, second], MIN, 52)).toEqual({ x: 2000, y: 200, width: 1200, height: 800 });
  });
  it('returns input when there are no displays', () => {
    expect(clampWindowBounds({ x: 1, y: 2, width: 3, height: 4 }, [], MIN, 52)).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });
});

describe('centeredBounds / contains', () => {
  it('centres a size in an area', () => {
    expect(centeredBounds({ width: 1440, height: 900 }, PRIMARY)).toEqual({ x: 144, y: 121, width: 1440, height: 900 });
  });
  it('contains is half-open', () => {
    expect(contains({ x: 0, y: 0, width: 10, height: 10 }, { x: 9, y: 9 })).toBe(true);
    expect(contains({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 5 })).toBe(false);
  });
});
