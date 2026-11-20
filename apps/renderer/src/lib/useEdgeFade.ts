import { type RefObject, useCallback, useEffect, useState } from 'react';

export type EdgeFade = 'none' | 'start' | 'end' | 'both';

/** Which ends of a scroller hold more content (for `edge-fade` / `edge-fade-y` via `data-fade`). */
export function edgeFadeOf(pos: number, view: number, total: number): EdgeFade {
  const start = pos > 1;
  const end = pos + view < total - 1;
  return start && end ? 'both' : start ? 'start' : end ? 'end' : 'none';
}

/** Tracks a vertical scroller's fade state on scroll and resize. Returns the `data-fade` value. `active` rebinds when the element mounts later. */
export function useEdgeFadeY(ref: RefObject<HTMLElement | null>, active = true): { fade: EdgeFade; onScroll: () => void } {
  const [fade, setFade] = useState<EdgeFade>('none');
  const onScroll = useCallback(() => {
    const el = ref.current;
    if (el) setFade(edgeFadeOf(el.scrollTop, el.clientHeight, el.scrollHeight));
  }, [ref]);
  useEffect(() => {
    if (!active) return undefined;
    const el = ref.current;
    onScroll();
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [ref, onScroll, active]);
  return { fade, onScroll };
}
