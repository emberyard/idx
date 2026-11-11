import { type ComponentProps, useLayoutEffect, useRef } from 'react';
import { cn } from '../lib/cn';

/**
 * the sheets' message boxes: the same field as `ui/Input` (edge, radius, focus ring) that grows with its text up to `max-h-64`, so the last line is
 * never cut in half at rest (it scrolls like any text box only once the cap is reached).
 */
export function AutoText({ className, value, ...rest }: Omit<ComponentProps<'textarea'>, 'rows'> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea ref={ref} rows={3} value={value}
      className={cn('max-h-64 min-h-16 w-full resize-none rounded-control border border-field-border bg-transparent px-3 py-1.5 text-sm text-foreground transition-quick hover:border-foreground/40 focus-ring', className)} {...rest} />
  );
}
