import { BellRing, Info, X } from 'lucide-react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { IconButton } from './Button';
import { ErrorIcon, WarnIcon } from './icons';

/**
 * ticket 1164 (wave 3 kit) + ticket 1172 meaning map: a note in the flow. `info` and `warning` are ink plus an icon (no blue, no second amber: a warning that needs
 * no action is the triangle-alert outline in ink), `error` is `danger-surface` / `danger-text`, `action` waits on the person (amber icon). One primary action at
 * most; a dismissible notice has an icon button named by `dismissLabel`. `inline` sits in a column, `bar` runs full width under a header. Errors are announced
 * (`role="alert"`), everything else is a polite status.
 */
export const NOTICE_VARIANTS = ['info', 'warning', 'error', 'action'] as const;
export type NoticeVariant = (typeof NOTICE_VARIANTS)[number];
/** The least height of a notice, in spacing steps of 4 (10 steps = 40: an icon and one line with its padding). */
export const NOTICE_MIN_STEPS = 5 * 2;
const icons = { info: Info, warning: WarnIcon, error: ErrorIcon, action: BellRing } as const;
const tone: Record<NoticeVariant, string> = {
  info: 'border-border bg-card text-foreground',
  warning: 'border-border bg-card text-foreground',
  error: 'border-transparent bg-danger-surface text-danger-text',
  action: 'border-border bg-card text-foreground',
};
const glyph: Record<NoticeVariant, string> = { info: 'text-muted-foreground', warning: 'text-muted-foreground', error: 'text-danger-text', action: 'text-attn-text' };

export interface NoticeProps extends Omit<ComponentPropsWithoutRef<'div'>, 'title' | 'children' | 'className' | 'role'> {
  variant?: NoticeVariant;
  layout?: 'inline' | 'bar';
  title?: string;
  children: ReactNode;
  /** At most one primary action (a Button). */
  action?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}
export function Notice({ variant = 'info', layout = 'inline', title, children, action, onDismiss, dismissLabel = 'Dismiss', className, ...rest }: NoticeProps) {
  const Icon = icons[variant];
  return (
    <div
      {...rest}
      role={variant === 'error' ? 'alert' : 'status'}
      data-kit="notice" data-variant={variant} data-layout={layout}
      className={cn('flex min-h-10 animate-reveal items-start gap-2 border px-3 py-2 type-ui', layout === 'bar' ? 'w-full rounded-none border-x-0 border-t-0' : 'rounded-lg', tone[variant], className)}
    >
      <Icon aria-hidden className={cn('mt-0.5 size-icon shrink-0', glyph[variant])} />
      <div className="flex min-w-0 flex-1 flex-col">
        {title ? <p className="font-medium">{title}</p> : null}
        <div className={cn('min-w-0', title && variant !== 'error' && 'text-muted-foreground')}>{children}</div>
      </div>
      {action ? <div data-notice-action className="shrink-0">{action}</div> : null}
      {onDismiss ? <IconButton label={dismissLabel} size="xs" variant="quiet" onClick={onDismiss}><X aria-hidden /></IconButton> : null}
    </div>
  );
}
