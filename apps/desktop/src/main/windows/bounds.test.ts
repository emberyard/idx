import { describe, expect, it } from 'vitest';
import { LAYOUT } from '@idx/protocol/config';
import { WINDOW_MIN_SIZE } from '@idx/protocol/config-desktop';
import { centeredBounds, clampWindowBounds, contains, defaultWindowBounds, recallBounds } from './bounds';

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
  it('ticket 719: a display that moved keeps the window on it; a display that is gone puts the window on one that is there', () => {
    const saved = { x: 1800, y: 200, width: 800, height: 600 };
    const moved = { id: 2, area: { x: 2000, y: 0, width: 2560, height: 1440 } };
    expect(recallBounds(saved, { id: 2, originX: 1728, originY: 0 }, [ { id: 1, area: PRIMARY }, moved ], MIN, 52).x).toBe(1800 + (2000 - 1728));
    const gone = recallBounds(saved, { id: 9, originX: 1728, originY: 0 }, [{ id: 1, area: PRIMARY }], MIN, 52);
    expect(gone.x + gone.width).toBeLessThanOrEqual(PRIMARY.x + PRIMARY.width);
    expect(gone.y).toBeGreaterThanOrEqual(PRIMARY.y);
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

describe('defaultWindowBounds (IDX-18)', () => {
  const F = LAYOUT.window.defaultFraction;
  it.each([
    [{ x: 0, y: 25, width: 1440, height: 875 }, { x: 144, y: 113, width: 1152, height: 700 }],
    [{ x: 0, y: 25, width: 1728, height: 1092 }, { x: 173, y: 134, width: 1382, height: 874 }],
    [{ x: 0, y: 25, width: 3440, height: 1415 }, { x: 344, y: 167, width: 2752, height: 1132 }],
  ])('is %s of the work area, centred', (area, want) => {
    expect(defaultWindowBounds(area, WINDOW_MIN_SIZE, F)).toEqual(want);
  });
  it('never goes under the minimum window size, nor over the work area', () => {
    const small = { x: 0, y: 0, width: 800, height: 500 };
    expect(defaultWindowBounds(small, WINDOW_MIN_SIZE, F)).toEqual({ x: 40, y: 10, width: 720, height: 480 });
    const tiny = { x: 0, y: 0, width: 600, height: 400 };
    expect(defaultWindowBounds(tiny, WINDOW_MIN_SIZE, F)).toEqual({ x: 0, y: 0, width: 600, height: 400 });
  });
});

describe('window minimum size (IDX-18)', () => {
  it('comes from LAYOUT and fits the chat column; the panel sits beside the chat only from a window wide enough for both', () => {
    expect(WINDOW_MIN_SIZE).toEqual({ width: LAYOUT.window.minWidth, height: LAYOUT.window.minHeight });
    expect(WINDOW_MIN_SIZE.width).toBeGreaterThanOrEqual(LAYOUT.mainMin);
    // ticket 1259: the chat keeps 520 px beside a panel; a smaller window shows the panel in the chat's place (renderer panelPlacement).
    expect(LAYOUT.rightPanel.splitMinWindow).toBeGreaterThanOrEqual(LAYOUT.mainMin + LAYOUT.rightPanel.min);
  });
});
