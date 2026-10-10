import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

export interface AsyncBoundaryProps {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string | null | undefined;
  isEmpty: boolean;
  skeleton: ReactNode;
  empty: ReactNode;
  onRetry?: (() => void) | undefined;
  errorTitle?: string;
  compact?: boolean;
  children: ReactNode;
}
export function AsyncBoundary({ status, error, isEmpty, skeleton, empty, onRetry, errorTitle = "Couldn't load this", compact = true, children }: AsyncBoundaryProps) {
  if (status === 'error') {
    return (
      <EmptyState
        compact={compact}
        tone="error"
        icon={CircleAlert}
        title={errorTitle}
        description={error}
        action={onRetry ? <Button size="xs" variant="outline" onClick={onRetry}>Try again</Button> : null}
      />
    );
  }
  if ((status === 'loading' || status === 'idle') && isEmpty) return <>{skeleton}</>;
  if (isEmpty) return <>{empty}</>;
  return <>{children}</>;
}
