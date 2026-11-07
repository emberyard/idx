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
  // ticket 962: one quiet mark, one line, one action. The stacked rotated cards were a generic empty illustration.
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex flex-col items-start text-left', compact ? 'gap-1.5 py-2' : 'gap-2 py-4')}>
      <Icon aria-hidden className={cn('size-icon', tone === 'error' ? 'text-error-foreground' : 'text-muted-foreground')} />
      <p className={cn('max-w-md text-sm font-medium [overflow-wrap:anywhere]', tone === 'error' ? 'text-error-foreground' : 'text-foreground')}>{title}</p>
      {description ? <p className="max-w-md text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{description}</p> : null}
      {action}
    </div>
  );
}
