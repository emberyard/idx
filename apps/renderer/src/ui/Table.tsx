import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3 kit): a real `<table>`. Only the outer edge and horizontal hairlines are drawn (no vertical rules); the header is meta-size muted ink; numbers are
 * right-aligned and tabular (`numeric`); the first column may stay put while the table scrolls sideways (`sticky`). Rows are 28 (`sm`, compact) or 36 (`md`,
 * comfortable), and grow when a cell wraps. A sortable column header is a button that carries `aria-sort`. Not for the phones: a phone shows key-value rows in a `Card`.
 */
export const TABLE_VARIANTS = ['plain', 'sortable'] as const;
export type TableVariant = (typeof TABLE_VARIANTS)[number];
export const TABLE_SIZE_TOKENS = { sm: 'control-sm', md: 'row-slim' } as const;
const rowHeights = { sm: '[&_tr]:min-h-control-sm', md: '[&_tr]:min-h-row-slim' } as const;
const cellWrap = 'min-w-0 whitespace-normal [overflow-wrap:anywhere]';
export interface TableProps extends Omit<ComponentProps<'table'>, 'children'> {
  variant?: TableVariant;
  size?: keyof typeof rowHeights;
  /** Names the table for a screen reader. */
  label: string;
  children: ReactNode;
}
export function Table({ variant = 'plain', size = 'sm', label, className, children, ...rest }: TableProps) {
  return (
    <div data-kit="table" data-variant={variant} data-size={size} className="max-w-full overflow-x-auto rounded-md border border-border bg-background">
      <table aria-label={label} className={cn('w-full border-collapse text-left type-ui', rowHeights[size], '[&_tbody_tr+tr]:border-t [&_tbody_tr+tr]:border-border [&_thead_tr]:border-b [&_thead_tr]:border-border [&_thead_tr]:bg-background', className)} {...rest}>
        {children}
      </table>
    </div>
  );
}
interface CellProps { numeric?: boolean; sticky?: boolean }
export function Th({ numeric, sticky, className, ...rest }: ComponentProps<'th'> & CellProps) {
  return <th scope="col" className={cn('group-label px-3 text-left text-muted-foreground', cellWrap, numeric && 'text-right tabular-nums', sticky && 'sticky left-0 bg-inherit', className)} {...rest} />;
}
export function Td({ numeric, sticky, className, ...rest }: ComponentProps<'td'> & CellProps) {
  return <td className={cn('px-3', cellWrap, numeric && 'text-right tabular-nums', sticky && 'sticky left-0 bg-inherit', className)} {...rest} />;
}
export function Tr({ className, ...rest }: ComponentProps<'tr'>) {
  return <tr className={cn('bg-background transition-quick hover:bg-overlay-hover aria-selected:bg-overlay-selected', className)} {...rest} />;
}
export type SortDirection = 'ascending' | 'descending' | 'none';
/** A sortable column header: a button inside the `th`, so the sort is a keyboard action and `aria-sort` reads out. */
export function SortTh({ sort, onSort, numeric, sticky, children, className, ...rest }: Omit<ComponentProps<'th'>, 'onClick'> & CellProps & { sort: SortDirection; onSort: () => void }) {
  return (
    <th scope="col" aria-sort={sort} className={cn('px-1', cellWrap, numeric && 'text-right', sticky && 'sticky left-0 bg-inherit', className)} {...rest}>
      <button type="button" onClick={onSort} data-sort={sort} className={cn('group-label inline-flex min-h-control-xs items-center gap-1 whitespace-normal rounded-sm px-2 text-muted-foreground [overflow-wrap:anywhere] transition-quick focus-ring-inset hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed', numeric && 'flex-row-reverse', sort !== 'none' && 'text-foreground-strong')}>
        {children}
        {sort === 'ascending' ? <ChevronUp aria-hidden className="size-icon-sm" /> : sort === 'descending' ? <ChevronDown aria-hidden className="size-icon-sm" /> : <span aria-hidden className="size-icon-sm" />}
      </button>
    </th>
  );
}
