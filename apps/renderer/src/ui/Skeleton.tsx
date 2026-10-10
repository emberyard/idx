import { cn } from '../lib/cn';
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-skeleton rounded-sm bg-muted-foreground/12', className)} />;
}
export function SkeletonList({ rows = 3, rowClassName = 'h-session-card', label = 'Loading' }: { rows?: number; rowClassName?: string; label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-1">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={cn('w-full rounded-md', rowClassName)} />)}
    </div>
  );
}
