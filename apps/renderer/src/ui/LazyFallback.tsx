import { HISTORY } from '#config';
import { useEffect, useState } from 'react';
import { SkeletonList } from './Skeleton';

/**
 * Fallback for a lazy boundary. The skeleton holds its box at once and stays invisible for
 * `HISTORY.skeletonDelayMs` (150), so a chunk that arrives quickly never flashes a spinner.
 */
export function LazyFallback({ label = 'Loading', rows = 4 }: { label?: string; rows?: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setShown(true), HISTORY.skeletonDelayMs);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div
      role="status"
      aria-label={label}
      data-lazy-fallback=""
      data-skeleton-delay={shown ? undefined : 'pending'}
      className={shown ? 'h-full p-3' : 'invisible h-full'}
    >
      <SkeletonList rows={rows} label={label} />
    </div>
  );
}
