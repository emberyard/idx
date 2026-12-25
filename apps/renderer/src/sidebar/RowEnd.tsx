import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { R_COLUMNS } from './geometry';

/**
 * ticket 1757: the right end of every sidebar row, two fixed columns whose right edge is the same on every row (shelf headings, projects, chats, Next up, New chat, Search).
 * R2 (16 px, left): a quiet mark at rest (pinned, working ring, the waiting shape). R1 (28 px, right): a time, a count or a key. A cell fades (the kit reveal)
 * only when a hover action takes its place, so a working ring or a pin stays while the pointer is on the row. A cell is always drawn, empty or not, so nothing moves.
 * `span` puts one value across both columns (the Next up counter).
 */
export function RowEnd({ r2, r1, span, r2Replaced = false, r1Replaced = false, dropEmptyR2 = false, fit = false, className }: {
  r2?: ReactNode; r1?: ReactNode; /** One value over both columns, right-aligned. */ span?: ReactNode;
  /** A hover action sits over this column: the resting content gives way to it. */ r2Replaced?: boolean; r1Replaced?: boolean;
  /** ticket 1801: a row whose hover action sits in R1 only gives the empty R2 column back to the title (the 16 px and its gap), so the time stays on the shared right edge. */ dropEmptyR2?: boolean;
  /** ticket 2019: a chat row, whose title gets every pixel: R1 is only as wide as what it shows (nothing = no room) and opens to its full width for the menu on hover, focus or an open menu. */
  fit?: boolean; className?: string | undefined;
}) {
  if (span !== undefined) return <span data-row-end data-row-end-span className={cn('inline-flex shrink-0 items-center justify-end', className)} style={{ width: 'calc(var(--spacing-sidebar-r2) + var(--spacing-sidebar-r-gap) + var(--spacing-sidebar-r1))' }}>{span}</span>;
  const noR2 = dropEmptyR2 && (r2 === undefined || r2 === null);
  return (
    <span data-row-end {...(noR2 ? { 'data-r2-dropped': '' } : {})} className={cn('inline-grid shrink-0 items-center', fit ? (noR2 ? 'grid-cols-[auto]' : 'grid-cols-[var(--spacing-sidebar-r2)_auto] gap-x-(--spacing-sidebar-r-gap)') : noR2 ? 'grid-cols-[var(--spacing-sidebar-r1)]' : R_COLUMNS, className)}>
      {noR2 ? null : <span data-r2 className="inline-flex size-(--spacing-sidebar-r2) items-center justify-center">{r2 !== undefined && r2 !== null ? <span {...(r2Replaced ? { 'data-reveal-rest': '' } : {})} className="inline-flex">{r2}</span> : null}</span>}
      <span data-r1 className={cn('inline-flex items-center justify-end type-caption tabular-nums text-sidebar-subtle-foreground', fit ? R1_FIT : 'w-(--spacing-sidebar-r1)')}>{r1 !== undefined && r1 !== null ? <span {...(r1Replaced ? { 'data-reveal-rest': '' } : {})} className="inline-flex">{r1}</span> : null}</span>
    </span>
  );
}

const R1_FIT = 'min-w-0 group-hover/row:min-w-(--spacing-sidebar-r1) group-focus-within/row:min-w-(--spacing-sidebar-r1) group-data-menu-open/row:min-w-(--spacing-sidebar-r1)';

/** The width of the two columns and the gap, for a hover overlay that must cover exactly them. */
export const ROW_END_WIDTH = 'w-[calc(var(--spacing-sidebar-r2)+var(--spacing-sidebar-r-gap)+var(--spacing-sidebar-r1))]';
