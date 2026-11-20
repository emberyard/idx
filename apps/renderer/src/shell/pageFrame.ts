import { LAYOUT } from '#config';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

/**
 * One width for Inbox, Activity and Projects. `mainWidth` is the width of the main area (the space beside the sidebar),
 * not the window: a window with a wide sidebar or a side panel gets the column its room allows. The widths only grow.
 */
export function pageColumnMax(mainWidth: number): number {
  if (mainWidth >= LAYOUT.pageColumnUltraAt) return LAYOUT.pageColumnUltra;
  if (mainWidth >= LAYOUT.pageColumnFourKAt) return LAYOUT.pageColumnFourK;
  if (mainWidth >= LAYOUT.pageColumnWideAt) return LAYOUT.pageColumnWide;
  return LAYOUT.pageColumnBase;
}

/**
 * The page column's max width, measured from the element that holds it (its parent is the main area). Until measured it
 * uses the base column, so nothing jumps on mount. Attach `ref` to the column element and set `maxWidth` from `max`.
 */
export function usePageColumn<T extends HTMLElement>(): { ref: RefObject<T | null>; max: number } {
  const ref = useRef<T>(null);
  const [main, setMain] = useState<number | null>(null);
  useLayoutEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const apply = (w: number): void => { if (w > 0) setMain(Math.round(w)); };
    apply(host.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect.width;
      apply(box && box > 0 ? box : host.clientWidth);
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, []);
  return { ref, max: main === null ? LAYOUT.pageColumnBase : pageColumnMax(main) };
}
