import { ATTENTION_STATE } from '#config';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useMemo, useState } from 'react';
import type { WorkRow } from '../host/rpc';
import { ChatMark } from '../sidebar/marks';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, Row, Tooltip } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { AsksGroup } from './AsksGroup';
import { useAppMasterId, useMasterOn, useWorkCountsAll, useWorkRows } from './useMaster';
import { WorkMenu } from './WorkMenu';
import { workAttention } from './workLook';

const C = MASTER_CHAT.master.copy;
const P = MASTER_CHAT.master.panel;
const NO_PROJECT = MASTER_CHAT.home.copy.noProject;

/**
 * ticket 1587: the CEO's column shows what matters per project: working, needs you, a new reply, and items somebody put on the list. Every other
 * chat (a greeting, an idle chat on no item) waits behind "Show all chats". Closed items are cut to what the panel shows, in total.
 */
const matters = (r: WorkRow): boolean => r.state === 'working' || r.state === 'needs_you' || r.state === 'stuck' || r.newReply || r.onList;

interface ProjectGroup { key: string; projectId: string | null; rows: WorkRow[]; working: number; needsYou: number }

/** Rows grouped by project, the busiest project first; `all` adds the chats that do not matter. */
export function projectGroups(rows: readonly WorkRow[], all: boolean, doneShown: number): { groups: ProjectGroup[]; hidden: number } {
  let doneLeft = doneShown;
  let hidden = 0;
  const by = new Map<string, WorkRow[]>();
  for (const r of rows) {
    if (r.state === 'done') { if (doneLeft <= 0) continue; doneLeft -= 1; }
    else if (!all && !matters(r)) { hidden += 1; continue; }
    const k = r.projectId ?? '';
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const groups = [...by].map(([k, list]) => ({
    key: k, projectId: k === '' ? null : k, rows: list,
    working: list.filter((r) => r.state === 'working' || r.state === 'stuck').length, needsYou: list.filter((r) => r.state === 'needs_you').length,
  })).sort((a, b) => b.needsYou - a.needsYou || b.working - a.working || b.rows.length - a.rows.length);
  return { groups, hidden };
}

function Item({ row }: { row: WorkRow }) {
  const actions = useActions();
  const look = lookOf(workAttention(row));
  const word = ATTENTION_STATE.states[workAttention(row).state].word;
  const owner = row.owner && !row.owner.missing ? row.owner.sessionId : null;
  const at = useIdx((s) => (owner ? s.sessions[owner]?.projectId : undefined) ?? row.projectId);
  // A tick only ever means done: an open item that is not working or waiting has no mark at all.
  const bare = row.state === 'open' && !row.newReply;
  return (
    <li>
      <Row variant="list" size="lg" title={row.title} {...(row.did ? { description: row.did } : {})}
        leading={bare ? <span aria-hidden className="size-icon-sm" /> : <ChatMark kind={look.glyph} label={word || C.groupLabel[row.state]} />}
        {...(owner && at ? { onClick: () => void actions.openChat(at, owner) } : { disabled: true })}
        controlProps={{ 'data-work-item': row.id, 'data-work-state': row.state }} />
    </li>
  );
}

function ProjectHead({ projectId, working, needsYou }: { projectId: string | null; working: number; needsYou: number }) {
  const project = useIdx((s) => (projectId ? s.projects[projectId] : undefined));
  const name = project && !project.quick ? projectLabel(project) : NO_PROJECT;
  const counts = C.projectCounts(working, needsYou);
  return (
    <h3 data-work-project-head className="group-label flex min-w-0 items-baseline gap-2 px-2 py-1">
      <span className="min-w-0 flex-1 break-words">{name}</span>
      {counts ? <span className="shrink-0 text-xs font-normal text-muted-foreground">{counts}</span> : null}
    </h3>
  );
}

/**
 * ticket 1587 slice 4: the Work column beside the app-level master. The same rows as a project's panel (`work.list`, refreshed on `work.changed`) but
 * for every project, with the project's name on each row. The header figures are the host's `work.counts` for all projects.
 */
export function AppMasterWorkPanel() {
  const on = useMasterOn();
  const chatId = useAppMasterId();
  const counts = useWorkCountsAll(on);
  const rows = useWorkRows(MASTER_CHAT.appMaster.key, on, true);
  const [all, setAll] = useState(false);
  const { groups, hidden } = useMemo(() => (Array.isArray(rows) ? projectGroups(rows, all, P.doneShown) : { groups: [], hidden: 0 }), [rows, all]);
  if (!on) return null;
  return (
    <aside aria-label={C.panelTitle} data-master-work="all" style={{ width: P.width }} className="flex min-h-0 shrink-0 flex-col border-l border-border bg-background">
      <header className="flex min-h-control shrink-0 items-center gap-2 px-3 text-sm">
        <h2 className="card-title">{C.panelTitle}</h2>
        {counts ? <Tooltip bare label={C.openCountScope.all(counts.open)}><span data-work-head className="text-xs text-muted-foreground">{C.panelHead(counts.open, counts.needsYou)}</span></Tooltip> : null}
        {counts ? <span data-work-done className="ms-auto text-xs text-muted-foreground">{C.doneOf(counts.done, counts.open + counts.done)}</span> : <span className="ms-auto" />}
        {chatId ? <WorkMenu sessionId={chatId} /> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        <AsksGroup sessionId={chatId} projectId={MASTER_CHAT.appMaster.key} enabled={on} />
        {rows === 'failed' ? <p role="status" className="px-3 py-2 text-sm text-muted-foreground">{C.panelLoadFailed}</p>
          : rows !== null && groups.length === 0 ? <p data-work-empty className="px-3 py-2 text-sm text-muted-foreground">{C.panelEmpty}</p>
          : groups.map((g) => (
            <section key={g.key} data-work-project={g.key} aria-label={g.key} className="mt-2">
              <ProjectHead projectId={g.projectId} working={g.working} needsYou={g.needsYou} />
              <ul className="flex flex-col">{g.rows.map((r) => <Item key={r.id} row={r} />)}</ul>
            </section>
          ))}
        {hidden > 0 || all ? <div className="px-2 py-2"><Button type="button" size="sm" variant="quiet" data-work-all onClick={() => setAll((v) => !v)}>{all ? C.hideOtherChats : C.showAllChats(hidden)}</Button></div> : null}
      </div>
    </aside>
  );
}
