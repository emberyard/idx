import { USAGE_ACTIVITY } from '#config';
import { ArrowDown, ArrowUp, Info } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Button, Tooltip, VirtualList } from '../ui';

const P = USAGE_ACTIVITY.page;

/** A card: the one surface every region on the page uses (card fill, hairline, radius lg, no shadow). */
/** ticket 1259 round 2: a block inside a region sits on the page (no second box inside the region); a hairline above it is the only edge. */
export const Card = ({ children, className, ...rest }: { children: ReactNode; className?: string } & Record<`data-${string}`, string | number | undefined>) => <div data-activity-block className={cn('min-w-0 border-t border-border', className)} {...rest}>{children}</div>;

/** A titled block inside a fold. */
export const Section = ({ title, children }: { title: string; children: ReactNode }) => <section className="flex flex-col gap-2"><h3 className="group-label text-muted-foreground">{title}</h3>{children}</section>;

/** A region of the page: its own heading row (title, optional note, actions), then its body. Each region fails and loads on its own. */
export function Region({ id, title, note, actions, children, className, card = true }: { id: string; title: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; /** ticket 1183: the region is one card (the surface Settings uses), unless it is a row of cards itself (Limits). */ card?: boolean }) {
  const label = typeof title === 'string' ? title : undefined;
  const content = (
    <>
      <div className="flex min-h-control-sm flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="section-title">{title}</h2>
        {note ? <span className="type-meta text-muted-foreground">{note}</span> : null}
        <span className="flex-1" />
        {actions}
      </div>
      {children}
    </>
  );
  // ticket 1259 round 2: no card around a region: its title and a hairline above it separate it from the one before (boxes inside boxes read as an admin panel).
  return <section data-testid={id} role="region" aria-label={label} data-region-card={card || undefined} className={cn('flex min-w-0 flex-col gap-3', className)}>{content}</section>;
}

/** A figure the host did not supply is the plain words, quiet, never a zero. */
export function NotReported({ className, dash = false }: { className?: string; /** ticket 1183: a table cell shows a quiet dash (the words stay for screen readers and on hover); the headline says it once. */ dash?: boolean }) {
  return dash
    ? <Tooltip bare label={USAGE_ACTIVITY.copy.notReported}><span className={cn('type-meta text-muted-foreground', className)}>—<span className="sr-only">{USAGE_ACTIVITY.copy.notReported}</span></span></Tooltip>
    : <span className={cn('type-meta text-muted-foreground', className)}>{USAGE_ACTIVITY.copy.notReported}</span>;
}

export interface Column<T> {
  id: string;
  label: string;
  /** Plain-words note on hover and for assistive tech (what the number is and who measured it). */
  hint?: string;
  /** CSS grid track, e.g. `minmax(0,1fr)` or `7rem`. */
  width: string;
  right?: boolean;
  /** Sort value; absent = not sortable. `null` = no figure: it sorts last either way. */
  sort?: (row: T) => number | string | null;
  cell: (row: T) => ReactNode;
}
export interface TableSort { id: string; dir: 'asc' | 'desc' }

/** Sorted copy by a column. A row with no figure goes last in both directions (unknown is never "smallest"). */
export function sortBy<T>(rows: readonly T[], col: Column<T> | undefined, dir: 'asc' | 'desc'): T[] {
  if (!col?.sort) return [...rows];
  const get = col.sort;
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * sign;
  });
}

/**
 * A sortable table on a grid. Numbers are right-aligned and tabular. Long lists are windowed (`VirtualList`, fixed row height) so a month of
 * chats scrolls at frame rate; a short list is plain DOM. `footer` is the totals row, drawn under the list with the same columns.
 */
export function DataTable<T>({ label, testid, columns, rows, rowKey, sort, onSort, rowPx = P.rowPx, footer, rowProps, maxHeightRem = P.tableMaxHeightRem }: {
  label: string; testid: string; columns: readonly Column<T>[]; rows: readonly T[]; rowKey: (row: T) => string;
  sort: TableSort | null; onSort: (id: string) => void; rowPx?: number; footer?: ReactNode;
  rowProps?: (row: T) => Record<string, string | undefined>; maxHeightRem?: number;
}) {
  const template: CSSProperties = { gridTemplateColumns: columns.map((c) => c.width).join(' ') };
  return (
    <div role="table" aria-label={label} data-testid={testid} className="min-w-0 overflow-x-auto">
      <div className="flex min-w-min flex-col">
      <div role="row" style={template} className="grid min-w-full items-center gap-x-3 border-b border-border px-3 py-0.5 type-meta font-medium text-subtle-foreground">
        {columns.map((c) => {
          const on = sort?.id === c.id;
          return (
            <div key={c.id} role="columnheader" aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : c.sort ? 'none' : undefined} className={cn('min-w-0', c.right && 'text-right')}>
              {c.sort ? (
                <Tooltip label={c.hint ? `${USAGE_ACTIVITY.copy.sortBy(c.label)}. ${c.hint}` : USAGE_ACTIVITY.copy.sortBy(c.label)}>
                  <Button variant="quiet" size="sm" onClick={() => onSort(c.id)} className={cn('max-w-none min-h-control-xs text-meta text-subtle-foreground', c.right ? '-mr-2 flex-row-reverse' : '-ml-2', on && 'text-foreground')}>
                    <span className="whitespace-nowrap">{c.label}</span>
                    {c.hint ? <Info aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : null}
                    {on ? (sort!.dir === 'asc' ? <ArrowUp aria-hidden className="size-icon-sm shrink-0" /> : <ArrowDown aria-hidden className="size-icon-sm shrink-0" />) : null}
                  </Button>
                </Tooltip>
              ) : <Tooltip bare label={c.hint ?? ''}><span className="truncate" aria-description={c.hint}>{c.label}</span></Tooltip>}
            </div>
          );
        })}
      </div>
      {/* The list scrolls inside its own box, so the header and the totals stay in view while a month of rows moves. */}
      <div className="flex min-h-0 flex-col" style={{ maxHeight: `${maxHeightRem}rem` }}>
        <VirtualList items={rows} rowPx={rowPx} label={label} virtualizeOver={P.virtualizeOver} getKey={rowKey} className="min-h-0 flex-1"
          renderRow={(r) => (
            <div role="row" style={template} {...(rowProps?.(r) ?? {})} className="group grid h-full min-w-full items-center gap-x-3 px-3 type-ui state-fill">
              {columns.map((c) => <div key={c.id} role="cell" className={cn('min-w-0 overflow-hidden', c.right && 'text-right tabular-nums')}>{c.cell(r)}</div>)}
            </div>
          )} />
      </div>
      {footer ? <div role="row" style={template} className="grid min-w-full items-center gap-x-3 border-t border-border bg-muted/30 px-3 py-2 type-ui font-medium">{footer}</div> : null}
      </div>
    </div>
  );
}
