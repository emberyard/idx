import { ATTENTION_STATE } from '#config';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useMemo } from 'react';
import type { WorkRow } from '../host/rpc';
import { cn } from '../lib/cn';
import { ChatMark } from '../sidebar/marks';
import { useActions } from '../store/context';
import { Row, Tooltip } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { AsksGroup } from './AsksGroup';
import { useMasterId, useMasterOn, useWorkCounts, useWorkRows } from './useMaster';
import { WorkMenu } from './WorkMenu';
import { workAttention } from './workLook';
import { workGroups } from './workGroups';

const C = MASTER_CHAT.master.copy;
const P = MASTER_CHAT.master.panel;

function WorkItem({ row, projectId }: { row: WorkRow; projectId: string }) {
  const actions = useActions();
  const look = lookOf(workAttention(row));
  const word = ATTENTION_STATE.states[workAttention(row).state].word;
  const owner = row.owner && !row.owner.missing ? row.owner.sessionId : null;
  return (
    <li>
      <Row variant="list" size="lg" title={row.title} {...(row.did ? { description: row.did } : {})}
        leading={<ChatMark kind={look.glyph} label={word || C.groupLabel[row.state]} />}
        meta={(
          <span className="flex items-center gap-2">
            {row.running.helpers + row.running.jobs > 0 ? <span data-work-running className="text-xs text-muted-foreground">{C.running(row.running.helpers, row.running.jobs)}</span> : null}
            {row.onList ? <span data-work-priority={row.priority} className={cn('text-xs', row.priority === 'high' ? 'text-foreground' : 'text-muted-foreground')}>{C.priority[row.priority]}</span> : null}
          </span>
        )}
        {...(owner ? { onClick: () => void actions.openChat(row.projectId ?? projectId, owner) } : { disabled: true })}
        controlProps={{ 'data-work-item': row.id, 'data-work-state': row.state }} />
    </li>
  );
}

/**
 * ticket 1587 slice 2: the project's work list beside its master chat. Rows come from `work.list` (state derived by the host from the linked chats)
 * and refresh on `work.changed`; the header figures are `work.counts`, the one count. A row opens its owner chat. Grouped by thread name
 * (`group`) when any item has one, else by state; the host's order inside each group (`workGroups`).
 */
export function MasterWorkPanel({ projectId, fill = false }: { projectId: string; /** In the right panel's Work tab (a narrow window): fills the pane instead of a fixed column. */ fill?: boolean }) {
  const on = useMasterOn();
  const chatId = useMasterId(projectId);
  // Every chat of the project that works, waits or was active lately counts, whether or not it is on the work list (withChats): the one counts function.
  const counts = useWorkCounts(projectId, on, true);
  const rows = useWorkRows(projectId, on, true);
  const groups = useMemo(() => (Array.isArray(rows) ? workGroups(rows, P.doneShown) : []), [rows]);
  if (!on) return null;
  return (
    <aside aria-label={C.panelTitle} data-master-work={projectId} data-fill={fill || undefined} {...(fill ? {} : { style: { width: P.width } })} className={cn('flex min-h-0 flex-col bg-background', fill ? 'min-w-0 flex-1' : 'shrink-0 border-l border-border')}>
      <header className="flex min-h-control shrink-0 items-center gap-2 px-3 text-sm">
        <h2 className="card-title">{C.panelTitle}</h2>
        {counts ? <Tooltip bare label={C.openCountScope.project(counts.open)}><span data-work-head className="text-xs text-muted-foreground">{C.panelHead(counts.open, counts.needsYou)}</span></Tooltip> : null}
        {counts ? <span data-work-done className="ms-auto text-xs text-muted-foreground">{C.doneOf(counts.done, counts.open + counts.done)}</span> : <span className="ms-auto" />}
        {chatId ? <WorkMenu sessionId={chatId} /> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        <AsksGroup sessionId={chatId} projectId={projectId} enabled={on} />
        {rows === 'failed' ? <p role="status" className="px-3 py-2 text-sm text-muted-foreground">{C.panelLoadFailed}</p>
          : rows !== null && groups.length === 0 ? <p data-work-empty className="px-3 py-2 text-sm text-muted-foreground">{C.panelEmpty}</p>
          : groups.map((g) => (
            <section key={g.key} data-work-group={g.state ?? g.label} aria-label={g.label} className="mt-2">
              <h3 className="group-label px-2 py-1">{g.label}</h3>
              <ul className="flex flex-col">{g.rows.map((r) => <WorkItem key={r.id} row={r} projectId={projectId} />)}</ul>
            </section>
          ))}
      </div>
    </aside>
  );
}
