import { WINDOW_PLACE } from '@idx/protocol/config';
import { WINDOW_MIN_GRAB_PX } from '@idx/protocol/config-desktop';
export interface Rect { x: number; y: number; width: number; height: number }
export interface Size { width: number; height: number }

const MIN_GRAB_WIDTH_PX = WINDOW_PLACE.minOnScreenPx;
const MIN_GRAB_HEIGHT_PX = WINDOW_MIN_GRAB_PX.height;

export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

export function contains(r: Rect, p: { x: number; y: number }): boolean {
  return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}

export function centeredBounds(size: Size, area: Rect): Rect {
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

/**
 * First-launch / new-window size (IDX-18): `fraction` of the display's work area, centred, never under `min`
 * (and never over the work area). A 1440×900 screen gets 1152×720; a 3440×1440 one gets 2752×1152.
 */
export function defaultWindowBounds(area: Rect, min: Size, fraction: number): Rect {
  return centeredBounds({
    width: Math.round(Math.max(min.width, area.width * fraction)),
    height: Math.round(Math.max(min.height, area.height * fraction)),
  }, area);
}

/** Keep a window's title bar grabbable on some display; otherwise recentre it on the primary. */
export function clampWindowBounds(bounds: Rect, workAreas: readonly Rect[], min: Size, topBarPx: number): Rect {
  const primary = workAreas[0];
  if (!primary) return { ...bounds };
  const fit = (area: Rect): Size => ({
    width: Math.round(Math.min(Math.max(bounds.width, min.width), area.width)),
    height: Math.round(Math.min(Math.max(bounds.height, min.height), area.height)),
  });
  const grab: Rect = { x: bounds.x, y: bounds.y, width: bounds.width, height: topBarPx };
  const home = workAreas.find((area) => {
    const i = intersect(grab, area);
    return i !== null && i.width >= MIN_GRAB_WIDTH_PX && i.height >= MIN_GRAB_HEIGHT_PX;
  });
  if (!home) return centeredBounds(fit(primary), primary);
  const size = fit(home);
  return {
    x: Math.round(Math.min(Math.max(bounds.x, home.x), home.x + home.width - size.width)),
    y: Math.round(Math.min(Math.max(bounds.y, home.y), home.y + home.height - size.height)),
    ...size,
  };
}

export interface DisplayArea { id: number; area: Rect }

/** Where a saved window sat on its display (ticket 719). Absent fields mean "no display was recorded". */
export interface SavedDisplay { id?: number | null; originX?: number; originY?: number }

/**
 * Puts a saved window back on the display it was on. If that display moved, the window moves with it.
 * If that display is gone, or the window would sit off every display, it is pulled onto one that is there.
 */
export function recallBounds(bounds: Rect, saved: SavedDisplay | undefined, displays: readonly DisplayArea[], min: Size, topBarPx: number): Rect {
  let next = { ...bounds };
  if (saved?.id != null && typeof saved.originX === 'number' && typeof saved.originY === 'number') {
    const home = displays.find((d) => d.id === saved.id);
    if (home) next = { ...next, x: next.x + (home.area.x - saved.originX), y: next.y + (home.area.y - saved.originY) };
  }
  return clampWindowBounds(next, displays.map((d) => d.area), min, topBarPx);
}
