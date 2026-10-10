import type { Rect, Size } from '../windows/bounds';

/** Clip a renderer panel rect (CSS px) into window content (DIP), below the top bar. Null = do not show. */
export function clampViewRect(rect: Rect, content: Size, topInset: number, zoom = 1): Rect | null {
  if (![rect.x, rect.y, rect.width, rect.height, zoom].every(Number.isFinite)) return null;
  const x0 = Math.max(0, Math.round(rect.x * zoom));
  const y0 = Math.max(topInset, Math.round(rect.y * zoom));
  const x1 = Math.min(content.width, Math.round((rect.x + rect.width) * zoom));
  const y1 = Math.min(content.height, Math.round((rect.y + rect.height) * zoom));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
