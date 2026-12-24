import { ease, motion } from '@idx/tokens';
import { Component, type RefObject, useEffect, useRef, useState } from 'react';

const canAnimate = (): boolean => typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Polish A + ticket 1177 (1b-25): the composer docking (Home or an empty chat → its transcript) and undocking. The layout changes at once and the
 * composer is moved back to where it was with a transform and slides into place (FLIP): slow 240, drawer ease, opacity untouched. Transforms
 * are never layout shifts, and nothing else moves with it. Reduced motion = no slide.
 *
 * ticket 1182: "First" is read in the very commit that moves the box, before React changes the DOM (getSnapshotBeforeUpdate), and "last" right
 * after (componentDidUpdate, before paint). The old hook kept the first position from a ResizeObserver on the column, the box and the space
 * under it; on the New chat page the box can move with none of those changing size (the space under it already 0 behind the suggestions),
 * and a reading taken mid-slide included the slide's transform, so the dock started up to 260 px from where the box really was and jumped
 * there in one frame. Positions are layout positions (offsetTop ignores transforms) plus where a running slide has the box, so a slide
 * that is still running when the place changes again continues from where it is.
 */
export class DockFlip extends Component<{ target: RefObject<HTMLElement | null>; centred: boolean }> {
  private slide: Animation | null = null;

  override getSnapshotBeforeUpdate(prev: Readonly<{ centred: boolean }>): Spot | null {
    const el = this.props.target.current;
    const column = el?.parentElement;
    if (prev.centred === this.props.centred || !el || !column || !canAnimate()) return null;
    const slid = slidOffset(el);
    return { gap: layoutGap(el, column) - slid.y, x: boxCentre(el) };
  }

  override componentDidUpdate(_prev: unknown, _state: unknown, before: Spot | null): void {
    const el = this.props.target.current;
    const column = el?.parentElement;
    if (before === null || before === undefined || !el || !column) return;
    // Where the composer was (its distance from the column's bottom, as seen) minus where it is now: the transform that puts it back.
    const dy = layoutGap(el, column) - before.gap;
    this.slide?.cancel();
    this.slide = null;
    // ticket 1899: the column also moves over for the At a glance card, so the box slides sideways in the same motion.
    const dx = before.x - boxCentre(el);
    if (Math.abs(dy) < 1 && Math.abs(dx) < 1) return;
    this.slide = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: Number.parseFloat(motion.slow), easing: ease.drawer });
  }

  override render(): null { return null; }
}

/** Where the box was seen: its distance from the column's bottom, and the middle of its reading column. */
interface Spot { gap: number; x: number }

/** The middle of the reading column inside the slot, as seen (the slot is as wide as the chat; its padding makes room for the card). */
function boxCentre(el: HTMLElement): number {
  const r = (el.firstElementChild ?? el).getBoundingClientRect();
  return r.left + r.width / 2;
}

/** The box's distance from the column's bottom edge in the layout (no transform). */
function layoutGap(el: HTMLElement, column: HTMLElement): number {
  if (el.offsetParent === column) return column.clientHeight - el.offsetTop - el.offsetHeight;
  return column.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom + slidOffset(el).y;
}

/** How far a running slide has the box from its layout place right now (0 when none runs). */
function slidOffset(el: HTMLElement): { x: number; y: number } {
  const t = getComputedStyle(el).transform;
  if (!t || t === 'none' || typeof DOMMatrixReadOnly === 'undefined') return { x: 0, y: 0 };
  const m = new DOMMatrixReadOnly(t);
  return { x: m.m41, y: m.m42 };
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
