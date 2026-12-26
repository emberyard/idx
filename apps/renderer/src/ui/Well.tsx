import type { ComponentPropsWithRef, ElementType } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1803: the one code and output well. Radius lg, the well fill and the well hairline, the code type; padding 12 (`p-3`) unless
 * `flush` (the caller lays out rows that bring their own inset: a command's step list, a diff). Every command, output and preview well in the
 * thread, the Details panel and Settings is this, not a hand-written mix of radius, padding, border and fill. Text colour is a class on the call
 * (an error output passes `text-error-foreground`; the later class wins).
 */
export const WELL_PADDING = 'p-3';
type WellProps<T extends ElementType> = { as?: T; flush?: boolean } & Omit<ComponentPropsWithRef<T>, 'as'>;
export function Well<T extends ElementType = 'div'>({ as, flush = false, className, ...rest }: WellProps<T>) {
  const Tag = (as ?? 'div') as ElementType;
  return <Tag data-kit="well" className={cn('rounded-lg border border-well-border bg-well type-code text-well-foreground', !flush && WELL_PADDING, className)} {...rest} />;
}
