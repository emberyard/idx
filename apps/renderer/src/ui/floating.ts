import { layout } from '@idx/tokens';
import { type RefObject, useLayoutEffect, useState } from 'react';

export interface Rect { left: number; top: number; width: number; height: number }
export interface FloatOpts { side: 'top' | 'bottom'; align: 'start' | 'end' | 'center' }

export function placeFloating(
  a: Rect,
  f: { width: number; height: number },
  o: FloatOpts & { viewport: { width: number; height: number } },
): { left: number; top: number; side: 'top' | 'bottom' } {
  const gap = layout.floatOffset;
  const m = layout.viewportMargin;
  const below = a.top + a.height + gap;
  const above = a.top - gap - f.height;
  let side = o.side;
  if (side === 'bottom' && below + f.height > o.viewport.height - m && above >= m) side = 'top';
  if (side === 'top' && above < m && below + f.height <= o.viewport.height - m) side = 'bottom';
  const top = side === 'bottom' ? below : above;
  const raw = o.align === 'start' ? a.left : o.align === 'end' ? a.left + a.width - f.width : a.left + (a.width - f.width) / 2;
  const left = Math.min(Math.max(raw, m), o.viewport.width - m - f.width);
  return { left, top, side };
}

export function useFloating(
  anchor: RefObject<HTMLElement | null>,
  floating: RefObject<HTMLElement | null>,
  open: boolean,
  opts: FloatOpts,
): { left: number; top: number } | null {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const a = anchor.current?.getBoundingClientRect();
      const f = floating.current?.getBoundingClientRect();
      if (!a || !f) return;
      const p = placeFloating(a, f, { ...opts, viewport: { width: window.innerWidth, height: window.innerHeight } });
      setPos({ left: p.left, top: p.top });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [anchor, floating, open, opts.side, opts.align]);
  return pos;
}
