import { BROWSER } from '@idx/protocol/config';
import type { DeviceMode, DevToolsMode } from '../../shared/bridge';
import type { Rect } from '../windows/bounds';

export interface TabLayout {
  /** Where the page's native view sits. */
  page: Rect;
  /** Docked DevTools, when shown. */
  devtools: Rect | null;
  /** Device mode: the page renders at the device's CSS size, scaled by this to fit (1 = actual size). */
  scale: number;
}

/**
 * IDX-65: how a tab fills its panel box. Docked DevTools take the bottom share; in device mode the page is the device's
 * viewport, centred in what is left and scaled down (never up) to fit, like Chrome's device toolbar at "Auto" zoom.
 */
export function tabLayout(area: Rect, device: DeviceMode | null, devtools: DevToolsMode | null): TabLayout {
  let pageArea = area;
  let dt: Rect | null = null;
  if (devtools === 'bottom' && area.height > 0) {
    const h = Math.round(area.height * BROWSER.devtoolsDockShare);
    pageArea = { ...area, height: area.height - h };
    dt = { x: area.x, y: area.y + area.height - h, width: area.width, height: h };
  }
  if (!device) return { page: pageArea, devtools: dt, scale: 1 };
  const scale = Math.min(1, pageArea.width / device.width, pageArea.height / device.height);
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const width = Math.max(1, Math.round(device.width * s));
  const height = Math.max(1, Math.round(device.height * s));
  return {
    page: { x: pageArea.x + Math.round((pageArea.width - width) / 2), y: pageArea.y + Math.round((pageArea.height - height) / 2), width, height },
    devtools: dt,
    scale: s,
  };
}

/** The next zoom step in a direction (Chrome's steps); 'reset' = 1. */
export function nextZoom(current: number, dir: 'in' | 'out' | 'reset'): number {
  const steps = BROWSER.zoomSteps;
  if (dir === 'reset') return 1;
  if (dir === 'in') return steps.find((z) => z > current + 1e-6) ?? steps[steps.length - 1]!;
  return [...steps].reverse().find((z) => z < current - 1e-6) ?? steps[0]!;
}
