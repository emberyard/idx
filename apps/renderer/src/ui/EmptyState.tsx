import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string | null | undefined;
  action?: ReactNode;
  tone?: 'neutral' | 'error';
  /** The one-line look, for a small spot (a list inside a card). */
  compact?: boolean;
  /**
   * ticket 1175 (polish X16 / R13): `page` is for a whole pane (an empty column, a preview with no file): centred in its container at about 40% height,
   * a 20 px icon in a 40 px disc, a card title, a muted description of at most 320 px and an optional action. Nothing floats in a corner.
   */
  variant?: 'inline' | 'page';
  /** ticket 1183: `large` is the page variant scaled for a whole screen on a big display (a bigger disc, a section title, a wider line): the first screen of a fresh install is not a corner of a huge field. */
  size?: 'normal' | 'large';
  /** ticket 1183: centre the inline look (a section's empty state in Settings), like the page variant. */
  centered?: boolean;
}
/** ticket 1164: `page` fills a pane; every other use is `compact`. */
export const EMPTY_STATE_VARIANTS = ['page', 'compact'] as const;
export function EmptyState({ icon: Icon, title, description, action, tone = 'neutral', compact = false, variant = 'inline', size = 'normal', centered = false }: EmptyStateProps) {
  const error = tone === 'error';
  const large = size === 'large';
  if (variant === 'page') {
    return (
      <div role={error ? 'alert' : 'status'} data-empty-page data-kit="empty-state" data-variant="page" className="flex min-h-full w-full flex-1 flex-col items-center justify-center px-6 pb-[20%] text-center">
        <div className={cn('flex flex-col items-center', large ? 'w-full max-w-md gap-5' : 'max-w-80 gap-3')}>
          <span aria-hidden className={cn('grid place-items-center rounded-full bg-overlay-hover', large ? 'size-16' : 'size-10')}>
            <Icon className={cn(large ? 'size-8' : 'size-icon-lg', error ? 'text-error-foreground' : 'text-muted-foreground')} />
          </span>
          <div className="flex flex-col items-center gap-1">
            <p className={cn(large ? 'section-title' : 'card-title', 'text-pretty [overflow-wrap:anywhere]', error && 'text-error-foreground')}>{title}</p>
            {description ? <p className={cn(large ? 'text-sm' : 'text-meta', 'text-pretty text-muted-foreground [overflow-wrap:anywhere]')}>{description}</p> : null}
          </div>
          {action}
        </div>
      </div>
    );
  }
  // ticket 962: one quiet mark, one line, one action. The stacked rotated cards were a generic empty illustration.
  return (
    <div role={error ? 'alert' : 'status'} data-kit="empty-state" data-variant="compact" className={cn('flex flex-col', centered ? 'items-center text-center' : 'items-start text-left', compact ? 'gap-1.5 py-2' : 'gap-2 py-4')}>
      <Icon aria-hidden className={cn('size-icon', error ? 'text-error-foreground' : 'text-muted-foreground')} />
      <p className={cn('max-w-md text-sm font-medium [overflow-wrap:anywhere]', error ? 'text-error-foreground' : 'text-foreground')}>{title}</p>
      {description ? <p className="max-w-md text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p> : null}
      {action}
    </div>
  );
}
