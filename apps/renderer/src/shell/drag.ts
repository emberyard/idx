export const PROJECT_MIME = 'application/x-idx-project';

export function classifyDragEnd(
  e: { dropEffect: string; screenX: number; screenY: number },
  win: { x: number; y: number; width: number; height: number },
): 'new-window' | 'none' {
  if (e.dropEffect !== 'none') return 'none';
  const inside = e.screenX >= win.x && e.screenX <= win.x + win.width && e.screenY >= win.y && e.screenY <= win.y + win.height;
  return inside ? 'none' : 'new-window';
}

export function indexFromPointer(clientX: number, rects: readonly { left: number; width: number }[]): number {
  const i = rects.findIndex((r) => clientX < r.left + r.width / 2);
  return i === -1 ? rects.length : i;
}
