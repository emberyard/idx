import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1339: the one hover reveal. Every control that appears when the pointer is over something (row actions, a link's open icon, copy on code
 * and messages, a tab's close, a message's action bar) uses these; the behaviour is the CSS in styles.css ("the one hover reveal"):
 * - `revealGroup()` on what reveals. The control must be INSIDE it (a descendant), so moving onto it never leaves the group.
 * - `<Reveal>` around the control: shown on hover, focus inside, an open menu, or `shown`; shows at once, waits `reveal-leave`, then fades.
 *   Opacity only: it keeps its box (no layout shift) and stays focusable.
 * - `<RevealSlot rest={…}>`: the control takes the place of resting content (an age, a state mark) in one grid cell, so nothing moves.
 * A guard (`ui/revealGuard.test.ts`) fails a hover reveal written any other way (`group-hover:opacity-100`, `opacity-0 … hover:`, `invisible
 * group-hover:visible`, `hidden group-hover:flex`).
 */

/** Props for the element that reveals. `on`: keep its controls shown (the selected row, the latest answer, an open menu). */
export function revealGroup(on?: boolean): Record<`data-${string}`, string | undefined> {
  return { 'data-reveal-group': '', 'data-reveal-on': on ? '' : undefined };
}

export function Reveal({ shown, as: Tag = 'span', className, children, ...rest }: {
  /** Always shown (the latest answer's bar, the tab in front). */
  shown?: boolean | undefined;
  as?: 'span' | 'div';
  className?: string | undefined;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'> & Record<`data-${string}`, string | boolean | undefined>) {
  return <Tag data-reveal="" data-shown={shown ? '' : undefined} className={className} {...rest}>{children}</Tag>;
}

/** The control and the resting content it replaces share one cell: the slot is always as wide as the wider of the two. */
export function RevealSlot({ rest, children, className }: { rest: ReactNode; children: ReactNode; className?: string | undefined }) {
  return (
    <span data-reveal-slot className={cn(className)}>
      <span data-reveal-rest className="inline-flex items-center">{rest}</span>
      <span data-reveal className="inline-flex items-center">{children}</span>
    </span>
  );
}
