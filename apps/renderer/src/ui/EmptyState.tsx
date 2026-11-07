import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string | null | undefined;
  action?: ReactNode;
  tone?: 'neutral' | 'error';
  compact?: boolean;
}
export function EmptyState({ icon: Icon, title, description, action, tone = 'neutral', compact = false }: EmptyStateProps) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-1.5 py-3' : 'gap-2 py-4')}>
      <Icon aria-hidden className={cn('size-icon', tone === 'error' ? 'text-error-foreground' : 'text-muted-foreground')} />
      <p className={cn('max-w-full [overflow-wrap:anywhere]', compact ? 'text-sm font-medium' : 'text-base font-medium', tone === 'error' ? 'text-error-foreground' : 'text-foreground')}>{title}</p>
      {description ? <p className="max-w-dialog text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p> : null}
      {action}
    </div>
  );
}
