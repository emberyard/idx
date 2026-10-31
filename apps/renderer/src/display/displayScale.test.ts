import { DISPLAY } from '#config';
import { describe, expect, it } from 'vitest';
import { autoSize, resolveSize, scaleOf, stepSize } from './displayScale';

describe('Display size', () => {
  it('Auto leaves a laptop and a 1920 window alone and grows on wide windows', () => {
    expect(autoSize(1280)).toBe('default');
    expect(autoSize(1920)).toBe('default');
    expect(autoSize(2560)).toBe('comfortable');
    expect(autoSize(3840)).toBe('xlarge');
  });
  it('Auto is sticky around a threshold (no flapping while a window is dragged along an edge)', () => {
    const edge = DISPLAY.auto[1]!.minWidth;
    expect(autoSize(edge - 10, 'comfortable')).toBe('comfortable');
    expect(autoSize(edge + 10, 'default')).toBe('default');
    expect(autoSize(edge - DISPLAY.hysteresis - 1, 'comfortable')).toBe('default');
    expect(autoSize(edge + DISPLAY.hysteresis, 'default')).toBe('comfortable');
  });
  it('a window picks its own size over the global one; Auto resolves from the width', () => {
    expect(resolveSize('large', 'compact', 1000)).toBe('large');
    expect(resolveSize(undefined, 'compact', 3840)).toBe('compact');
    expect(resolveSize(undefined, 'auto', 3840)).toBe('xlarge');
  });
  it('steps stop at both ends and every scale is inside the hard limits', () => {
    expect(stepSize('compact', -1)).toBe('compact');
    expect(stepSize('xlarge', 1)).toBe('xlarge');
    expect(stepSize('default', 1)).toBe('comfortable');
    for (const s of DISPLAY.steps) { expect(scaleOf(s)).toBeGreaterThanOrEqual(DISPLAY.min); expect(scaleOf(s)).toBeLessThanOrEqual(DISPLAY.max); }
    expect(scaleOf('default')).toBe(1);
  });
});

describe('ticket 670: Auto with the new look', () => {
  it('a 4K window (from 3200 px) starts at Large, not Extra large; laptops unchanged', async () => {
    const { autoRows, autoSize } = await import('./displayScale');
    expect(autoSize(3840, null, autoRows(true))).toBe('large');
    expect(autoSize(3200, null, autoRows(true))).toBe('large');
    expect(autoSize(3840, null, autoRows(false))).toBe('xlarge');
    expect(autoSize(2560, null, autoRows(true))).toBe('comfortable');
    expect(autoSize(1440, null, autoRows(true))).toBe(autoSize(1440, null, autoRows(false)));
    // a window that was Extra large under the old table re-picks Large when the switch flips
    expect(autoSize(3840, 'xlarge', autoRows(true))).toBe('large');
  });
});
