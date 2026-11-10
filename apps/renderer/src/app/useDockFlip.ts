import { ease, motion } from '@idx/tokens';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

const canAnimate = (): boolean => typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Polish A + ticket 1177 (1b-25): the composer docking (Home or an empty chat → its transcript) and undocking. The layout changes at once and the
 * composer is moved back to where it was with a transform and slides into place (FLIP): slow 240, drawer ease, opacity untouched. Transforms
 * are never layout shifts, and nothing else moves with it.
 *
 * The distance is measured, not guessed: `gap` is the composer's distance from the column's bottom edge, kept current by a ResizeObserver
 * (callbacks run after layout, so reading rects there costs nothing). The first/last positions are then `gap` before the change and now.
 * (The old distance was only the free space under the box, which missed the offer / suggestions that sat below it on the New chat page.)
 * Reduced motion = no slide.
 */
export function useDockFlip(target: RefObject<HTMLElement | null>, below: RefObject<HTMLElement | null>, centred: boolean): void {
  const gap = useRef(0);
  useEffect(() => {
    const el = target.current;
    const column = el?.parentElement;
    if (!el || !column || typeof ResizeObserver === 'undefined') return;
    const read = () => { gap.current = column.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom; };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(column); ro.observe(el);
    if (below.current) ro.observe(below.current);
    return () => ro.disconnect();
  }, [target, below]);
  const was = useRef(centred);
  useLayoutEffect(() => {
    if (was.current === centred) return;
    was.current = centred;
    const el = target.current;
    const column = el?.parentElement;
    if (!el || !column || !canAnimate()) return;
    // Where the composer was (`gap` from the bottom) minus where it is now: the transform that puts it back.
    const dy = column.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom - gap.current;
    if (Math.abs(dy) < 1) return;
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: Number.parseFloat(motion.slow), easing: ease.drawer });
  }, [centred, target]);
}

/**
 * ticket 1177 (1b-25): keeps a block mounted for `motion.exit` after `show` turns false, so it can fade out (ease-in) instead of vanishing.
 * `top` is where it last sat in the column (kept by a ResizeObserver), so a leaving block can be pinned there and stop taking part in the layout.
 * Without animation support (reduced motion, tests) it unmounts at once.
 */
export function useExitHold(show: boolean, node: RefObject<HTMLElement | null>): { mounted: boolean; leaving: boolean; top: number } {
  const [held, setHeld] = useState(false);
  const top = useRef(0);
  const prev = useRef(show);
  // Set during render so the leaving block is pinned in the very commit that stops showing it (never one frame in the flow).
  if (prev.current && !show && !held && canAnimate()) setHeld(true);
  if (show && held) setHeld(false);
  prev.current = show;
  const mounted = show || held;
  useEffect(() => {
    const el = node.current;
    if (!mounted || show === false || !el || typeof ResizeObserver === 'undefined') return;
    const read = () => { top.current = el.offsetTop; };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [mounted, show, node]);
  useEffect(() => {
    if (!held) return;
    const t = window.setTimeout(() => setHeld(false), Number.parseFloat(motion.exit));
    return () => window.clearTimeout(t);
  }, [held]);
  return { mounted, leaving: !show && held, top: top.current };
}
