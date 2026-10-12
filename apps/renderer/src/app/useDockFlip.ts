import { ease, motion } from '@idx/tokens';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Polish A: the composer docking (Home or an empty chat → its transcript) and undocking used to animate `flex-grow`,
 * i.e. a real layout change every frame: the composer and everything around it shifted for the whole motion (layout
 * shift on every first message and every Go Home). The layout now changes at once, and the composer is moved back to
 * where it was with a transform and slides into place (FLIP), with the same motion tokens. Transforms are never
 * layout shifts. Reduced motion = no slide.
 */
export function useDockFlip(target: RefObject<HTMLElement | null>, below: RefObject<HTMLElement | null>, centred: boolean): void {
  /** The free space under the centred composer, kept current without forcing layout (ResizeObserver). */
  const belowHeight = useRef(0);
  useEffect(() => {
    const el = below.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => { const e = entries[0]; if (e) belowHeight.current = e.contentRect.height; });
    ro.observe(el);
    return () => ro.disconnect();
  }, [below]);
  const was = useRef(centred);
  useLayoutEffect(() => {
    if (was.current === centred) return;
    const fromCentre = was.current;
    was.current = centred;
    const el = target.current;
    if (!el || typeof el.animate !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // Docking: the composer dropped by the space that was under it. Undocking: it rose by the space now under it.
    const dy = fromCentre ? -belowHeight.current : (below.current?.getBoundingClientRect().height ?? 0);
    if (Math.abs(dy) < 1) return;
    // The same tokens the old flex-grow transition used (motion.base, ease.drawer).
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: Number.parseFloat(motion.base), easing: ease.drawer });
  }, [centred, target, below]);
}
