import { radius, shadow, size, text } from '@idx/tokens';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * Class joiner that resolves conflicts: the LAST class of a group wins (`text-muted-foreground` then
 * `text-error-foreground` → only the error colour), instead of leaving it to stylesheet order.
 * The token scales are registered so `h-control-sm` vs `h-full`, `text-2xs` vs `text-xs` etc. merge too.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: Object.keys(size).filter((k) => k !== 'spacing'),
      text: Object.keys(text),
      radius: Object.keys(radius),
      shadow: Object.keys(shadow.dark),
    },
  },
});

export const cn = (...c: (string | false | null | undefined)[]): string => twMerge(c);
