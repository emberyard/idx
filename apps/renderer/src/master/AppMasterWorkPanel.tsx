import { ATTENTION_STATE } from '#config';
import { MASTER_CHAT, WORK_STATES, type WorkState } from '@idx/protocol/config-master';
import { useMemo } from 'react';
import type { WorkRow } from '../host/rpc';
import { cn } from '../lib/cn';
import { ChatMark } from '../sidebar/marks';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Row } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { useMasterOn, useWorkCountsAll, useWorkRows } from './useMaster';
import { workAttention } from './workLook';

const C = MASTER_CHAT.master.copy;
const P = MASTER_CHAT.master.panel;
const NO_PROJECT = MASTER_CHAT.home.copy.noProject;

/** Rows by state, in the host's own order inside each state; closed items are cut to what the panel shows. */
function grouped(rows: readonly WorkRow[]): Array<{ state: WorkState; rows: WorkRow[] }> {
  return WORK_STATES.map((state) => {
    const mine = rows.filter((r) => r.state === state);
    return { state, rows: state === 'done' ? mine.slice(0, P.doneShown) : mine };
  }).filter((g) => g.rows.length > 0);
}

function Item({ row }: { row: WorkRow }) {
  const actions = useActions();
  const project = useIdx((s) => (row.projectId ? s.projects[row.projectId] : undefined));
  const projectName = project && !project.quick ? projectLabel(project) : NO_PROJECT;
  const look = lookOf(workAttention(row));
  const word = ATTENTION_STATE.states[workAttention(row).state].word;
  const owner = row.owner && !row.owner.missing ? row.owner.sessionId : null;
  const at = useIdx((s) => (owner ? s.sessions[owner]?.projectId : undefined) ?? row.projectId);
  return (
    <li>
      <Row variant="list" size="lg" title={row.title} description={row.did ?? C.noDid}
        leading={<ChatMark kind={look.glyph} label={word || C.groupLabel[row.state]} />}
        meta={<span data-work-project className={cn('max-w-32 truncate text-xs text-muted-foreground')}>{projectName}</span>}
        {...(owner && at ? { onClick: () => void actions.openChat(at, owner) } : { disabled: true })}
        controlProps={{ 'data-work-item': row.id, 'data-work-state': row.state }} />
    </li>
  );
}

/**
 * ticket 1587 slice 4: the Work column beside the app-level master. The same rows as a project's panel (`work.list`, refreshed on `work.changed`) but
 * for every project, with the project's name on each row. The header figures are the host's `work.counts` for all projects.
 */
export function AppMasterWorkPanel() {
  const on = useMasterOn();
  const counts = useWorkCountsAll(on);
  const rows = useWorkRows(MASTER_CHAT.appMaster.key, on, true);
  const groups = useMemo(() => (Array.isArray(rows) ? grouped(rows) : []), [rows]);
  if (!on) return null;
  return (
    <aside aria-label={C.panelTitle} data-master-work="all" style={{ width: P.width }} className="flex min-h-0 shrink-0 flex-col border-l border-border bg-background">
      <header className="flex min-h-control shrink-0 items-center gap-2 px-3 text-sm">
        <h2 className="card-title">{C.panelTitle}</h2>
        {counts ? <span data-work-head className="text-xs text-muted-foreground">{C.panelHead(counts.open, counts.needsYou)}</span> : null}
        {counts ? <span data-work-done className="ms-auto text-xs text-muted-foreground">{C.doneOf(counts.done, counts.open + counts.done)}</span> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        {rows === 'failed' ? <p role="status" className="px-3 py-2 text-sm text-muted-foreground">{C.panelLoadFailed}</p>
          : rows !== null && groups.length === 0 ? <p data-work-empty className="px-3 py-2 text-sm text-muted-foreground">{C.panelEmpty}</p>
          : groups.map((g) => (
            <section key={g.state} data-work-group={g.state} aria-label={C.groupLabel[g.state]} className="mt-2">
              <h3 className="group-label px-2 py-1">{C.groupLabel[g.state]}</h3>
              <ul className="flex flex-col">{g.rows.map((r) => <Item key={r.id} row={r} />)}</ul>
            </section>
          ))}
      </div>
    </aside>
  );
}
