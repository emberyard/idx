import { type ComponentProps, useLayoutEffect, useRef } from 'react';
import { Textarea } from '../ui/Textarea';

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
    <Textarea ref={ref} rows={3} value={value} style={{ maxHeight: '16rem' }} className={className} {...rest} />
  );
}
