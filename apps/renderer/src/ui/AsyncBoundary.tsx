import { CircleAlert } from 'lucide-react';
import { HISTORY } from '#config';
import { type ReactNode, useEffect, useState } from 'react';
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
  /** Replaces the default error look (a pane that wants its own EmptyState). */
  errorState?: ReactNode;
  compact?: boolean;
  children: ReactNode;
}
export function AsyncBoundary({ status, error, isEmpty, skeleton, empty, onRetry, errorTitle = "Couldn't load this", errorState, compact = true, children }: AsyncBoundaryProps) {
  if (status === 'error') {
    if (errorState) return <>{errorState}</>;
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
  if ((status === 'loading' || status === 'idle') && isEmpty) return <DelayedSkeleton>{skeleton}</DelayedSkeleton>;
  if (isEmpty) return <>{empty}</>;
  return <>{children}</>;
}

/**
 * Polish A: a skeleton takes its place at once (so nothing moves when it shows or when the data replaces it) but stays
 * invisible for the first `HISTORY.skeletonDelayMs`: a fast load never flashes it.
 */
function DelayedSkeleton({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setShown(true), HISTORY.skeletonDelayMs);
    return () => window.clearTimeout(id);
  }, []);
  return <div data-skeleton-delay={shown ? undefined : 'pending'} className={shown ? undefined : 'invisible'}>{children}</div>;
}
