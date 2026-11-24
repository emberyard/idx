import { forwardRef, type ComponentProps } from 'react';
import { cn } from '../lib/cn';
import { FIELD_HOVER } from './fieldHover';

/** ticket 1164: the contract's size tokens (`size.input` 32, `size.input-sm` 28) and variants (the search variant is `SearchField`). */
export const INPUT_SIZE_TOKENS = { md: 'input', sm: 'input-sm' } as const;
export const INPUT_VARIANTS = ['text'] as const;

/**
 * ticket 1175 (polish R2 / R4 / R5 / R7 / R12): the same height as a Button of its size (md 32, sm 28), the control radius (8), no fill of its own (a hole cut
 * into a card is not a field), a visible edge that firms on hover, the shared 2 px focus ring, content at the disabled opacity.
 */
export const Input = forwardRef<HTMLInputElement, Omit<ComponentProps<'input'>, 'size'> & { size?: 'md' | 'sm' }>(function Input({ className, size = 'md', ...rest }, ref) {
  return (
    <input
      ref={ref}
      data-kit="input" data-variant="text" data-size={size}
      className={cn(
        'w-full rounded-md border border-field-border bg-transparent px-3 text-sm text-foreground shadow-none transition-quick',
        size === 'sm' ? 'min-h-input-sm' : 'min-h-input',
        'placeholder:text-subtle-foreground focus-ring aria-invalid:border-danger-text',
        FIELD_HOVER,
        'disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity)',
        className,
      )}
      {...rest}
    />
  );
});
