import { Children, type ReactNode, useEffect } from 'react';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { IconButton, Tooltip } from '../ui';
import { FoldChevron } from '../ui/Fold';
import { setWorkerLinks } from './nest';
import { useResync } from '../store/resync';

/**
 * ticket 1329: the parts of a parent row in the sidebar tree (a lead chat with its workers, a try with its runs).
 * The fold button sits in the row's tree gap, the count at the row's right edge, and the rows under it hang from one hairline guide
 * that drops from the parent's mark, with a short elbow to each row. Existing tokens only.
 */

/** Keeps the worker links of this window fresh: read once, then again whenever the host says a chat's workers changed. Renders nothing. */
export function NestEngine() {
  const client = useClient();
  const sync = useResync('worker-links');
  useEffect(() => {
    let alive = true;
    const read = () => { client.call('orchestration.links', {}).then((r) => { if (alive) setWorkerLinks(r.rows); }, () => { if (alive) setWorkerLinks([]); }); };
    read();
    const off = client.on('orchestration.changed', read);
    return () => { alive = false; off(); };
  }, [client, sync]);
  return null;
}

/** The fold button of a nested parent row: in the tree gap left of the row's control (a real button, never inside the row's own). */
export function NestToggle({ open, label, onToggle, parentId, small = false }: { open: boolean; label: string; onToggle: () => void; parentId: string; /** The parent is a 28 px row (a try). */ small?: boolean }) {
  // A mouse click does not leave the focus on the button: a row with focus inside it shows its hover parts and hides its mark and count,
  // and a folded parent must show the mark of the rows under it at once. A key press keeps the focus where it is.
  // The kit's 28 px icon button over the tree gap, its chevron in the column of the project's own chevron. The span is the positioned box,
  // so the tooltip's wrapper takes no line of its own under the row.
  return (
    <span data-nest-toggle-box className={cn('absolute left-0.5 flex', small ? 'top-0' : 'top-0.5')}>
      <IconButton label={label} tooltip variant="quiet" size="xs" aria-expanded={open} data-nest-toggle={parentId} onClick={(e) => { e.stopPropagation(); if (e.detail > 0) e.currentTarget.blur(); onToggle(); }}
        className="text-sidebar-muted-foreground hover:text-sidebar-foreground">
        <FoldChevron open={open} size="sm" />
      </IconButton>
    </span>
  );
}

/** How many rows are under the parent: the quiet figures a project's chat count uses. */
export function NestCount({ count, label }: { count: number; label: string }) {
  return <Tooltip bare label={label}><span data-nest-count={count} role="img" aria-label={label} className="text-xs tabular-nums text-sidebar-subtle-foreground">{count}</span></Tooltip>;
}

// A chat row's mark is 14 px wide and starts 8 px inside its control, so the guide drops from the mark's middle. The rows under it start one
// tree step plus 8 px in: the elbow runs from the guide to 2 px before the row.
const NEST_IN = 'ms-[calc(var(--spacing-tree-indent)+--spacing(2))]';
const GUIDE_X = 'left-[calc(var(--spacing-icon-sm)/2)]';
const GUIDE = 'pointer-events-none absolute bg-sidebar-border';
const GUIDE_MID = 'h-[calc(var(--spacing-control)/2)]';
const ELBOW = 'top-[calc(var(--spacing-control)/2)] h-px w-[calc(var(--spacing-tree-indent)-var(--spacing-icon-sm)/2-(--spacing(0.5)))]';

/**
 * The rows under a parent, one level in. The guide starts under the parent's mark; each row gets its piece of the vertical line and an elbow at
 * the middle of its first line, and the line ends at the last row's elbow.
 */
export function NestList({ label, parentId, children }: { label: string; parentId: string; children: ReactNode }) {
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <div role="group" aria-label={label} data-nest-list={parentId} className={cn(NEST_IN, 'flex min-w-0 flex-col')}>
      {rows.map((row, i) => (
        <div key={i} data-nest-item className="relative min-w-0">
          <span aria-hidden data-nest-guide className={cn(GUIDE, GUIDE_X, 'top-0 w-px', i === rows.length - 1 ? GUIDE_MID : 'bottom-0')} />
          <span aria-hidden data-nest-elbow className={cn(GUIDE, GUIDE_X, ELBOW)} />
          {row}
        </div>
      ))}
    </div>
  );
}
