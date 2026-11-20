import { useLayoutEffect, useRef } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 651: the ONE loader. A faint full track with a short arc on it, in the quiet ink (never amber: amber is only for "needs you"; 70% of `foreground`).
 * The track is what makes it read as "in progress" at 12 px (the status-glyph size, ticket 1175); an open ring without one looked like a refresh arrow or a half-drawn
 * circle, and when it stepped (a sixth of a turn, then a third-of-a-second hold) or stood still it read as stuck.
 *
 *   moving (default)  one smooth, linear turn per `--idx-motion-loader-period`; compositor-only (transform), no main-thread work.
 *   still             a list row (ticket 630: no spinning in lists): the same mark, not turning, breathing slowly (opacity).
 *   reduced motion    every loader breathes instead of turning (styles.css `[data-loader-mark]`), so it never freezes into an arc.
 *   quiet             ticket 942: the work is not visibly going on (its CLI is not running, or it has said nothing for a while): the same
 *                     mark, faint and not moving at all, also under reduced motion. Motion promises "something is happening now".
 *
 * Every moving loader is phase-locked to the document clock (startTime 0): two loaders on screen turn together, and a re-render or a
 * remount continues the turn where it was instead of jumping back to the top.
 */
/** ticket 1164: one variant (the ring); `still` / `quiet` are modes of it. The inline size is `size.icon-status` (12), the default `size.icon` is the wrapper's. */
export const LOADER_VARIANTS = ['spinner'] as const;
export const LOADER_SIZE_TOKENS = { sm: 'icon-status', md: 'icon' } as const;
export function Loader({ still = false, quiet = false, className, strokeWidth = 2 }: { still?: boolean; quiet?: boolean; className?: string | undefined; /** Sidebar working rows use the 1.5 px interface stroke. */ strokeWidth?: number | undefined }) {
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    for (const a of ref.current?.getAnimations?.() ?? []) {
      try { a.startTime = 0; } catch { /* an animation without a timeline: nothing to align */ }
    }
  }, [still, quiet]);
  return (
    <svg ref={ref} aria-hidden data-kit="loader" data-variant="spinner" viewBox="0 0 16 16" fill="none" data-loader-mark={quiet ? 'quiet' : still ? 'still' : 'moving'}
      className={cn('size-icon-status shrink-0 text-foreground/70', quiet ? 'opacity-(--idx-effect-disabled-opacity)' : still ? '' : 'animate-loader', className)}>
      <circle cx="8" cy="8" r="6.75" stroke="currentColor" strokeWidth={strokeWidth ?? 2} strokeOpacity="0.3" />
      <path d="M8 1.25a6.75 6.75 0 0 1 6.75 6.75" stroke="currentColor" strokeWidth={strokeWidth ?? 2} strokeLinecap="round" />
    </svg>
  );
}
