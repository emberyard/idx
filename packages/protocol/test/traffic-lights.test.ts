import { describe, expect, it } from 'vitest';
import { DISPLAY } from '../src/config.js';
import { TRAFFIC_LIGHTS, trafficGeometry } from '../src/config-desktop.js';

describe('trafficGeometry (ticket 1576)', () => {
  const sizes = Object.entries(DISPLAY.scale);
  it('leaves the buttons plus the standard gap clear at every Display size, in points', () => {
    for (const [, z] of sizes) {
      const g = trafficGeometry(z);
      const clearPt = g.insetCss * z;
      expect(clearPt).toBeGreaterThanOrEqual(TRAFFIC_LIGHTS.x + TRAFFIC_LIGHTS.width + TRAFFIC_LIGHTS.gapAfter);
      expect(clearPt).toBeLessThan(TRAFFIC_LIGHTS.x + TRAFFIC_LIGHTS.width + TRAFFIC_LIGHTS.gapAfter + z); // no more than one extra CSS px
    }
  });
  it('puts the buttons\' centre on the row centre within half a point at every Display size', () => {
    for (const [, z] of sizes) {
      const g = trafficGeometry(z);
      expect(Math.abs(g.position.y + TRAFFIC_LIGHTS.height / 2 - g.centerPt)).toBeLessThanOrEqual(0.5);
      expect(g.centerPt).toBeCloseTo((TRAFFIC_LIGHTS.rowTopCssPx + TRAFFIC_LIGHTS.rowCssPx / 2) * z, 6);
    }
  });
  it('full screen reserves nothing', () => {
    for (const [, z] of sizes) expect(trafficGeometry(z, true).insetCss).toBe(0);
  });
  it('a bad zoom reads as 1', () => {
    expect(trafficGeometry(0)).toEqual(trafficGeometry(1));
    expect(trafficGeometry(Number.NaN)).toEqual(trafficGeometry(1));
  });
});
