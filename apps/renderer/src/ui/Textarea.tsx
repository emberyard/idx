import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';
import { FIELD_HOVER } from './fieldHover';

/**
 * ticket 1164 (wave 3 kit): a multi-line field. Two lines high at least, then it grows with its text (`field-sizing: content`); Enter inserts a newline (the send
 * keys belong to the message box, which is its own control). `code` is the mono variant on the code well. Same edge, radius, ring and disabled opacity as `Input`.
 */
export const TEXTAREA_VARIANTS = ['plain', 'code'] as const;
export type TextareaVariant = (typeof TEXTAREA_VARIANTS)[number];
/** The least height, in spacing steps of 4: 14 steps = 56 (two lines and the padding). */
export const TEXTAREA_MIN_STEPS = 7 * 2;
const variants: Record<TextareaVariant, string> = {
  plain: `border-field-border bg-transparent text-foreground type-ui ${FIELD_HOVER}`,
  code: 'border-well-border bg-well text-well-foreground type-code hover:border-well-muted',
};
export function Textarea({ variant = 'plain', className, rows = 2, ...rest }: Omit<ComponentProps<'textarea'>, 'size'> & { variant?: TextareaVariant }) {
  return (
    <textarea
      rows={rows} data-kit="textarea" data-variant={variant} data-size="md"
      className={cn('min-h-14 w-full resize-none rounded-md border px-3 py-2 transition-quick [field-sizing:content] placeholder:text-subtle-foreground focus-ring aria-invalid:border-danger-text disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity)', variants[variant], className)}
      {...rest}
    />
  );
}
