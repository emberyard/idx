import { RENDERER } from '#config';
import { useEffect, useState } from 'react';

/**
 * ticket 61 motion: how long a leaving layer stays mounted for its exit animation. Read from the `--idx-motion-exit`
 * token at the moment of closing, so the CSS is the single source; 0 (unmount at once) under prefers-reduced-motion
 * or when the stylesheet is absent (tests). `panel` (220, ticket 1259) is for a surface that slides out beside a moving column (the sidebar, the panel).
 */
export function exitMs(token: 'exit' | 'base' | 'panel' = 'exit'): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0; // a timer firing after the window is gone
  // ticket 1181: reduced motion keeps the fade (the CSS holds travel at 0 and shortens every duration to `fast`), so a layer still never pops out.
  const v = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--idx-motion-${token}`));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Keeps a closing layer mounted for its exit animation. `closing` is true while it plays: render the layer with
 * `data-closing` (its exit class) and stop it taking input. With no exit time the layer unmounts in the same render.
 */
export function usePresence(open: boolean, token: 'exit' | 'base' | 'panel' = 'exit'): { mounted: boolean; closing: boolean } {
  const [shown, setShown] = useState(open);
  // Render-phase updates of own state (React re-renders before committing): no frame where the layer blinks out.
  if (open && !shown) setShown(true);
  const closing = !open && shown;
  if (closing && exitMs(token) <= 0) setShown(false);
  useEffect(() => {
    if (!closing) return;
    const t = window.setTimeout(() => setShown(false), exitMs(token));
    return () => window.clearTimeout(t);
  }, [closing, token]);
  return { mounted: open || shown, closing };
}

/**
 * Surfaces that open on a user action (the right panel, the drawer, the sidebar) play their enter motion only when
 * they appear after the window has settled, never on the first paint or a restore: nothing slides in at launch.
 */
const gate = { settled: false, quiet: 0 };
export function markMotionSettled(): void { gate.settled = true; }
/** True for a moment after quietEnterMotion(): a layout change in this window is a re-mount, not something the person just did. */
export function motionIsQuiet(): boolean { return performance.now() - gate.quiet <= RENDERER.motionQuietMs; }
/**
 * A re-mount that is not an opening (Settings ▸ back swaps the sidebar and chat column; the window crossing the
 * wide breakpoint re-parents the sidebar) must not replay enter motion. Call during the render that causes it:
 * surfaces mounting in the same commit stay still.
 */
export function quietEnterMotion(): void { gate.quiet = performance.now(); }
/** Fixed at mount: the class never changes afterwards, so a re-render can't restart or cut the animation. */
export function useEnterMotion(className: string): string | undefined {
  const [cls] = useState(() => (gate.settled && performance.now() - gate.quiet > RENDERER.motionQuietMs ? className : undefined));
  return cls;
}
/** Calls quietEnterMotion() in the render where `value` changes (not on the first render). */
export function useQuietOnChange(value: unknown): void {
  const [prev, setPrev] = useState(value);
  if (!Object.is(prev, value)) { quietEnterMotion(); setPrev(value); }
}
