import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-input w-full rounded-lg border border-field-border bg-background px-2.5 text-sm text-foreground shadow-xs transition-quick',
        'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        'disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100',
        className,
      )}
      {...rest}
    />
  );
}
