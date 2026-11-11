import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1172 meaning map: `attn` amber = waits on you (a count of waiting chats, "Medium risk" while waiting); `danger` red = stop (an error, High risk,
 * Bypass); `ok` green = done; everything else is `neutral` ink (a warning that needs no action is neutral plus a triangle-alert icon and a word;
 * info is ink plus an icon; there is no blue and no second amber).
 * Deprecated names, same look as their target, kept only while files of other lanes still pass them: `warning` = `attn` (the waiting-count badges in
 * sidebar/NeedsYouRail.tsx and sidebar/ProjectRow.tsx), `error` = `danger`, `success` = `ok`.
 */
export type BadgeTone = 'neutral' | 'primary' | 'ok' | 'attn' | 'danger' | 'success' | 'warning' | 'error';
const tones: Record<BadgeTone, string> = {
  neutral: 'bg-overlay-hover text-muted-foreground',
  primary: 'bg-primary/12 text-primary',
  ok: 'bg-ok-surface text-ok-text',
  attn: 'bg-attn-surface text-attn-text',
  danger: 'bg-danger-surface text-danger-text',
  success: 'bg-ok-surface text-ok-text',
  warning: 'bg-attn-surface text-attn-text',
  error: 'bg-danger-surface text-danger-text',
};
/** ticket 1164: the four contract variants; the deprecated tones map onto them (`success` = ok, `warning` = attn, `error` = danger; `primary` has no contract twin). */
export const BADGE_VARIANTS = ['neutral', 'ok', 'attn', 'danger'] as const;
export const BADGE_SIZE_TOKENS = { md: 'badge' } as const;
const canonicalTone: Record<BadgeTone, string> = { neutral: 'neutral', primary: 'primary', ok: 'ok', attn: 'attn', danger: 'danger', success: 'ok', warning: 'attn', error: 'danger' };
export function Badge({ tone = 'neutral', className, children, ...rest }: { tone?: BadgeTone; children: ReactNode } & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>) {
  return <span data-badge data-badge-tone={tone} data-kit="badge" data-variant={canonicalTone[tone]} data-size="md" {...rest} className={cn('inline-flex h-badge items-center rounded-xs px-1.5 text-caption font-medium', tones[tone], className)}>{children}</span>;
}
