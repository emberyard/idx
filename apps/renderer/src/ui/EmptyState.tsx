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
const tile = 'flex size-empty-tile items-center justify-center rounded-lg border border-border bg-card shadow-xs';

export function EmptyState({ icon: Icon, title, description, action, tone = 'neutral', compact = false }: EmptyStateProps) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-2 py-6' : 'gap-3 py-12')}>
      {compact ? (
        <Icon aria-hidden className={cn('size-icon', tone === 'error' ? 'text-error-foreground' : 'text-muted-foreground')} />
      ) : (
        <div aria-hidden className="flex items-center">
          <div className={cn(tile, '-mr-2 -rotate-10 scale-84 opacity-60')} />
          <div className={cn(tile, 'z-10')}>
            <Icon className={cn('size-icon', tone === 'error' ? 'text-error-foreground' : 'text-muted-foreground')} />
          </div>
          <div className={cn(tile, '-ml-2 rotate-10 scale-84 opacity-60')} />
        </div>
      )}
      <p className={cn('max-w-full [overflow-wrap:anywhere]', compact ? 'text-sm font-medium' : 'text-xl font-semibold', tone === 'error' ? 'text-error-foreground' : 'text-foreground')}>{title}</p>
      {description ? <p className="max-w-dialog text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p> : null}
      {action}
    </div>
  );
}
