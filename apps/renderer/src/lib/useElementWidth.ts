import { type RefObject, useEffect, useState } from 'react';

/**
 * Live content-box width of an element via ResizeObserver; `null` until the first measurement,
 * so callers treat "unknown" as roomy and nothing flickers away on mount.
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width;
      if (w !== undefined && w > 0) setWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** True when the element is measured and narrower than `min`. */
export function useNarrowerThan(ref: RefObject<HTMLElement | null>, min: number): boolean {
  const w = useElementWidth(ref);
  return w !== null && w < min;
}
