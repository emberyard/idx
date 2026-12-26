import { Children, type ReactNode, useEffect } from 'react';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { Button, Tooltip } from '../ui';
import { ROW_UNDER } from './geometry';
import { FoldChevron } from '../ui/Fold';
import { setWorkerLinks } from './nest';
import { useResync } from '../store/resync';

/**
 * ticket 1329: the parts of a parent row in the sidebar tree (a lead chat with its workers, a try with its runs).
 * One line under the parent says how many and folds them; the rows hang from one hairline guide that drops from the parent's mark, with a
 * short elbow to each row. Existing tokens only.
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

/**
 * ticket 1894: the first line under a parent: how many rows hang there, in words, with the fold's arrow. It is a line of its own, so the arrow never
 * shares a spot with the parent's mark, its menu or its time, and a folded parent still says what is under it.
 */
export function NestFoldLine({ open, text, label, onToggle, parentId }: { open: boolean; /** What the line says ("4 workers"). */ text: string; /** What a click does ("Hide 4 workers"). */ label: string; onToggle: () => void; parentId: string }) {
  return (
    <Tooltip label={label}><Button look="text" variant="quiet" size="sm" aria-label={label} aria-expanded={open} data-nest-toggle={parentId} onClick={onToggle}
      className={cn(ROW_UNDER, 'min-h-control justify-start gap-1 type-meta font-normal text-sidebar-subtle-foreground hover:text-sidebar-foreground')}>
      <span data-nest-count>{text}</span><FoldChevron open={open} size="sm" />
    </Button></Tooltip>
  );
}

// The list starts at the parent control's inner edge (its margin plus its 8 px padding), so the guide drops from the middle of the parent's 16 px mark;
// each row starts one 16 px step in (ROW_UNDER) and the elbow ends just before it.
const NEST_IN = 'ms-2';
/** The same under a chat that itself stands under a project. */
const NEST_IN_DEEP = 'ms-8';
const GUIDE_X = 'left-[calc(var(--spacing-icon)/2)]';
const GUIDE = 'pointer-events-none absolute sidebar-guide';
const GUIDE_MID = 'h-[calc(var(--spacing-control)/2)]';
const ELBOW = 'top-[calc(var(--spacing-control)/2)] h-px w-2';

/**
 * The rows under a parent, one level in. The guide starts under the parent's mark; each row gets its piece of the vertical line and an elbow at
 * the middle of its first line, and the line ends at the last row's elbow.
 */
export function NestList({ label, parentId, deep = false, children }: { label: string; parentId: string; /** The parent stands one step in (a chat under its project). */ deep?: boolean; children: ReactNode }) {
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <div role="group" aria-label={label} data-nest-list={parentId} className={cn(deep ? NEST_IN_DEEP : NEST_IN, 'flex min-w-0 flex-col')}>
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
