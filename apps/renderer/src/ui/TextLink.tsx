import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3, lane K3): the one inline text action. A button that reads as a link inside a sentence or under a row ("Use these", "Sign in", a disclosure
 * "Show more"): the text's own size and line (a 28 px hit area, with the extra height pulled back out of the line so a sentence does not grow), an underline that is quiet at rest and ink on hover, the shared 2 px focus ring. `muted` (default) is secondary ink,
 * `inherit` takes the surrounding text colour. Never a kit Button: a Button is a 24-32 px control with a box; this one has none, so it sits inside a line of text.
 * `aria-expanded` / `aria-controls` pass through, so it is also the disclosure toggle of a "more" section.
 */
export const TEXT_LINK_VARIANTS = ['inline'] as const;
export type TextLinkTone = 'muted' | 'inherit';
const tones: Record<TextLinkTone, string> = { muted: 'text-muted-foreground hover:text-foreground', inherit: 'text-inherit' };
export function TextLink({ tone = 'muted', className, type = 'button', children, ...rest }: ComponentProps<'button'> & { tone?: TextLinkTone }) {
  return (
    <button type={type} data-kit="text-link" data-variant="inline" data-tone={tone} {...rest}
      className={cn('inline-flex min-h-control-xs -my-1 cursor-pointer items-center rounded-sm bg-transparent p-0 text-left font-[inherit] underline decoration-muted-foreground/50 underline-offset-2 transition-quick focus-ring hover:decoration-foreground disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity)', tones[tone], className)}>
      {children}
    </button>
  );
}
