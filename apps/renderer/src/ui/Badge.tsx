import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info';
const tones: Record<BadgeTone, string> = {
  neutral: 'bg-hover text-muted-foreground',
  primary: 'bg-primary/12 text-primary',
  success: 'bg-success-surface text-success-foreground',
  warning: 'bg-warning-surface text-warning-foreground',
  error: 'bg-error-surface text-error-foreground',
  info: 'bg-info-surface text-info-foreground',
};
export function Badge({ tone = 'neutral', className, children, ...rest }: { tone?: BadgeTone; children: ReactNode } & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>) {
  return <span data-badge {...rest} className={cn('inline-flex h-badge items-center rounded-sm px-1.5 text-2xs font-medium', tones[tone], className)}>{children}</span>;
}
