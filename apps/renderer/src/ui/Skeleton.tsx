import { cn } from '../lib/cn';
/** ticket 1164: `block` is one bar, `rows` is the list of them (`SkeletonList`). */
export const SKELETON_VARIANTS = ['block', 'rows'] as const;
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" data-kit="skeleton" data-variant="block" className={cn('animate-skeleton rounded-sm bg-overlay-hover', className)} />;
}
export function SkeletonList({ rows = 3, rowClassName = 'h-8', label = 'Loading' }: { rows?: number; rowClassName?: string; label?: string }) {
  return (
    <div role="status" aria-label={label} data-kit="skeleton" data-variant="rows" className="flex flex-col gap-1">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={cn('w-full rounded-md', rowClassName)} />)}
    </div>
  );
}
