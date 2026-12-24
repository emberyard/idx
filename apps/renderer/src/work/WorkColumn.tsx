import { keysFor, RENDERER, SIDEBAR_COLUMN } from '#config';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { Check, CheckCheck, ChevronRight, X } from 'lucide-react';
import { type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { useNow } from '../lib/useNow';
import { hintSwitch } from '../keys/hints';
import { needsAsk, needsKind } from '../inbox/inboxModel';
import { useAnswered } from '../inbox/answered';
import { usePendingRequests } from '../inbox/usePendingRequests';
import { liveStepOf } from '../inbox/liveStep';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { isQuickChat, projectLabel, selectActiveSessionId, sessionLabel } from '../store/selectors';
import type { Project, Session } from '../host/rpc';
import { Button, FoldToggle, IconButton, Popover, Reveal, Row, toast, Tooltip } from '../ui';
import { useStableOrder } from '../sidebar/stableOrder';
import { StallActions } from './StallActions';
import { InlineEdit } from '../ui/InlineEdit';
import { revealGroup } from '../ui/Reveal';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { useChatActionOps } from '../chat/useChatActionOps';
import { AnswerCard, INLINE } from '../sidebar/NextUpLine';
import { useSidebarFold } from '../sidebar/layout';
import { AgentSlot, RestAge } from '../sidebar/marks';
import { waitReason } from '../sidebar/nextUp';
import { RowActions } from '../sidebar/RowActions';
import { RowEnd } from '../sidebar/RowEnd';
import { sessionRowEntries, useWorkers, WorkerRows } from '../sidebar/SessionRow';
import { useNestFold } from '../sidebar/nest';
import { useReviewRows } from './useReviewRows';
import { useWorkingRows } from './useWorkingRows';
import { markGood, useReview } from './review';
import { Peek, usePeek } from './Peek';
import { useDrawn, useHoldColumn, useWhileStill, type WorkGroupId } from './standing';

const W = WORK_COLUMN;
const C = W.copy;
const N = SIDEBAR_COLUMN.nextUp;
const place = (p: Project | undefined): string => (p ? (isQuickChat(p) ? '' : projectLabel(p)) : '');

/** ticket 1903: one group: a quiet heading that folds it, its count, and its rows (the first few, then "N more"). An empty group is not drawn. */
function Group({ id, label, ids, cap, action, row }: { id: WorkGroupId; label: string; /** Every chat of the group, in order. */ ids: readonly string[]; cap: number; action?: ReactNode; row: (id: string) => ReactNode }) {
  const { open, set } = useSidebarFold(W.folds[id]);
  const [all, setAll] = useState(false);
  const count = ids.length;
  const drawn = open ? (all ? ids : ids.slice(0, cap)) : [];
  useDrawn(id, ids, drawn);
  if (count === 0) return null;
  const list = `work-${id}`;
  return (
    <section aria-label={label} data-work-group={id} data-count={count} className="pt-3">
      <div data-settle={`head-${id}`} {...revealGroup()} className="flex h-6 items-center gap-1 pr-2 pl-2">
        <FoldToggle open={open} onToggle={() => set(!open)} controls={list} chevron={false} className="h-6 min-h-0 min-w-0 flex-1 justify-start gap-1.5 px-0 text-sidebar-header-foreground hover:text-sidebar-foreground">
          <span className="sidebar-head min-w-0 truncate">{label}</span>
          <span data-work-count className="type-caption tabular-nums">{count}</span>
          <Reveal shown={!open} className="inline-flex"><ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 transition-quick', open && 'rotate-90')} /></Reveal>
        </FoldToggle>
        {open ? action : null}
      </div>
      {open ? (
        <>
          <ul id={list} aria-label={label} className="flex flex-col">{drawn.map(row)}</ul>
          {count > cap ? (
            <FoldToggle open={all} onToggle={() => setAll(!all)} controls={list} chevron={false} data-settle={`more-${id}`} className="ml-8 px-0 text-sidebar-subtle-foreground hover:text-sidebar-foreground">
              {all ? C.fewer : C.more(count - cap)}
            </FoldToggle>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * Where the look at a row (and the answer card) opens: beside the column at the row's own height, never over the rows below it. It has a height and stands a little
 * inside the row: a point on the row's upper edge counted as scrolled away on the first row of a scrolled column, and the look closed as it opened.
 */
const PeekAnchor = () => <span aria-hidden data-peek-anchor className="absolute top-1 right-0 h-px w-px" />;

/**
 * A row of any group: a chat row like the ones in the lists below, with the same menu (its button on hover, right-click, the menu key), the same rename and the same
 * columns. `act` is the one thing this group adds beside the menu.
 */
function WorkRow({ session, look, act, below, size = 'md', selected, title, hover, spoken, description, leading, meta, onClick }: {
  session: Session; look: HTMLAttributes<HTMLLIElement>; act?: { label: string; icon: ReactNode; testId: string; run(): void } | undefined; /** ticket 1923: the next steps under a row that stopped quietly. */ below?: ReactNode; size?: 'md' | 'lg'; selected: boolean;
  title: string; hover: string; spoken: string; description?: string; leading: ReactNode; meta: ReactNode; onClick(e: MouseEvent<HTMLElement>): void;
}) {
  const actions = useActions();
  const store = useIdxStore();
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff);
  const front = useIdx((s) => s.view === 'chat' && selectActiveSessionId(s) === session.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const dots = useRef<HTMLButtonElement | null>(null);
  // ticket 1923: the lead's row here carries its workers, closed until asked (no running worker opens it by itself).
  const workers = useWorkers(session.id);
  const workerFold = useNestFold(session.id, []);
  const clock = useNow(RENDERER.ageTickMs);
  useHoldColumn(menuOpen || renaming);
  return (
    <li data-work-row={session.id} data-settle={session.id} className="relative" {...(menuOpen || renaming ? {} : look)}>
      <PeekAnchor />
      <Row variant="list" size={size} selected={selected} title={title} titleFull={hover} {...(description ? { description } : {})} onClick={onClick} trailingOnHover={false} trailingOverlay
        rootProps={{ 'data-menu-open': menuOpen || undefined }}
        editor={renaming ? (
          <InlineEdit value={title} label="Rename chat" className="w-full" onDone={(next) => {
            setRenaming(false);
            if (next) void actions.renameSession(session.id, next);
            requestAnimationFrame(() => dots.current?.focus());
          }} />
        ) : undefined}
        controlProps={{ className: 'gap-0 [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0', 'data-roving': 'chat', 'aria-label': spoken,
          onContextMenu: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); setMenuOpen(true); },
          onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } } }}
        leading={leading} meta={meta}
        trailing={<RowActions inRow label="Chat actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} newChat={act}
          entries={() => sessionRowEntries({ store, actions, makeOps, session, inFront: front, rename: () => setRenaming(true), openColumn: null, order: [] })} />} />
      {below}
      <WorkerRows leadId={session.id} leadName={title} workers={workers} fold={workerFold} now={clock} />
      {handoff.dialog}
    </li>
  );
}

/** What waits on you, whole: each chat with the one line it asks. A click answers in place when the request can be answered in place, else it opens the chat. Always in view, above the lists. */
export function WorkNeeds() {
  const actions = useActions();
  const now = useNeedsYouList();
  const list = useWhileStill(now);
  const projects = useIdx((s) => s.projects);
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const view = useIdx((s) => s.view);
  const fetched = usePendingRequests(list);
  const [answering, setAnswering] = useState<string | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const peek = usePeek();
  const retryAt = useIdx((s) => s.retryAt);
  const clock = useNow(RENDERER.ageTickMs);
  const entry = answering !== null && answering !== front ? now.find((e) => e.sessionId === answering) : undefined;
  const close = (): void => {
    if (answering !== null && view !== 'home') useAnswered.getState().clear(answering);
    setAnswering(null);
  };
  useEffect(() => { if (answering !== null && !entry) close(); });
  const go = (e: NeedsYouEntry): void => { if (front !== e.sessionId) hintSwitch('chat'); void actions.openChat(e.projectId, e.sessionId); };
  const inline = (e: NeedsYouEntry): boolean => { const k = needsKind(e.waiting, fetched); return e.sessionId !== front && (INLINE.has(k) || k === 'loading'); };
  if (list.length === 0) return null;
  const row = (id: string): ReactNode => {
    const e = list.find((x) => x.sessionId === id)!;
    const reason = waitReason(e.waiting.cause, e.waiting.requests);
    const name = sessionLabel(e.session);
    const where = place(projects[e.projectId]);
    const kind = needsKind(e.waiting, fetched);
    // ticket 1899: the host carries on by itself after a passing error; the row says so instead of the error.
    const ask = retryAt[id] !== undefined ? C.carryingOn : needsAsk(e.waiting, kind, e.waiting.attention?.summary ?? e.session.lastError ?? null).replace(/\s+/g, ' ');
    const stalled = e.waiting.cause === 'quiet' || e.waiting.cause === 'unsent';
    return (
      <WorkRow key={id} session={e.session} size="lg" selected={id === front} title={name} hover={[name, where, ask].filter(Boolean).join(' \u00b7 ')} description={[where, ask].filter(Boolean).join(' \u00b7 ')} spoken={[name, where, N.reason[reason], ask].filter(Boolean).join(', ')}
        look={kind === 'error' && id !== front ? peek.row({ sessionId: id, projectId: e.projectId, kind: 'failed', startedAt: e.since }) : {}}
        onClick={(ev) => { if (inline(e)) { anchor.current = ev.currentTarget.closest('li')?.querySelector<HTMLElement>('[data-peek-anchor]') ?? ev.currentTarget; setAnswering(id); } else go(e); }}
        leading={<AgentSlot session={e.session} />} meta={<End act where="" time={e.waiting.cause === 'quiet' ? null : <RestAge at={e.since} now={clock} />} />}
        below={stalled ? <StallActions entry={e} className="flex flex-wrap items-center gap-1 pr-2 pb-1 pl-8" /> : undefined}
        // A failure has nothing to answer: it can be put aside from here; everything else is answered or opened.
        act={kind === 'error' ? { label: C.dismiss, icon: <X />, testId: 'work-dismiss', run: () => void actions.dismissAttention(id) } : undefined} />
    );
  };
  return (
    <div className="scroll-overlay max-h-1/2 shrink-0 pr-2 pl-3" data-testid="work-needs">
      <Group id="needs" label={C.needs} ids={list.map((e) => e.sessionId)} cap={W.rows.needs} row={row} />
      <Peek peek={peek} />
      <Popover open={entry !== undefined} onOpenChange={(o) => { if (!o) close(); }} anchorRef={anchor} label={entry ? N.answerPanel(sessionLabel(entry.session)) : N.label} initialFocusRef={body} className="w-96">
        <div ref={body} tabIndex={-1} data-testid="next-up-answer" className="p-1 outline-none">
          {entry ? <AnswerCard entry={entry} kind={needsKind(entry.waiting, fetched)} onOpen={() => { close(); go(entry); }} /> : null}
        </div>
      </Popover>
    </div>
  );
}

/** The right end of a row: the project where the sidebar is wide enough for the title to keep its room, then the time; under the pointer both make way for the actions. */
function End({ where, time, act = false }: { where: string; time: ReactNode; /** The row has an action beside its menu. */ act?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center justify-end gap-1.5">
      {where ? <span data-work-where data-reveal-out className="hidden max-w-32 truncate type-caption text-sidebar-subtle-foreground @xs:inline">{where}</span> : null}
      {act ? <span aria-hidden data-reveal-in className="w-(--spacing-sidebar-r2) min-w-(--spacing-sidebar-r2)! shrink-0" /> : null}
      <RowEnd dropEmptyR2 r1Replaced r1={time} />
    </span>
  );
}

/** Finished results, then what runs; a rule parts them from the lists of every chat below. */
export function WorkGroups() {
  const peek = usePeek();
  return (
    <>
      <div data-work-groups className="border-b border-sidebar-border pb-sidebar-gap-shelf empty:hidden"><ReviewGroup peek={peek} /><WorkingGroup peek={peek} /></div>
      <Peek peek={peek} />
    </>
  );
}

function ReviewGroup({ peek }: { peek: ReturnType<typeof usePeek> }) {
  const actions = useActions();
  const latest = useWhileStill(useReviewRows());
  // ticket 1923: while the pointer or focus is in the sidebar, a new result joins at the end, so no row moves under the click.
  const order = useStableOrder(latest.map((r) => r.session.id));
  const byId = new Map(latest.map((r) => [r.session.id, r]));
  const rows = order.flatMap((id) => byId.get(id) ?? []);
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const walking = useReview((s) => s.held !== null);
  const clear = (): void => {
    const ids = rows.map((r) => r.session.id);
    for (const id of ids) void actions.dismissAttention(id);
    useReview.setState({ held: null, pass: 0, later: [], going: null });
    toast({ title: C.clearedToast(ids.length), action: { label: C.undo, onClick: () => { for (const id of ids) void actions.markUnread(id); } } });
  };
  return (
    <Group id="review" label={C.review} ids={rows.map((r) => r.session.id)} cap={W.rows.review}
      action={<>
        <Reveal className="inline-flex"><Tooltip label={C.clearAll}><IconButton size="xs" variant="quiet" label={C.clearAll} data-testid="work-review-clear" onClick={clear}><CheckCheck /></IconButton></Tooltip></Reveal>
        {/* While a result is in front, the bar above the message box has the next step. */}
        {rows.length > 1 && !walking ? <Tooltip label={C.walkHelp} keys={keysFor('review.next')}><Button look="inline" variant="quiet" size="xs" data-testid="work-review-walk" onClick={() => actions.reviewNext()} className="-mr-1.5 text-caption text-sidebar-subtle-foreground hover:text-sidebar-foreground">{C.walk}</Button></Tooltip> : null}
      </>}
      row={(id) => {
        const r = rows.find((x) => x.session.id === id)!;
        const name = sessionLabel(r.session);
        const where = place(projects[r.projectId]);
        return (
          <WorkRow key={id} session={r.session} selected={id === front} title={name} hover={[name, where].filter(Boolean).join(' \u00b7 ')} spoken={C.openReview(name)}
            look={id === front ? {} : peek.row({ sessionId: id, projectId: r.projectId, kind: 'review', startedAt: r.at })} onClick={() => actions.reviewOpen(r.projectId, id)}
            act={{ label: C.peek.goodHelp, icon: <Check />, testId: 'work-good', run: () => markGood(actions, id) }}
            leading={<AgentSlot session={r.session} />} meta={<End act where={where} time={<RestAge at={r.at} now={now} />} />} />
        );
      }} />
  );
}

/** What runs now, oldest first. A worker is counted on its lead's row, never a row of its own; the lead is listed while any worker runs. */
function WorkingGroup({ peek }: { peek: ReturnType<typeof usePeek> }) {
  const actions = useActions();
  const store = useIdxStore();
  const projects = useIdx((s) => s.projects);
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const now = useNow(RENDERER.ageTickMs);
  const rows = useWhileStill(useWorkingRows());
  return (
    <Group id="working" label={C.working} ids={rows.map((r) => r.session.id)} cap={W.rows.working}
      row={(id) => {
        const r = rows.find((x) => x.session.id === id)!;
        const { projectId } = r.session;
        const name = sessionLabel(r.session);
        const where = place(projects[projectId]);
        const step = r.helpers > 0 ? C.helpers(r.helpers) : liveStepOf(store.getState(), id, now);
        return (
          <WorkRow key={id} session={r.session} selected={id === front} title={name} hover={[name, where, step].filter(Boolean).join(' \u00b7 ')} spoken={[name, where, C.working, step].filter(Boolean).join(', ')}
            look={id === front ? {} : peek.row({ sessionId: id, projectId, kind: 'working', startedAt: r.startedAt })}
            onClick={() => { if (front !== id) hintSwitch('chat'); void actions.openChat(projectId, id); }}
            leading={<AgentSlot session={r.session} />} meta={<End where={where} time={<RestAge at={r.startedAt} now={now} />} />} />
        );
      }} />
  );
}
