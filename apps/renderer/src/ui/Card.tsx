import type { HTMLAttributes, ReactNode } from 'react';
import { useId } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3 kit): the one card. `plain` is the page's card fill with a hairline, `raised` the popover fill (a card on a card), `alert` a plain card with a
 * 4 px rail down the left edge in the tone of what it says (`attn` = waits on you, `danger` = stopped). The rail is an inset shadow, so it follows the radius and
 * takes no width. A card is not interactive: put a `Row` or a `Button` inside it. It is a landmark-free group; when it has a `title` the group is named by it.
 */
export const CARD_VARIANTS = ['plain', 'raised', 'alert'] as const;
export type CardVariant = (typeof CARD_VARIANTS)[number];
export type CardTone = 'attn' | 'danger';
/** Padding per size: md 16, sm 12 (the contract reads the px from the spacing step). */
export const CARD_PADDING = { md: 4, sm: 3 } as const;
const fills: Record<CardVariant, string> = {
  plain: 'bg-card',
  raised: 'bg-popover',
  alert: 'bg-card',
};
const rails: Record<CardTone, string> = {
  attn: 'shadow-[inset_0.25rem_0_0_0_var(--idx-attn)]',
  danger: 'shadow-[inset_0.25rem_0_0_0_var(--idx-danger)]',
};
const padding = { md: 'p-4', sm: 'p-3' } as const;

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: CardVariant;
  size?: keyof typeof CARD_PADDING;
  /** The rail colour of an `alert` card. */
  tone?: CardTone;
  /** False = no padding of its own (a card whose children are full-width rows). */
  padded?: boolean;
  title?: ReactNode;
}
export function Card({ variant = 'plain', size = 'md', tone = 'attn', padded = true, title, className, children, ...rest }: CardProps) {
  const titleId = useId();
  return (
    <div
      role={title ? 'group' : undefined}
      aria-labelledby={title ? titleId : undefined}
      data-kit="card" data-variant={variant} data-size={size} data-tone={variant === 'alert' ? tone : undefined}
      className={cn('rounded-lg border border-border text-foreground', fills[variant], variant === 'alert' && rails[tone], padded && padding[size], className)}
      {...rest}
    >
      {title ? <h3 id={titleId} className="card-title mb-2">{title}</h3> : null}
      {children}
    </div>
  );
}
