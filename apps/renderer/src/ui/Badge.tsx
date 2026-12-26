import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1172 meaning map: `attn` amber = waits on you (a count of waiting chats, "Medium risk" while waiting); `danger` red = stop (an error, High risk,
 * Bypass); `ok` green = done; everything else is `neutral` ink (a warning that needs no action is neutral plus a triangle-alert icon and a word;
 * info is ink plus an icon; there is no blue and no second amber).
 * Deprecated names, same look as their target, kept only while files of other lanes still pass them: `warning` = `attn` (the waiting-count badges in
 * sidebar/NeedsYouRail.tsx and sidebar/ProjectRow.tsx), `error` = `danger`, `success` = `ok`.
 */
export type BadgeTone = 'neutral' | 'ok' | 'attn' | 'danger' | 'success' | 'warning' | 'error';
const tones: Record<BadgeTone, string> = {
  neutral: 'bg-overlay-hover text-muted-foreground',
  ok: 'bg-ok-surface text-ok-text',
  attn: 'bg-attn-surface text-attn-text',
  danger: 'bg-danger-surface text-danger-text',
  success: 'bg-ok-surface text-ok-text',
  warning: 'bg-attn-surface text-attn-text',
  error: 'bg-danger-surface text-danger-text',
};
/** ticket 1164: the four contract variants; the deprecated tones map onto them (`success` = ok, `warning` = attn, `error` = danger). */
export const BADGE_VARIANTS = ['neutral', 'ok', 'attn', 'danger'] as const;
export const BADGE_SIZE_TOKENS = { md: 'badge' } as const;
const canonicalTone: Record<BadgeTone, string> = { neutral: 'neutral', ok: 'ok', attn: 'attn', danger: 'danger', success: 'ok', warning: 'attn', error: 'danger' };
/** `outline`: a word in a hairline box, no fill ("Recommended" on a question's option). */
export function Badge({ tone = 'neutral', outline = false, className, children, ...rest }: { tone?: BadgeTone; outline?: boolean; children: ReactNode } & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>) {
  return <span data-badge data-badge-tone={tone} data-kit="badge" data-variant={canonicalTone[tone]} data-size="md" {...rest} className={cn('inline-flex h-badge items-center rounded-sm px-1.5 text-caption font-medium', tones[tone], outline && 'request-kind border border-border bg-transparent text-muted-foreground', className)}>{children}</span>;
}
