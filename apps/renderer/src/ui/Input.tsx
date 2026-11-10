import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1175 (polish R2 / R4 / R5 / R7 / R12): the same height as a Button of its size (md 32, sm 28), the control radius (8), no fill of its own (a hole cut
 * into a card is not a field), a visible edge that firms on hover, the shared 2 px focus ring, content at the disabled opacity.
 */
export function Input({ className, size = 'md', ...rest }: Omit<ComponentProps<'input'>, 'size'> & { size?: 'md' | 'sm' }) {
  return (
    <input
      className={cn(
        'w-full rounded-control border border-field-border bg-transparent px-3 text-sm text-foreground shadow-none transition-quick',
        size === 'sm' ? 'h-input-sm' : 'h-input',
        'placeholder:text-subtle-foreground hover:border-foreground/40 focus-ring',
        'disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity)',
        className,
      )}
      {...rest}
    />
  );
}
