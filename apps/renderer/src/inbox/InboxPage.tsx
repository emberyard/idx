import { ReviewGroup } from './ReviewGroup';
import { useReviewRows } from '../work/useReviewRows';
import { byVerdict, useReviewVerdicts } from '../work/verdicts';
import { orderByProjectNewest } from '@idx/protocol/attention-inbox';
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { APPROVALS, keysFor, RENDERER } from '#config';
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStopChat } from '../chat/stopChat';
import { focusIsIdle } from '../chat/cardFocus';
import { cn } from '../lib/cn';
import { isEditableTarget } from '../lib/dom';
import { useElementWidth } from '../lib/useElementWidth';
import { usePageColumn } from '../shell/pageFrame';
import { useNow } from '../lib/useNow';
import { useProjectCardsSync } from '../projects/cards';
import { SidebarHold, useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { isListedProject, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { useShallow } from 'zustand/react/shallow';
import { Check, CheckCheck, CircleCheck, Loader2, X } from 'lucide-react';
import { Button, Card, EmptyState, Kbd, PageHeader, Row } from '../ui';
import { LaunchNotes } from './LaunchNotes';
import { formatAge } from '../lib/format';
import { AllowAllSafeButton, useAllowAllSafe } from '../approval/AllowAllSafeButton';
import { isLimitText } from '../accounts/limitText';
import { useAnswered } from './answered';
import { DoneRow } from './DoneRow';
import { InboxLimitsLine } from '../activity/InboxLimitsLine';
import { RunWatchLine } from '../runwatch/RunWatchLine';
import { HomeMaster } from '../home/HomeMaster';
import { HomeLinks } from './HomeLinks';
import { CutOffCard } from './CutOffCard';
import { ExtraLine, FinishedLine, GroupHead, NeedsLine, QuietLine, ReadyLine, WorkingLine } from './HomeRows';
import type { WorkUpdate } from '@idx/protocol/schemas';
import { useMasterOn, useReadyForReview, useWorkCountsByProject } from '../master/useMaster';
import { handoffText } from './handoff';
import { attentionBadge, inboxCounts } from '@idx/protocol/chat-facts';
import { type FeedItem, feedOf, type WorkerStamp } from './inboxFeed';
import { doneRows, listed, needsKind, quietMs, riskTier, startOfLocalDay, ticketRows, unsavedRows, walkOrder, queuedChatIds, workingRows } from './inboxModel';
import { lastSignal } from '../store/liveSignal';
import { NeedsRow } from './NeedsRow';
import { useDoneToday } from './useDoneToday';
import { usePendingRequests } from './usePendingRequests';
import { WorkingRow } from './WorkingRow';
import { useArrivals, useListFlip } from './listMotion';
import { useWorkingMessages } from './useWorkingMessages';
import { NewChatIcon, WarnIcon } from '../ui/icons';

const C = HOME_PAGE.copy;

/**
 * A waiting chat's answer button, on its opened card or (ticket 2019) on its line. A selection that landed there by itself (`keys` false)
 * never answers from the line: a key aimed at the card before must not start on this one.
 */
const CHAT_ATTR = 'data-session';
const rowButton = (sid: string, testId: string, keys: boolean): string => `:is([data-testid="inbox-row"]${keys ? ', [data-testid="home-needs-row"]' : ''})[${CHAT_ATTR}="${CSS.escape(sid)}"] [data-testid="${testId}"]`;

/** Rows keep their place while the pointer or focus is on the page (the sidebar's rule); new rows join at the end until it leaves. */
function useHeld<T>(rows: readonly T[], key: (r: T) => string): T[] {
  const by = useMemo(() => new Map(rows.map((r) => [key(r), r])), [rows, key]);
  const order = useStableOrder(rows.map(key));
  return order.flatMap((k) => (by.has(k) ? [by.get(k)!] : []));
}


/* ── Needs you ───────────────────────────────────────────────────────────────────────────────────────────── */

interface Ghost { entry: NeedsYouEntry; index: number; decision: 'allow' | 'deny'; /** The option picked, for a question. */ choice: string | undefined; height: number; since: number; /** Fading out: the row is going, its place closes up when the fade ends. */ leaving?: boolean }

/**
 * After an answer the row keeps its height and says what happened for `answeredLingerMs` (and while the pointer is in the column),
 * then leaves, so the rows below never jump under the pointer. A ghost is a row that left the list after the person answered it here.
 */
function useGhosts(entries: readonly NeedsYouEntry[], column: RefObject<HTMLElement | null>): Ghost[] {
  const prev = useRef<NeedsYouEntry[]>([]);
  const heights = useRef(new Map<string, number>());
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const pointerIn = useRef(false);
  const answered = useAnswered((s) => s.by);
  const clear = useAnswered((s) => s.clear);
  useLayoutEffect(() => {
    const root = column.current;
    if (root) for (const el of root.querySelectorAll<HTMLElement>('[data-testid="inbox-row"]')) heights.current.set(el.dataset.session!, el.offsetHeight);
  });
  useEffect(() => {
    const now = new Set(entries.map((e) => e.sessionId));
    const left = prev.current.map((e, index) => ({ e, index })).filter(({ e }) => !now.has(e.sessionId) && answered[e.sessionId] !== undefined && Date.now() - answered[e.sessionId]!.at < HOME_PAGE.answeredFreshMs);
    prev.current = [...entries];
    if (left.length === 0) return;
    setGhosts((g) => [...g, ...left.filter(({ e }) => !g.some((x) => x.entry.sessionId === e.sessionId))
      .map(({ e, index }): Ghost => ({ entry: e, index, decision: answered[e.sessionId]!.decision, choice: answered[e.sessionId]!.choice, height: Math.max(heights.current.get(e.sessionId) ?? 0, answered[e.sessionId]!.height), since: Date.now() }))]);
  }, [entries, answered]);
  // The pointer's place is read from the browser (`:hover`), not from enter / leave events: the listeners used to be added only after the first
  // answer, by which time the pointer had already entered the column, so it was never "in" and the card left under it after the linger.
  const inColumn = (): boolean => { const el = column.current; if (!el) return false; try { return el.matches(':hover') || pointerIn.current; } catch { return pointerIn.current; } };
  useEffect(() => {
    const el = column.current;
    const enter = (): void => { pointerIn.current = true; };
    const leave = (): void => { pointerIn.current = false; };
    el?.addEventListener('pointerenter', enter); el?.addEventListener('pointerleave', leave);
    return () => { el?.removeEventListener('pointerenter', enter); el?.removeEventListener('pointerleave', leave); };
  }, [column]);
  useEffect(() => {
    if (ghosts.length === 0) return;
    // An answered row keeps its place until the pointer is out of the column after the linger, or `answeredSettleMs` have passed (whichever is first),
    // so a second click can never land on the card that slid up. Rows that do move are disarmed for `APPROVALS.armMs` (see NeedsColumn).
    const sweep = (): void => {
      const t = Date.now();
      setGhosts((g) => {
        const due = g.filter((x) => !x.leaving && (t - x.since >= HOME_PAGE.answeredSettleMs || (t - x.since >= HOME_PAGE.answeredLingerMs && !inColumn())));
        if (due.length === 0) return g;
        return g.map((x) => (due.includes(x) ? { ...x, leaving: true } : x));
      });
    };
    const id = window.setInterval(sweep, HOME_PAGE.answeredLingerMs / 3);
    const el = column.current;
    el?.addEventListener('pointerleave', sweep);
    return () => { window.clearInterval(id); el?.removeEventListener('pointerleave', sweep); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ghosts.length, column]);
  const leavingKey = ghosts.filter((x) => x.leaving).map((x) => x.entry.sessionId).join(',');
  const ghostsNow = useRef(ghosts);
  ghostsNow.current = ghosts;
  useEffect(() => {
    if (leavingKey === '') return;
    const id = window.setTimeout(() => {
      // `clear` writes to a store other rows read: never from inside a state updater (that runs while React renders, and it warned "Cannot update a component while rendering").
      const gone = ghostsNow.current.filter((x) => x.leaving).map((x) => x.entry.sessionId);
      setGhosts((g) => g.filter((x) => !x.leaving));
      for (const sid of gone) clear(sid);
    }, HOME_PAGE.answeredLeaveMs);
    return () => window.clearTimeout(id);
  }, [leavingKey, clear]);
  // A note taken back (the host did not take the answer) takes its ghost with it.
  return ghosts.filter((x) => answered[x.entry.sessionId] !== undefined);
}

/** The answered row keeps its card and its place: who asked (project, chat) and what you did, in a word with its mark. It is what the card became, not an empty box. */
function GhostRow({ g, active }: { g: Ghost; active: boolean }) {
  const allowed = g.decision === 'allow';
  const Mark = allowed ? Check : X;
  return (
    <li data-testid="inbox-row-answered" data-session={g.entry.sessionId} data-decision={g.decision} data-active={active || undefined} data-leaving={g.leaving || undefined} style={{ minHeight: g.height }}
      className={cn('row-leave flex flex-col', active && 'row-current')}>
      <Card className="flex flex-1 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2 type-meta text-muted-foreground">
        <span className="header-title min-w-0 flex-1 truncate">{sessionLabel(g.entry.session)}</span>
      </div>
      <p role="status" className={cn('flex items-center gap-2 text-sm font-medium', allowed ? 'text-ok-text' : 'text-muted-foreground')}>
        <Mark aria-hidden className="size-icon-sm shrink-0" /><span>{g.choice !== undefined ? C.answered(g.choice) : allowed ? C.allowed : C.denied}</span>
      </p>
      </Card>
    </li>
  );
}

function NeedsGroup({ list, extras, fetched, now, activeKey, keysLive, onCopied, copied }: {
  list: readonly NeedsYouEntry[]; extras: readonly FeedItem[]; fetched: ReadonlySet<string>; now: number; activeKey: string | null; keysLive: boolean; onCopied(ok: boolean): void;
  /** The "Copied" / "Could not copy" note of Copy handoff (true / false; null = nothing to say). */ copied: boolean | null;
}) {
  const sorted = useMemo(() => orderByProjectNewest(list.map((e) => ({ ...e, id: e.sessionId, at: e.since }))), [list]);
  const entries = useHeld(sorted, (e) => e.sessionId);
  const column = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const ghosts = useGhosts(entries, column);
  const arrivals = useArrivals(entries.map((e) => e.sessionId));
  // Answer opens the full request card under the line (the card keeps every guard: arming, risk, undo). Open leaves for the chat.
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string): void => setOpenIds((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const shape = `${entries.map((e) => e.sessionId).join(',')}|${ghosts.map((g) => g.entry.sessionId).join(',')}`;
  useListFlip(listRef, shape);
  const seen = useRef(shape);
  const [disarmed, setDisarmed] = useState(false);
  useLayoutEffect(() => {
    if (seen.current === shape) return;
    seen.current = shape;
    setDisarmed(true);
    const id = window.setTimeout(() => setDisarmed(false), APPROVALS.armMs);
    return () => window.clearTimeout(id);
  }, [shape]);
  const showProject = new Set(entries.map((e) => e.projectId)).size > 1;
  const answerable = (e: NeedsYouEntry): boolean => { const r = e.waiting.requests[0]; const k = needsKind(e.waiting, fetched); return !(r && (k === 'tool' || k === 'edit') && riskTier(r) === 'high'); };
  const focusId = activeKey?.startsWith('n:') ? activeKey.slice(2) : activeKey === null ? (entries.find(answerable) ?? entries[0])?.sessionId : undefined;
  const items: ReactNode[] = [];
  for (const e of entries) {
    const kind = needsKind(e.waiting, fetched);
    const isOpen = openIds.has(e.sessionId);
    items.push(<NeedsLine key={e.sessionId} entry={e} kind={kind} now={now} active={activeKey === `n:${e.sessionId}`} open={isOpen} primary={e.sessionId === focusId} disarmed={disarmed} onToggle={() => toggle(e.sessionId)} />);
    if (isOpen) items.push(
      <ul key={`card:${e.sessionId}`} data-testid="home-answer-card" className="flex flex-col px-2 pb-3">
        <NeedsRow entry={e} kind={kind} now={now} active={activeKey === `n:${e.sessionId}`} listen={keysLive} disarmed={disarmed} arrived={arrivals.has(e.sessionId)} showProject={showProject} primary={e.sessionId === focusId} onCopied={onCopied} />
      </ul>,
    );
  }
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) items.splice(Math.min(g.index, items.length), 0, <GhostRow key={`g:${g.entry.sessionId}`} g={g} active={activeKey === `n:${g.entry.sessionId}`} />);
  for (const x of extras) items.push(<ExtraLine key={x.id} kind={x.kind} sessionId={x.sessionId} projectId={x.projectId} title={x.title} body={x.body} at={x.at} now={now} />);
  const count = list.length + extras.length;
  return (
    <section ref={column} aria-label={C.columns.needs} data-testid="inbox-col-needs" className="flex min-w-0 flex-col">
      <div className="flex items-center gap-3">
        <GroupHead id="needs" label={C.columns.needs} count={count} amber />
        <span className="ml-auto flex items-center gap-3">
          {copied !== null ? <span role="status" className="type-caption text-muted-foreground">{copied ? C.copied : C.copyFailed}</span> : null}
          <AllowAllSafeButton />
        </span>
      </div>
      {items.length === 0 ? <QuietLine id="needs" text={C.list.emptyNeeds} /> : <ul ref={listRef} className="flex flex-col">{items}</ul>}
    </section>
  );
}

function WorkingGroup({ rows, activeKey }: { rows: ReturnType<typeof workingRows>; activeKey: string | null }) {
  // The one clock for every working row: this group redraws once a second, nothing above it does.
  const now = useNow(RENDERER.clockTickMs);
  const held = useHeld(rows, (r) => r.session.id);
  const [all, setAll] = useState(false);
  const shown = all ? held : held.slice(0, HOME_PAGE.workingShown);
  const hidden = held.length - shown.length;
  const listRef = useRef<HTMLUListElement>(null);
  useListFlip(listRef, shown.map((r) => r.session.id).join(','));
  useWorkingMessages(shown.map((r) => r.session.id));
  // A group with nothing in it is left out.
  if (held.length === 0) return null;
  return (
    <section aria-label={C.columns.working} data-testid="inbox-col-working" className="flex min-w-0 flex-col">
      <GroupHead id="working" label={C.columns.working} count={held.length} />
      <ul ref={listRef} className="flex flex-col">
        {shown.map((r) => <WorkingLine key={r.session.id} row={r} now={now} active={activeKey === `w:${r.session.id}`} />)}
        {hidden > 0 || all ? <li><Row variant="list" size="sm" title={all ? C.less : C.more(hidden)} leading={<span aria-hidden />} onClick={() => setAll((v) => !v)} controlProps={{ 'data-testid': 'inbox-working-more' }} /></li> : null}
      </ul>
    </section>
  );
}

function DoneGroup({ rows, ready, now, activeKey }: { rows: ReturnType<typeof doneRows>; ready: readonly WorkUpdate[]; now: number; activeKey: string | null }) {
  const held = useHeld(rows, (r) => r.session.id);
  const [all, setAll] = useState(false);
  // Rows are held still under the pointer, so a chat that finishes then joins at the end: it must not be folded away there. It shows below the others until the hold ends.
  const newest = new Set(rows.slice(0, HOME_PAGE.doneShown).map((r) => r.session.id));
  const shown = all ? held : held.filter((r, i) => i < HOME_PAGE.doneShown || newest.has(r.session.id));
  const hidden = held.length - shown.length;
  const listRef = useRef<HTMLUListElement>(null);
  useListFlip(listRef, shown.map((r) => r.session.id).join(','));
  if (rows.length === 0 && ready.length === 0) return null;
  return (
    <section aria-label={C.columns.done} data-testid="inbox-col-done" className="flex min-w-0 flex-col">
      <GroupHead id="done" label={C.columns.done} count={rows.length + ready.length} />
      <ul ref={listRef} className="flex flex-col">
        {ready.map((u) => <ReadyLine key={`ready:${u.itemId}`} update={u} now={now} />)}
        {shown.map((r) => <FinishedLine key={r.session.id} row={r} now={now} active={activeKey === `d:${r.session.id}`} />)}
        {hidden > 0 || all ? <li><Row variant="list" size="sm" title={all ? C.less : C.more(hidden)} leading={<span aria-hidden />} onClick={() => setAll((v) => !v)} controlProps={{ 'data-testid': 'inbox-done-more' }} /></li> : null}
      </ul>
    </section>
  );
}

/* ── the page ────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * ticket 1179 (item 4): nothing waiting, nothing working, nothing done. This is the first thing a fresh install shows, so it is a page, not a bare line:
 * what an empty Inbox means, and ONE next step: start a chat in a project, or add a project when there is none (or open Projects when none is open).
 */
function CalmEmpty() {
  const actions = useActions();
  const hasProjects = useIdx((st) => Object.values(st.projects).some(isListedProject));
  const front = useIdx((st) => st.windowProjectIds.find((id) => st.projects[id] && !st.projects[id]!.quick) ?? null);
  const kind = !hasProjects ? 'first' : front === null ? 'closed' : 'calm';
  // ticket 1259 (large display): what the page holds, one next step, and beside them a small Inbox in use (invented rows), not a lone line in a field.
  return (
    <div data-testid="home-next" data-home-next={kind} className="flex min-h-0 flex-1 flex-col">
      <EmptyState variant="page" icon={kind === 'first' ? NewChatIcon : CircleCheck} title={kind === 'first' ? C.calm.noProjectTitle : C.calm.title} description={kind === 'first' ? C.calm.noProjectMeaning : C.calm.meaning}
        benefits={C.calm.explain.map((x) => ({ icon: EXPLAIN_ICON[x.id], text: `${x.word}: ${x.line}` }))}
        action={kind === 'first'
          ? <Button variant="primary" data-testid="home-start-chat" onClick={() => void actions.newChat()}>{C.calm.startChat}<Kbd keys={keysFor('chat.new')} tone="on-primary" /></Button>
          : kind === 'closed'
            ? <Button variant="primary" data-testid="home-projects" onClick={() => actions.openProjects()}>{C.openProjects}</Button>
            : <Button variant="primary" data-testid="home-start-chat" onClick={() => void actions.newChatInProject(front!)}>{C.calm.startChat}<Kbd keys={keysFor('chat.new')} tone="on-primary" /></Button>} />
    </div>
  );
}

const EXPLAIN_ICON = { needs: WarnIcon, working: Loader2, done: CheckCheck } as const;

/** Queued workers and workers that need you. A missing method is an empty list. */
function useWaitingWorkers(): WorkerStamp[] {
  const client = useClient();
  const connection = useIdx((s) => s.connection);
  const needsKey = useNeedsYouList().map((e) => e.sessionId).join(',');
  const [rows, setRows] = useState<WorkerStamp[]>([]);
  useEffect(() => {
    if (connection !== 'open') return;
    let alive = true;
    const run = (): void => {
      void client.call('orchestration.waiting', {}).then((r) => { if (alive) setRows(r.rows); }).catch(() => { if (alive) setRows([]); });
    };
    run();
    const id = window.setInterval(run, 20_000);
    return () => { alive = false; window.clearInterval(id); };
  }, [client, connection, needsKey]);
  return rows;
}

function Body() {
  const store = useIdxStore();
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const cards = useIdx((s) => s.projectCards);
  const needsList = useNeedsYouList();
  const fetched = usePendingRequests(needsList);
  const done = useDoneToday();
  const allowAll = useAllowAllSafe();
  // ticket 1328: a chat stopped at a usage limit needs you, but it did not fail: it is not counted or toned as a failure.
  const failedList = useMemo(() => needsList.filter((e) => needsKind(e.waiting, fetched) === 'error' && !isLimitText(e.session.lastError)), [needsList, fetched]);
  const sortedNeeds = useMemo(() => orderByProjectNewest(needsList.map((e) => ({ ...e, id: e.sessionId, at: e.since }))), [needsList]);
  const workers = useWaitingWorkers();
  const limits = useIdx((s) => s.resumeAt);
  const queuedList = useIdx(useShallow((s) => queuedChatIds(s.messages)));
  const queuedIds = useMemo(() => new Set(queuedList), [queuedList]);
  const waitingIds = useMemo(() => new Set(needsList.map((e) => e.sessionId)), [needsList]);
  const chatAgents = useIdx((s) => s.chatAgents);
  // ticket 1620: the host's own list of working chats (the one the project cards count), read once here and handed to the Home box, so the two cannot disagree.
  const masterOn = useMasterOn();
  const countRows = useWorkCountsByProject(masterOn);
  const hostWorking = useMemo(() => new Set((countRows ?? []).flatMap((r) => r.workingChats)), [countRows]);
  const working = useMemo(() => workingRows({ sessions, projects, pendingArchive, waiting: waitingIds, queued: queuedIds, agents: chatAgents, hostWorking }), [sessions, projects, pendingArchive, waitingIds, queuedIds, chatAgents, hostWorking]);
  const busy = useMemo(() => new Set([...waitingIds, ...working.map((w) => w.session.id)]), [waitingIds, working]);
  const snoozes = useIdx((s) => s.snoozes);
  const parked = usePrefs((p) => p.parked);
  const away = useMemo(() => new Set([...Object.keys(snoozes), ...Object.keys(parked)]), [snoozes, parked]);
  // ticket 1602: work items whose owner chat finished its turn today with nothing pending and nothing running are "Ready for review" in Finished today (the host's own word, `work.updates`). A chat already listed there keeps its own row and its Review.
  const readyAll = useReadyForReview(startOfLocalDay(now), masterOn);
  const doneList = useMemo(() => doneRows(done.results, { sessions, projects, pendingArchive, attention, busy, queued: queuedIds, away }), [done.results, sessions, projects, pendingArchive, attention, busy, queuedIds, away]);
  const ready = useMemo(() => readyAll.filter((u) => u.sessionId === null || (!doneList.some((d) => d.session.id === u.sessionId) && !busy.has(u.sessionId) && sessions[u.sessionId]?.archived !== true)), [readyAll, doneList, busy, sessions]);
  const extras = useMemo(() => feedOf({
    needs: sortedNeeds,
    results: done.results,
    limits: Object.values(limits).filter((l) => l.state === 'waiting'),
    workers,
  }).filter((r) => r.kind === 'limit' || r.kind === 'worker'), [sortedNeeds, done.results, limits, workers]);
  const unsaved = useMemo(() => unsavedRows({ cards, projects }), [cards, projects]);
  const tickets = useMemo(() => ticketRows(Object.values(sessions).filter((x) => listed(x, { projects, pendingArchive })), { waiting: waitingIds, attention, now }), [sessions, projects, pendingArchive, waitingIds, attention, now]);

  // The keyboard: one row at a time across the columns, top to bottom (Needs you, Working, Done today).
  const reviewable = useReviewRows();
  // ticket 1960: a result that asks something or failed a check leads the list, and the arrow keys walk the same order.
  const verdicts = useReviewVerdicts(reviewable);
  const review = useMemo(() => byVerdict(reviewable, verdicts), [reviewable, verdicts]);
  // ticket 1931: a result still to review is listed there, not again among the day's finished ones.
  const finished = useMemo(() => doneList.filter((d) => !review.some((r) => r.session.id === d.session.id)), [doneList, review]);
  const order = useMemo(() => walkOrder(sortedNeeds.map((e) => e.sessionId), review.map((r) => r.session.id), working.map((w) => w.session.id), finished.map((d) => d.session.id)), [sortedNeeds, review, working, finished]);
  const [activeKey, setActive] = useState<string | null>(null);
  const [keysLive, setKeysLive] = useState(true);
  const lastIndex = useRef(0);
  const holdRef = useRef<string | null>(null);
  const answeredBy = useAnswered((s) => s.by);
  const vacated = activeKey !== null && !order.includes(activeKey);
  const holding = vacated && answeredBy[activeKey.slice(2)] !== undefined;
  // While the answered card is still on screen, selection stays on it. The index it left is the next card, and only after the settle.
  // An answered request hands the selection to the next waiting card; when it was the last one, to the card above it (never to a Working row).
  const after = (key: string): string | null => {
    const waitingKeys = key.startsWith('n:') ? order.filter((k) => k.startsWith('n:')) : [];
    return waitingKeys.length > 0 ? waitingKeys[Math.min(lastIndex.current, waitingKeys.length - 1)]! : order[Math.min(lastIndex.current, Math.max(0, order.length - 1))] ?? null;
  };
  const live = holding ? activeKey : activeKey !== null && order.includes(activeKey) ? activeKey : activeKey === null ? null : after(activeKey);
  if (holding && activeKey) holdRef.current = activeKey;
  if (live !== null && order.includes(live)) lastIndex.current = order.indexOf(live);
  useEffect(() => {
    if (!activeKey || order.includes(activeKey)) return;
    if (answeredBy[activeKey.slice(2)]) return;
    if (holdRef.current !== activeKey) return;
    holdRef.current = null;
    // The next card is selected, and it is not armed: a number key does nothing until j / k or an arrow moves the selection.
    setKeysLive(false);
    setActive(after(activeKey));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `after` reads this render's order
  }, [activeKey, order, answeredBy]);
  const [copied, setCopied] = useState<boolean | null>(null);
  const markCopied = useCallback((ok: boolean) => setCopied(ok), []);
  useEffect(() => {
    if (copied === null) return;
    const id = window.setTimeout(() => setCopied(null), HOME_PAGE.copiedMs);
    return () => window.clearTimeout(id);
  }, [copied]);
  const liveRef = useRef({ live, order, sessions, projects, keysLive });
  liveRef.current = { live, order, sessions, projects, keysLive };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const { live: cur, order: o, sessions: ss, projects: ps, keysLive: keys } = liveRef.current;
      const inside = e.target instanceof Element && e.target.closest('[data-home-page]') !== null;
      if (isEditableTarget(e.target) || (!focusIsIdle() && !inside) || store.getState().paletteOpen) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        const undo = document.querySelector<HTMLElement>('[data-home-page] [data-testid="approval-undo"]');
        if (undo) { e.preventDefault(); undo.click(); }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const move = (d: number): void => {
        e.preventDefault();
        if (o.length === 0) return;
        setKeysLive(true);
        const at = cur === null ? -1 : o.indexOf(cur);
        // No selection yet: the first down lands on the first card. Sitting on an answered card that has left the list: down lands on the card that took its place.
        const land = at < 0
          ? (cur === null ? (d > 0 ? 0 : o.length - 1) : (d > 0 ? Math.min(lastIndex.current, o.length - 1) : Math.max(0, lastIndex.current - 1)))
          : Math.min(o.length - 1, Math.max(0, at + d));
        setActive(o[land]!);
      };
      if (e.key === 'j' || e.key === 'ArrowDown') { move(1); return; }
      if (e.key === 'k' || e.key === 'ArrowUp') { move(-1); return; }
      if (e.key === 'a' || e.key === 'A') {
        if (e.repeat || (!inside && !focusIsIdle())) return; // ticket 2019: a held key never walks on to a second press
        e.preventDefault();
        const sid = cur?.startsWith('n:') ? cur.slice(2) : '';
        // During the Undo window the next press is Send now, as on the card.
        const allow = sid && !e.shiftKey && e.key === 'a' ? document.querySelector<HTMLElement>(rowButton(sid, 'approval-allow', keys)) ?? document.querySelector<HTMLElement>(rowButton(sid, 'approval-send-now', keys)) : null;
        if (allow) allow.click();
        else if (sid && !e.shiftKey && e.key === 'a') {
          // A row already answered takes no more: the key must not reach past it to Allow all safe.
          const row = `[data-session="${CSS.escape(sid)}"]`;
          if (document.querySelector(`[data-testid="inbox-row-answered"]${row}, ${row} [data-testid="approval-send-now"], ${row} [data-testid="approval-sent"]`)) return;
          // The card is closed: the first press opens it (Answer); the next press allows.
          const answer = document.querySelector<HTMLElement>(`[data-testid="home-needs-row"][data-session="${CSS.escape(sid)}"] [data-testid="home-answer"]`);
          if (answer) answer.click(); else allowAll.open();
        } else allowAll.open();
        return;
      }
      if (e.key === 'd' || e.key === 'D') {
        if (e.repeat || (!inside && !focusIsIdle()) || e.shiftKey) return;
        const sid = cur?.startsWith('n:') ? cur.slice(2) : '';
        const deny = sid ? document.querySelector<HTMLElement>(rowButton(sid, 'approval-deny', keys)) : null;
        if (!deny) return;
        e.preventDefault();
        deny.click();
        return;
      }
      // With no row picked yet, Enter on a focused Needs you line (where the Inbox key lands) opens that chat.
      const onLine = e.key === 'Enter' && e.target instanceof HTMLElement && e.target.matches('[data-testid="home-needs-row"]') ? e.target.dataset.session : undefined;
      const id = cur?.slice(2) ?? onLine;
      if (id === undefined) return;
      const s = ss[id];
      if (!s) return;
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); void actions.openChat(s.projectId, id); }
      else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        if (!navigator.clipboard?.writeText) { markCopied(false); return; }
        void navigator.clipboard.writeText(handoffText(s, ps[s.projectId])).then(() => markCopied(true), () => markCopied(false));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, allowAll, markCopied, store]);

  const nothing = needsList.length === 0 && review.length === 0 && working.length === 0 && doneList.length === 0 && ready.length === 0 && unsaved.length === 0 && tickets.length === 0 && extras.length === 0;
  const badge = attentionBadge(needsList.length, failedList.length);
  const counts = inboxCounts(badge.count, failedList.length, working.length, doneList.length + ready.length);
  if (nothing && done.loaded) {
    return (
      <div className="flex min-h-0 w-full flex-1 flex-col px-page-gutter pb-12 pt-8">
        <PageHeader testId="inbox-header" title={C.title} description={<><InboxLimitsLine /><RunWatchLine /></>} />
        <LaunchNotes />
        <CutOffCard />
        <HomeMaster rows={countRows} />
        <CalmEmpty />
      </div>
    );
  }
  return (
    <>
      <p data-testid="inbox-counts" aria-live="polite" className="sr-only">{counts}</p>
      <div data-testid="inbox-columns" data-columns={1} className="scrollbar-gutter-stable flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex w-full min-w-0 flex-col gap-6 px-page-gutter pb-12 pt-8">
          <PageHeader testId="inbox-header" title={C.title} description={<><InboxLimitsLine /><RunWatchLine /></>} />
        <LaunchNotes />
          <CutOffCard />
          <HomeMaster rows={countRows} />
          <div data-testid="home-list" className="flex min-w-0 flex-col gap-6">
            <NeedsGroup list={sortedNeeds} extras={extras} fetched={fetched} now={now} activeKey={live} keysLive={keysLive} onCopied={markCopied} copied={copied} />
            <ReviewGroup rows={review} verdicts={verdicts} done={doneList} now={now} activeKey={live} />
            <WorkingGroup rows={working} activeKey={live} />
            <DoneGroup rows={finished} ready={ready} now={now} activeKey={live} />
          </div>
          <HomeLinks unsaved={unsaved} tickets={tickets} now={now} />
        </div>
      </div>
    </>
  );
}

/**
 * ticket 1163 / ticket 1931: the Inbox, the page the person opens to check what waits for him. Its groups, always in this order: Needs you
 * (answerable in place), To review, Working (one live line each), Done today (what happened, and a way into the changes). The page reads the store plus
 * two host calls and keeps no clock of its own per row. The view id is still `home`; `data-home-page` stays on the root (live scripts use it).
 */
export function InboxPage() {
  const client = useClient();
  const store = useIdxStore();
  const root = useRef<HTMLElement>(null);
  const width = useElementWidth(root);
  const hold = useSidebarHold(root);
  useEffect(() => { void loadAllSessions(client, store); }, [client, store]);
  useProjectCardsSync();
  return (
    <SidebarHold.Provider value={hold}>
      <section ref={root} aria-label={C.title} data-testid="inbox-page" data-home-page data-flip-deep="parts" data-width={width ?? undefined} className="@container flex h-full min-h-0 min-w-0 w-full flex-col">
        <Body />
      </section>
    </SidebarHold.Provider>
  );
}
