import { DISPLAY } from '#config';
import { useEffect, useRef } from 'react';
import { preload } from '../host/preload';
import { usePrefs } from '../theme/prefs';
import { newLookOn, useNewLook } from '../look/look';
import { autoRows, type FixedSize, resolveSize, scaleOf, stepSize } from './displayScale';

/** The size this window runs at right now (its own choice, else the global one, Auto resolved from the real width). */
export function currentSize(prev: FixedSize | null = null): FixedSize {
  const { displaySize, displaySizeByWindow } = usePrefs.getState();
  return resolveSize(displaySizeByWindow[preload().windowId], displaySize, window.outerWidth, prev, autoRows(newLookOn()));
}

/** ⌘+ / ⌘-: this window only, one step from what it runs at now. */
export function stepDisplaySize(dir: 1 | -1): FixedSize {
  const next = stepSize(currentSize(), dir);
  const { displaySizeByWindow, update } = usePrefs.getState();
  update({ displaySizeByWindow: { ...displaySizeByWindow, [preload().windowId]: next } });
  return next;
}

/** ⌘⇧0: this window goes back to following the global setting. */
export function resetDisplaySize(): void {
  const { displaySizeByWindow, update } = usePrefs.getState();
  const rest = { ...displaySizeByWindow };
  delete rest[preload().windowId];
  update({ displaySizeByWindow: rest });
}

/**
 * Keeps the window's page zoom equal to its Display size. The pick reads `outerWidth` (the window's own width, which
 * zoom never changes), so applying a zoom cannot feed back into the next pick. After a zoom lands, a `resize` event
 * makes native views (the Browser panel) re-place themselves at the new factor.
 */
export function useDisplaySize(): void {
  const global = usePrefs((p) => p.displaySize);
  const own = usePrefs((p) => p.displaySizeByWindow[preload().windowId]);
  // ticket 670: New look on = Auto picks Large (not Extra large) from 3200 px; a flip re-picks at once.
  const newLook = useNewLook();
  const size = useRef<FixedSize | null>(null);
  const applied = useRef<number | null>(null);
  useEffect(() => {
    const apply = () => {
      const next = resolveSize(own, global, window.outerWidth, size.current, autoRows(newLook));
      size.current = (own ?? global) === 'auto' ? next : null; // stickiness belongs to Auto picks only
      document.documentElement.dataset.displaySize = next;
      const scale = scaleOf(next);
      // ticket 1173: the type steps under 14 px grow at a zoom below 1 so nothing is drawn under 12 px (tokens/css.ts `flooredSize`).
      document.documentElement.style.setProperty('--idx-zoom', String(scale));
      if (applied.current === scale) return;
      applied.current = scale;
      void preload().setDisplayZoom(scale).then(() => window.dispatchEvent(new Event(DISPLAY.settledEvent)));
    };
    apply();
    // A window being dragged fires many resizes: pick on each, and once more when it settles (outerWidth is final then).
    let settle = 0;
    const onResize = () => { apply(); window.clearTimeout(settle); settle = window.setTimeout(apply, DISPLAY.settleMs); };
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); window.clearTimeout(settle); };
  }, [own, global, newLook]);
}
