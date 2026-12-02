import { ATTENTION_STATE } from '#config';
import { MASTER_CHAT, WORK_STATES, type WorkState } from '@idx/protocol/config-master';
import { useMemo } from 'react';
import type { WorkRow } from '../host/rpc';
import { cn } from '../lib/cn';
import { ChatMark } from '../sidebar/marks';
import { useActions } from '../store/context';
import { Row } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { useMasterOn, useWorkCounts, useWorkRows } from './useMaster';
import { workAttention } from './workLook';

const C = MASTER_CHAT.master.copy;
const P = MASTER_CHAT.master.panel;

/** Rows by state, in the host's own order inside each state. Closed items are cut to what the panel shows. */
function grouped(rows: readonly WorkRow[]): Array<{ state: WorkState; rows: WorkRow[] }> {
  return WORK_STATES.map((state) => {
    const mine = rows.filter((r) => r.state === state);
    return { state, rows: state === 'done' ? mine.slice(0, P.doneShown) : mine };
  }).filter((g) => g.rows.length > 0);
}

function WorkItem({ row, projectId }: { row: WorkRow; projectId: string }) {
  const actions = useActions();
  const look = lookOf(workAttention(row));
  const word = ATTENTION_STATE.states[workAttention(row).state].word;
  const owner = row.owner && !row.owner.missing ? row.owner.sessionId : null;
  return (
    <li>
      <Row variant="list" size="lg" title={row.title} description={row.did ?? C.noDid}
        leading={<ChatMark kind={look.glyph} label={word || C.groupLabel[row.state]} />}
        meta={<span data-work-priority={row.priority} className={cn('text-xs', row.priority === 'high' ? 'text-foreground' : 'text-muted-foreground')}>{C.priority[row.priority]}</span>}
        {...(owner ? { onClick: () => void actions.openChat(row.projectId ?? projectId, owner) } : { disabled: true })}
        controlProps={{ 'data-work-item': row.id, 'data-work-state': row.state }} />
    </li>
  );
}

/**
 * ticket 1587 slice 2: the project's work list beside its master chat. Rows come from `work.list` (state derived by the host from the linked chats)
 * and refresh on `work.changed`; the header figures are `work.counts`, the one count. A row opens its owner chat. Grouped by state, the host's
 * order inside each group (the mock groups by thread of work; the list has no thread concept yet).
 */
export function MasterWorkPanel({ projectId }: { projectId: string }) {
  const on = useMasterOn();
  const counts = useWorkCounts(projectId, on);
  const rows = useWorkRows(projectId, on);
  const groups = useMemo(() => (Array.isArray(rows) ? grouped(rows) : []), [rows]);
  if (!on) return null;
  return (
    <aside aria-label={C.panelTitle} data-master-work={projectId} style={{ width: P.width }} className="flex min-h-0 shrink-0 flex-col border-l border-border bg-background">
      <header className="flex min-h-control shrink-0 items-center gap-2 px-3 text-sm">
        <h2 className="font-medium text-foreground-strong">{C.panelTitle}</h2>
        {counts ? <span data-work-head className="text-xs text-muted-foreground">{C.panelHead(counts.open, counts.needsYou)}</span> : null}
        {counts ? <span data-work-done className="ms-auto text-xs text-muted-foreground">{C.doneOf(counts.done, counts.open + counts.done)}</span> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        {rows === 'failed' ? <p role="status" className="px-3 py-2 text-sm text-muted-foreground">{C.panelLoadFailed}</p>
          : rows !== null && groups.length === 0 ? <p data-work-empty className="px-3 py-2 text-sm text-muted-foreground">{C.panelEmpty}</p>
          : groups.map((g) => (
            <section key={g.state} data-work-group={g.state} aria-label={C.groupLabel[g.state]} className="mt-2">
              <h3 className="px-2 py-1 text-xs text-muted-foreground">{C.groupLabel[g.state]}</h3>
              <ul className="flex flex-col">{g.rows.map((r) => <WorkItem key={r.id} row={r} projectId={projectId} />)}</ul>
            </section>
          ))}
      </div>
    </aside>
  );
}
