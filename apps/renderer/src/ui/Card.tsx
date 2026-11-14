import type { ComponentPropsWithRef, ReactNode } from 'react';
import { useId } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3 kit): the one card. `plain` is the page's card fill (a hairline in light, none in dark: a fill step is the edge), `raised` the popover fill (a card on a card). ticket 1183: the `alert` rail variant is gone (a coloured rail is not a meaning); a blocking state is a banner, a status is a chip. A card is not interactive: put a `Row` or a `Button` inside it. It is a landmark-free group; when it has a `title` the group is named by it.
 */
export const CARD_VARIANTS = ['plain', 'raised'] as const;
export type CardVariant = (typeof CARD_VARIANTS)[number];
/** Padding per size: md 16, sm 12 (the contract reads the px from the spacing step). */
export const CARD_PADDING = { md: 4, sm: 3 } as const;
const fills: Record<CardVariant, string> = {
  plain: 'bg-card',
  raised: 'bg-popover',
};
const padding = { md: 'p-4', sm: 'p-3' } as const;

export interface CardProps extends Omit<ComponentPropsWithRef<'div'>, 'title'> {
  variant?: CardVariant;
  size?: keyof typeof CARD_PADDING;
  /** False = no padding of its own (a card whose children are full-width rows). */
  padded?: boolean;
  title?: ReactNode;
}
export function Card({ variant = 'plain', size = 'md', padded = true, title, className, children, ...rest }: CardProps) {
  const titleId = useId();
  // A transcript card takes its radius from that utility. The kit radius would sit on top of it.
  const transcript = className?.includes('transcript-card') === true;
  return (
    <div
      role={title ? 'group' : undefined}
      aria-labelledby={title ? titleId : undefined}
      data-kit="card" data-variant={variant} data-size={size}
      className={cn(!transcript && 'rounded-lg', 'border border-border text-foreground', fills[variant], padded && padding[size], className)}
      {...rest}
    >
      {title ? <h3 id={titleId} className="card-title mb-2">{title}</h3> : null}
      {children}
    </div>
  );
}
