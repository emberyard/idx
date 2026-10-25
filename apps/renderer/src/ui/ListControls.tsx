import { ACTION_COPY, LIST_CAPS } from '#config';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 76: the shared "cap, filter, Show all N" behaviour for lists outside the sidebar. A list over `cap` shows its
 * first `cap` rows and a "Show all N" button; over `filterOver` it also gets a filter box. Rows keep their own fixed
 * heights, so neither filtering nor expanding moves anything above the list.
 */
export interface CappedList<T> {
  /** Rows to render now. */
  shown: T[];
  /** Rows matching the filter (all rows when there is no filter). */
  matching: number;
  /** Rows before filtering. */
  total: number;
  /** Rows hidden by the cap ("Show all N" when > 0). */
  hidden: number;
  query: string;
  setQuery(q: string): void;
  expanded: boolean;
  setExpanded(e: boolean): void;
  /** True when the list is long enough to deserve a filter box. */
  filterable: boolean;
}

/** Pure form of the hook, for tests and non-React callers. */
export function capList<T>(items: readonly T[], opts: { cap: number; query?: string; expanded?: boolean; text: (item: T) => string; keep?: (item: T) => boolean }): { shown: T[]; matching: number; hidden: number } {
  const q = (opts.query ?? '').trim().toLowerCase();
  const matching = q ? items.filter((i) => opts.text(i).toLowerCase().includes(q)) : [...items];
  if (opts.expanded || matching.length <= opts.cap) return { shown: matching, matching: matching.length, hidden: 0 };
  // Rows that must stay visible (e.g. the active tab) are kept even past the cap; the rest fill up to `cap`.
  const shown = matching.filter((i, n) => n < opts.cap || opts.keep?.(i) === true);
  return { shown, matching: matching.length, hidden: matching.length - shown.length };
}

export function useCappedList<T>(items: readonly T[], opts: { cap: number; text: (item: T) => string; filterOver?: number; keep?: (item: T) => boolean }): CappedList<T> {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const { cap, text, keep } = opts;
  const filterable = items.length > (opts.filterOver ?? LIST_CAPS.filterOver);
  const result = useMemo(() => capList(items, { cap, query: filterable ? query : '', expanded, text, ...(keep ? { keep } : {}) }), [items, cap, query, expanded, text, keep, filterable]);
  return { ...result, total: items.length, query, setQuery, expanded, setExpanded, filterable };
}

/** A compact filter box for a capped list. */
export function ListFilter({ value, onChange, label, className }: { value: string; onChange(v: string): void; label: string; className?: string }) {
  return (
    <div className={cn('flex h-control-sm items-center gap-1.5 rounded-md border border-field-border bg-background px-2', className)}>
      <Search aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
      <input type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-subtle-foreground" />
    </div>
  );
}

/** "Show all N" / "Show fewer" under a capped list; nothing when the list fits. */
export function ShowAllButton({ list, noun, className }: { list: Pick<CappedList<unknown>, 'hidden' | 'expanded' | 'setExpanded' | 'matching'>; noun: string; className?: string }) {
  if (list.hidden === 0 && !list.expanded) return null;
  if (list.expanded && list.matching <= 0) return null;
  return (
    <button type="button" onClick={() => list.setExpanded(!list.expanded)}
      className={cn('flex h-control-sm items-center px-2.5 text-left text-xs text-muted-foreground transition-quick hover:text-foreground', className)}>
      {list.expanded ? 'Show fewer' : `Show all ${list.matching} ${noun}`}
    </button>
  );
}

/**
 * ticket 82: what a filtered list shows when nothing matches, instead of an empty card (a thin line). One shared line so
 * every capped list says it the same way.
 */
export function NoMatches({ list, noun, className }: { list: Pick<CappedList<unknown>, 'query' | 'matching'>; noun: string; className?: string }) {
  const q = list.query.trim();
  if (!q || list.matching > 0) return null;
  return <p role="status" className={cn('px-4 py-3 text-sm text-muted-foreground', className)}>{ACTION_COPY.noMatch(noun, q)}</p>;
}
