import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1175 (polish O3): the one footer of a dialog. Buttons sit at the end, 8 apart, the primary action rightmost with Cancel to its left; 16 inside
 * on every side (the dialog's text gutter), no rule above it. Dialogs used to build this row by hand with a different gap, alignment and rule each.
 */
export const DIALOG_FOOTER_VARIANTS = ['default'] as const;
export function DialogFooter({ className, ...rest }: ComponentProps<'div'>) {
  return <div data-dialog-footer data-kit="dialog-footer" data-variant="default" className={cn('flex items-center justify-end gap-2 p-4', className)} {...rest} />;
}
