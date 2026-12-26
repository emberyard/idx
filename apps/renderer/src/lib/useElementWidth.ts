import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * Live content-box width of an element via ResizeObserver; `null` until the first measurement,
 * so callers treat "unknown" as roomy and nothing flickers away on mount.
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  // The element can appear or be replaced after the first render (a header moving into the top bar): follow the one that is there now.
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { if (ref.current !== el) setEl(ref.current); });
  useLayoutEffect(() => {
    if (!el) return;
    // A hidden window often never delivers ResizeObserver entries. The laid-out width is already on the element.
    const apply = (w: number): void => { if (w > 0) setWidth(Math.round(w)); };
    apply(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const box = entries?.[0]?.contentRect.width;
      apply(box && box > 0 ? box : el.clientWidth);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return width;
}

/** True when the element is measured and narrower than `min`. */
export function useNarrowerThan(ref: RefObject<HTMLElement | null>, min: number): boolean {
  const w = useElementWidth(ref);
  return w !== null && w < min;
}
