import { keysFor, RENDERER, SIDEBAR_COLUMN } from '#config';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { CheckCheck, ChevronRight, Play, X } from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { hintSwitch } from '../keys/hints';
import { needsAsk, needsKind, workingRows } from '../inbox/inboxModel';
import { useAnswered } from '../inbox/answered';
import { usePendingRequests } from '../inbox/usePendingRequests';
import { liveStepOf } from '../inbox/liveStep';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { isQuickChat, projectLabel, selectActiveSessionId, sessionLabel } from '../store/selectors';
import type { Project, Session } from '../host/rpc';
import { FoldToggle, IconButton, Popover, Row, Tooltip } from '../ui';
import { AnswerCard, INLINE, markOf } from '../sidebar/NextUpLine';
import { useSidebarFold } from '../sidebar/layout';
import { AgentSlot, ReasonWord, RestAge, RowMark } from '../sidebar/marks';
import { nestedUnder, useNestRev } from '../sidebar/nest';
import { waitReason } from '../sidebar/nextUp';
import { RowEnd } from '../sidebar/RowEnd';
import { useReviewRows } from './useReviewRows';
import { useReview } from './review';
import { Peek, usePeek } from './Peek';

const W = WORK_COLUMN;
const C = W.copy;
const N = SIDEBAR_COLUMN.nextUp;
const place = (p: Project | undefined): string => (p ? (isQuickChat(p) ? '' : projectLabel(p)) : '');
const rowClass = 'gap-0 [&_[data-row-leading]]:w-6 [&_[data-row-leading]]:justify-items-start [&_[data-row-leading]]:pr-2 [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0';

/** ticket 1903: one group: a quiet heading that folds it, its count, and its rows (the first few, then "N more"). An empty group is not drawn. */
function Group({ id, label, count, cap, action, children }: { id: keyof typeof W.folds; label: string; count: number; cap: number; action?: ReactNode; children: (shown: number) => ReactNode }) {
  const { open, set } = useSidebarFold(W.folds[id]);
  const [all, setAll] = useState(false);
  if (count === 0) return null;
  const shown = all ? count : Math.min(count, cap);
  const list = `work-${id}`;
  return (
    <section aria-label={label} data-work-group={id} data-count={count} className="group/work pt-3">
      <div className="flex h-6 items-center gap-1 pr-2 pl-2">
        <FoldToggle open={open} onToggle={() => set(!open)} controls={list} chevron={false} className="h-6 min-h-0 min-w-0 flex-1 justify-start gap-1.5 px-0">
          <span className="sidebar-head min-w-0 truncate text-sidebar-header-foreground">{label}</span>
          <span data-work-count className="type-caption tabular-nums text-sidebar-subtle-foreground">{count}</span>
          <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 text-sidebar-muted-foreground transition-quick', open ? 'rotate-90 opacity-0 group-hover/work:opacity-100' : '')} />
        </FoldToggle>
        {open && action ? <span className="flex items-center opacity-0 transition-quick group-hover/work:opacity-100 focus-within:opacity-100">{action}</span> : null}
      </div>
      {open ? (
        <>
          <ul id={list} aria-label={label} className="flex flex-col">{children(shown)}</ul>
          {count > cap ? (
            <FoldToggle open={all} onToggle={() => setAll(!all)} controls={list} chevron={false} className="ml-8 px-0 text-sidebar-subtle-foreground hover:text-sidebar-foreground">
              {all ? C.fewer : C.more(count - cap)}
            </FoldToggle>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** What waits on you, whole: each chat with the one line it asks. A click answers in place when the request can be answered in place, else it opens the chat. Always in view, above the lists. */
export function WorkNeeds() {
  const actions = useActions();
  const list = useNeedsYouList();
  const projects = useIdx((s) => s.projects);
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const view = useIdx((s) => s.view);
  const fetched = usePendingRequests(list);
  const [answering, setAnswering] = useState<string | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const peek = usePeek();
  const retryAt = useIdx((s) => s.retryAt);
  const entry = answering !== null && answering !== front ? list.find((e) => e.sessionId === answering) : undefined;
  const close = (): void => {
    if (answering !== null && view !== 'home') useAnswered.getState().clear(answering);
    setAnswering(null);
  };
  useEffect(() => { if (answering !== null && !entry) close(); });
  const go = (e: NeedsYouEntry): void => { if (front !== e.sessionId) hintSwitch('chat'); void actions.openChat(e.projectId, e.sessionId); };
  const inline = (e: NeedsYouEntry): boolean => { const k = needsKind(e.waiting, fetched); return e.sessionId !== front && (INLINE.has(k) || k === 'loading'); };
  if (list.length === 0) return null;
  return (
    <div className="scroll-overlay max-h-1/2 shrink-0 pr-2 pl-3" data-testid="work-needs">
      <Group id="needs" label={C.needs} count={list.length} cap={W.rows.needs}>
        {(shown) => list.slice(0, shown).map((e) => {
          const reason = waitReason(e.waiting.cause, e.waiting.requests);
          const name = sessionLabel(e.session);
          const where = place(projects[e.projectId]);
          const kind = needsKind(e.waiting, fetched);
          // ticket 1899: the host carries on by itself after a passing error; the row says so instead of the error.
          const ask = retryAt[e.sessionId] !== undefined ? C.carryingOn : needsAsk(e.waiting, kind, e.waiting.attention?.summary ?? e.session.lastError ?? null).replace(/\s+/g, ' ');
          return (
            <li key={e.sessionId} data-work-row={e.sessionId} className="relative" {...(kind === 'error' && e.sessionId !== front ? peek.row({ sessionId: e.sessionId, projectId: e.projectId, kind: 'failed', startedAt: e.since }) : {})}>
              <PeekAnchor />
              <Row variant="list" size="lg" selected={e.sessionId === front} title={name} titleFull={[name, where, ask].filter(Boolean).join(' \u00b7 ')} description={ask || where}
                onClick={(ev: MouseEvent<HTMLElement>) => { if (inline(e)) { anchor.current = ev.currentTarget.closest('li')?.querySelector<HTMLElement>('[data-peek-anchor]') ?? ev.currentTarget; setAnswering(e.sessionId); } else go(e); }}
                controlProps={{ className: rowClass, 'data-roving': 'chat', 'aria-label': [name, where, N.reason[reason], ask].filter(Boolean).join(', ') }}
                leading={<RowMark kind={markOf(e)} label={N.reason[reason]} reason={reason} />}
                meta={<ReasonWord reason={reason} rest={kind === 'error'} />}
                // A failure has nothing to answer: it can be put aside from here; everything else is answered or opened.
                {...(kind === 'error' ? { trailingOverlay: true, trailing: <Tooltip label={C.dismiss}><IconButton size="xs" variant="quiet" label={C.dismiss} data-testid="work-dismiss" onClick={() => void actions.dismissAttention(e.sessionId)}><X /></IconButton></Tooltip> } : {})} />
            </li>
          );
        })}
      </Group>
      <Peek peek={peek} />
      <Popover open={entry !== undefined} onOpenChange={(o) => { if (!o) close(); }} anchorRef={anchor} label={entry ? N.answerPanel(sessionLabel(entry.session)) : N.label} initialFocusRef={body} className="w-96">
        <div ref={body} tabIndex={-1} data-testid="next-up-answer" className="p-1 outline-none">
          {entry ? <AnswerCard entry={entry} kind={needsKind(entry.waiting, fetched)} onOpen={() => { close(); go(entry); }} /> : null}
        </div>
      </Popover>
    </div>
  );
}

/** The right end of a row: the project where the sidebar is wide enough for the title to keep its room, then the time. */
function End({ where, time }: { where: string; time: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center justify-end gap-1.5">
      {where ? <span data-work-where className="hidden max-w-32 truncate type-caption text-sidebar-subtle-foreground @xs:inline">{where}</span> : null}
      <RowEnd dropEmptyR2 r1={time} />
    </span>
  );
}

/** Where the look at a row (and the answer card) opens: beside the column at the row's own height, never over the rows below it. */
const PeekAnchor = () => <span aria-hidden data-peek-anchor className="absolute top-0 right-0 h-0 w-px" />;

export function WorkGroups() {
  const peek = usePeek();
  return <><ReviewGroup peek={peek} /><WorkingGroup peek={peek} /><Peek peek={peek} /></>;
}

function ReviewGroup({ peek }: { peek: ReturnType<typeof usePeek> }) {
  const actions = useActions();
  const rows = useReviewRows();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const clear = (): void => { for (const r of rows) void actions.dismissAttention(r.session.id); useReview.setState({ held: null, pass: 0, going: null }); };
  return (
    <Group id="review" label={C.review} count={rows.length} cap={W.rows.review}
      action={<><Tooltip label={C.walk} keys={keysFor('review.next')}><IconButton size="xs" variant="quiet" label={C.walk} data-testid="work-review-walk" onClick={() => actions.reviewNext()}><Play /></IconButton></Tooltip><Tooltip label={C.clearAll}><IconButton size="xs" variant="quiet" label={C.clearAll} data-testid="work-review-clear" onClick={clear}><CheckCheck /></IconButton></Tooltip></>}>
      {(shown) => rows.slice(0, shown).map((r) => {
        const name = sessionLabel(r.session);
        const where = place(projects[r.projectId]);
        return (
          <li key={r.session.id} data-work-row={r.session.id} className="relative" {...(r.session.id === front ? {} : peek.row({ sessionId: r.session.id, projectId: r.projectId, kind: 'review', startedAt: r.at }))}>
            <PeekAnchor />
            <Row variant="list" size="md" selected={r.session.id === front} title={name} titleFull={[name, where].filter(Boolean).join(' \u00b7 ')} onClick={() => actions.reviewOpen(r.projectId, r.session.id)}
              controlProps={{ className: rowClass, 'data-roving': 'chat', 'aria-label': C.openReview(name) }}
              leading={<AgentSlot session={r.session} />} meta={<End where={where} time={<RestAge at={r.at} now={now} />} />} />
          </li>
        );
      })}
    </Group>
  );
}

/** What runs now, oldest first. A worker is counted on its lead's row, never a row of its own; the lead is listed while any worker runs. */
function WorkingGroup({ peek }: { peek: ReturnType<typeof usePeek> }) {
  const actions = useActions();
  const store = useIdxStore();
  const needs = useNeedsYouList();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const agents = useIdx((s) => s.chatAgents);
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const now = useNow(RENDERER.ageTickMs);
  const nest = useNestRev();
  const review = useReviewRows();
  const rows = useMemo(() => {
    // A chat stands in one group: a finished answer nobody has looked at is To review, even while programs it started still run.
    const finished = new Set(review.map((r) => r.session.id));
    const waiting = new Set(needs.map((e) => e.sessionId));
    const out = new Map<string, { session: Session; startedAt: number; helpers: number }>();
    for (const r of workingRows({ sessions, projects, pendingArchive, waiting, agents })) {
      const lead = nestedUnder(r.session, { sessions, pendingArchive }, { has: () => false });
      const session = lead ? sessions[lead]! : r.session;
      const had = out.get(session.id);
      const helpers = (had?.helpers ?? 0) + (lead ? 1 : r.agents.length);
      out.set(session.id, { session, startedAt: had && lead ? had.startedAt : lead ? r.startedAt : Math.min(r.startedAt, had?.startedAt ?? Infinity), helpers });
    }
    return [...out.values()].filter((r) => !waiting.has(r.session.id) && !finished.has(r.session.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `nest`: which chats are workers is module state (nest.ts)
  }, [needs, sessions, projects, pendingArchive, agents, nest, review]);
  return (
    <Group id="working" label={C.working} count={rows.length} cap={W.rows.working}>
      {(shown) => rows.slice(0, shown).map((r) => {
        const name = sessionLabel(r.session);
        const where = place(projects[r.session.projectId]);
        const step = r.helpers > 0 ? C.helpers(r.helpers) : liveStepOf(store.getState(), r.session.id, now);
        return (
          <li key={r.session.id} data-work-row={r.session.id} className="relative" {...(r.session.id === front ? {} : peek.row({ sessionId: r.session.id, projectId: r.session.projectId, kind: 'working', startedAt: r.startedAt }))}>
            <PeekAnchor />
            <Row variant="list" size="md" selected={r.session.id === front} title={name} titleFull={[name, where, step].filter(Boolean).join(' \u00b7 ')}
              onClick={() => { if (front !== r.session.id) hintSwitch('chat'); void actions.openChat(r.session.projectId, r.session.id); }}
              controlProps={{ className: rowClass, 'data-roving': 'chat', 'aria-label': [name, where, C.working, step].filter(Boolean).join(', ') }}
              leading={<RowMark kind="running" label={C.working} />} meta={<End where={where} time={<RestAge at={r.startedAt} now={now} />} />} />
          </li>
        );
      })}
    </Group>
  );
}
