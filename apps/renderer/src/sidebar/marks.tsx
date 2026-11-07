import { Shield, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import type { ModeBadgeInfo } from './rowDetail';

/**
 * ticket 382 sidebar visual language: one channel per meaning (Confluence "Sidebar nav" > "Sidebar visual language"; docs/DEVELOPING.md).
 * These are the shared marks every sidebar row uses, so the same meaning always looks the same.
 */

/**
 * Recency: always the time since the LAST ACTIVITY (never created), in one short form, with the full date on hover. The one exception
 * is Needs you, whose rows count from when the request came in (`what` says so on hover).
 */
export function Age({ at, now, what = 'Last activity' }: { at: number; now: number; what?: string | undefined }) {
  const when = new Date(at);
  return (
    <time data-age dateTime={when.toISOString()} title={`${what}: ${when.toLocaleString()}`} className="tabular-nums">
      {formatAge(now - at)}
    </time>
  );
}

/** Mode: one small badge, only where the mode differs from its parent (rowDetail.modeBadge). Red only for a mode that runs tools unasked. */
/** `neutral` (ticket 617 / ticket 630): on a chat row the badge is never red; danger stays loud in the composer and the chat header. */
export function ModeBadge({ info, neutral = false }: { info: ModeBadgeInfo; neutral?: boolean }) {
  const Icon = info.danger ? ShieldAlert : Shield;
  return (
    <span data-mode-badge={info.danger ? 'danger' : 'mode'} role="img" aria-label={info.hint} title={info.hint}
      className={cn('inline-flex h-badge shrink-0 items-center gap-0.5 rounded-sm px-1 text-2xs font-medium',
        info.danger && !neutral ? 'bg-error-surface text-error-foreground' : 'bg-sidebar-row-hover text-sidebar-muted-foreground')}>
      <Icon aria-hidden className="hidden size-icon-status @3xs:block" />{info.label}
    </span>
  );
}

/** Section header: the one style for This project, Other projects, Chats and Needs you (sentence case, muted, count after a space). */
export function SectionLabel({ label, count }: { label: string; count?: ReactNode }) {
  return (
    <>
      <span className="group-label shrink-0 whitespace-nowrap text-sidebar-subtle-foreground">{label}</span>
      {count !== undefined && count !== null ? <span data-section-count className="min-w-0 truncate whitespace-nowrap text-xs tabular-nums text-sidebar-subtle-foreground">{' '}{count}</span> : null}
    </>
  );
}

/** The header row geometry shared by every section (folds pass the same classes to Fold's header). */
export const SECTION_HEADER = 'h-control-sm min-h-0 overflow-hidden pl-1.5 text-sidebar-muted-foreground hover:text-sidebar-foreground';
