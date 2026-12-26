import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { R_COLUMNS } from './geometry';

/**
 * ticket 1757: the right end of every sidebar row, two fixed columns whose right edge is the same on every row (shelf headings, projects, chats, Next up, New chat, Search).
 * R2 (16 px, left): a quiet mark at rest (pinned, working ring, the waiting shape). R1 (28 px, right): a time, a count or a key. A cell fades (the kit reveal)
 * only when a hover action takes its place, so a working ring or a pin stays while the pointer is on the row. A cell is always drawn, empty or not, so nothing moves.
 * `span` puts one value across both columns (the Next up counter).
 */
export function RowEnd({ r2, r1, span, r2Replaced = false, r1Replaced = false, className }: {
  r2?: ReactNode; r1?: ReactNode; /** One value over both columns, right-aligned. */ span?: ReactNode;
  /** A hover action sits over this column: the resting content gives way to it. */ r2Replaced?: boolean; r1Replaced?: boolean;
  className?: string | undefined;
}) {
  if (span !== undefined) return <span data-row-end data-row-end-span className={cn('inline-flex shrink-0 items-center justify-end', className)} style={{ width: 'calc(var(--spacing-sidebar-r2) + var(--spacing-sidebar-r-gap) + var(--spacing-sidebar-r1))' }}>{span}</span>;
  return (
    <span data-row-end className={cn('inline-grid shrink-0 items-center', R_COLUMNS, className)}>
      <span data-r2 className="inline-flex size-(--spacing-sidebar-r2) items-center justify-center">{r2 !== undefined && r2 !== null ? <span {...(r2Replaced ? { 'data-reveal-rest': '' } : {})} className="inline-flex">{r2}</span> : null}</span>
      <span data-r1 className={cn('inline-flex items-center justify-end type-caption tabular-nums text-sidebar-subtle-foreground', 'w-(--spacing-sidebar-r1)')}>{r1 !== undefined && r1 !== null ? <span {...(r1Replaced ? { 'data-reveal-rest': '' } : {})} className="inline-flex">{r1}</span> : null}</span>
    </span>
  );
}

/** The width of the two columns and the gap, for a hover overlay that must cover exactly them. */
export const ROW_END_WIDTH = 'w-[calc(var(--spacing-sidebar-r2)+var(--spacing-sidebar-r-gap)+var(--spacing-sidebar-r1))]';
