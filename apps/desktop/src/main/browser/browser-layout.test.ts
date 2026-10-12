import { describe, expect, it } from 'vitest';
import { nextZoom, tabLayout } from './browser-layout';

describe('tabLayout', () => {
  const area = { x: 100, y: 50, width: 800, height: 600 };
  it('fills the box with no device and no DevTools', () => {
    expect(tabLayout(area, null, null)).toEqual({ page: area, devtools: null, scale: 1 });
  });
  it('a device bigger than the box is scaled down to fit and centred; never scaled up', () => {
    const d = { id: 'desktop', width: 1600, height: 900, dpr: 1, mobile: false, touch: false, rotated: false };
    const l = tabLayout(area, d, null);
    expect(l.scale).toBe(0.5);
    expect(l.page).toEqual({ x: 100, y: 50 + 75, width: 800, height: 450 });
    const small = tabLayout(area, { ...d, width: 400, height: 300 }, null);
    expect(small.scale).toBe(1);
  });
});

describe('nextZoom', () => {
  it('walks Chrome\'s steps and clamps', () => {
    expect(nextZoom(1, 'in')).toBe(1.1);
    expect(nextZoom(1, 'out')).toBe(0.9);
    expect(nextZoom(5, 'in')).toBe(5);
    expect(nextZoom(0.25, 'out')).toBe(0.25);
    expect(nextZoom(3, 'reset')).toBe(1);
  });
});
