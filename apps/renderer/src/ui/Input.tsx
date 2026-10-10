import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-input w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground shadow-xs transition-quick',
        'placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/24',
        'disabled:opacity-(--idx-effect-disabled-opacity)',
        className,
      )}
      {...rest}
    />
  );
}
