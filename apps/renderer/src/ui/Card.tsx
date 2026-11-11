import type { ComponentPropsWithRef, ReactNode } from 'react';
import { useId } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3 kit): the one card. `plain` is the page's card fill with a hairline, `raised` the popover fill (a card on a card), `alert` a plain card with a
 * 3 px rail down the left edge in the tone of what it says (`attn` = waits on you, `danger` = stopped). The rail is a 3 px inset shadow on an overlay that has the card's radius (`accent-rail`),
 * so the corner clips it; it takes no width. A card is not interactive: put a `Row` or a `Button` inside it. It is a landmark-free group; when it has a `title` the group is named by it.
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
const rails: Record<CardTone, string> = { attn: 'text-attn', danger: 'text-danger' };
const padding = { md: 'p-4', sm: 'p-3' } as const;

export interface CardProps extends Omit<ComponentPropsWithRef<'div'>, 'title'> {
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
      className={cn('rounded-lg border border-border text-foreground', fills[variant], variant === 'alert' && 'relative', padded && padding[size], className)}
      {...rest}
    >
      {variant === 'alert' ? <span aria-hidden data-card-rail className={cn('accent-rail pointer-events-none absolute inset-0 rounded-[inherit]', rails[tone])} /> : null}
      {title ? <h3 id={titleId} className="card-title mb-2">{title}</h3> : null}
      {children}
    </div>
  );
}
