import { attentionBadge, inboxCounts } from '@idx/protocol/chat-facts';
import { HOME_PAGE } from '@idx/protocol/config-home';
import type { ChatResult, WorkUpdate } from '@idx/protocol/schemas';
import { APPROVALS, RENDERER, WORDS } from '#config';
import { CircleHelp } from 'lucide-react';
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isLimitText } from '../accounts/limitText';
import { AllowAllSafeButton, useAllowAllSafe } from '../approval/AllowAllSafeButton';
import { focusIsIdle } from '../chat/cardFocus';
import { HomeMaster } from '../home/HomeMaster';
import { openShortcutsGuide } from '../keys/guideStore';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { isEditableTarget } from '../lib/dom';
import { useElementWidth } from '../lib/useElementWidth';
import { useNow } from '../lib/useNow';
import { useMasterOn, useReadyForReview, useWorkCountsByProject } from '../master/useMaster';
import { useProjectCardsSync } from '../projects/cards';
import { useHeaderSlot } from '../shell/headerSlot';
import { SidebarHold, useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { usePrefs } from '../theme/prefs';
import { IconButton, Row, Tooltip } from '../ui';
import { landOn, type ReviewRow } from '../work/review';
import { useReviewRows } from '../work/useReviewRows';
import { byVerdict, isQuietResult, useReviewResults } from '../work/verdicts';
import { useAnswered } from './answered';
import { CutOffCard } from './CutOffCard';
import { DoneRow } from './DoneRow';
import { handoffText } from './handoff';
import { type FeedItem, feedOf, type WorkerStamp } from './inboxFeed';
import { InboxCalm, InboxFolds } from './InboxFolds';
import { InboxMenu } from './InboxMenu';
import { doneRows, type DoneRow as DoneModel, listed, needsKind, queuedChatIds, startOfLocalDay, ticketRows, unsavedRows, walkOrder, type WorkingRow as WorkingModel, workingRows } from './inboxModel';
import { InboxReader, SheetHeader } from './InboxReader';
import { BesideContext, GroupHead, InboxRow, rowTitle } from './InboxRow';
import { LaunchNotes } from './LaunchNotes';
import { useArrivals, useListFlip } from './listMotion';
import { ExtraRow, NeedsRow } from './NeedsRow';
import { ReviewGroup, useMarkReviewed } from './ReviewGroup';
import { useDoneToday } from './useDoneToday';
import { usePendingRequests } from './usePendingRequests';
import { useWorkingMessages } from './useWorkingMessages';
import { WorkingRow } from './WorkingRow';

const C = HOME_PAGE.copy;
const W = WORDS.inbox;

type Pick = (sessionId: string, key: boolean) => void;

/** Rows keep their place while the pointer or focus is on the page (the sidebar's rule); new rows join at the end until it leaves. */
function useHeld<T>(rows: readonly T[], key: (r: T) => string): T[] {
  const by = useMemo(() => new Map(rows.map((r) => [key(r), r])), [rows, key]);
  const order = useStableOrder(rows.map(key));
  return order.flatMap((k) => (by.has(k) ? [by.get(k)!] : []));
}

/**
 * Which of `now` stand under the one line. While the pointer is on the list a chat may leave it (it has something to say again), and none joins, so no
 * row goes from under a click. The keyboard holds only the row it is on: a press goes to that row, wherever it stands.
 */
function useHeldFold(now: ReadonlySet<string>, list: RefObject<HTMLElement | null>): ReadonlySet<string> {
  const holding = useSidebarHold(list, false);
  const [held, setHeld] = useState(now);
  const on = document.activeElement?.closest<HTMLElement>('[data-testid="inbox-review-row"]')?.dataset.session;
  const next = new Set([...now].filter((id) => held.has(id) || (!holding && id !== on)));
  if (next.size !== held.size || [...next].some((id) => !held.has(id))) setHeld(next);
  return next;
}

/* ── Needs you ───────────────────────────────────────────────────────────────────────────────────────────── */

interface Ghost { entry: NeedsYouEntry; index: number; decision: 'allow' | 'deny'; height: number; since: number; /** Fading out: the row is going, its place closes up when the fade ends. */ leaving?: boolean }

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
    if (root) for (const el of root.querySelectorAll<HTMLElement>('[data-testid="home-needs-row"]')) heights.current.set(el.dataset.session!, el.offsetHeight);
  });
  useEffect(() => {
    const now = new Set(entries.map((e) => e.sessionId));
    const left = prev.current.map((e, index) => ({ e, index })).filter(({ e }) => !now.has(e.sessionId) && answered[e.sessionId] !== undefined && Date.now() - answered[e.sessionId]!.at < HOME_PAGE.answeredFreshMs);
    prev.current = [...entries];
    if (left.length === 0) return;
    setGhosts((g) => [...g, ...left.filter(({ e }) => !g.some((x) => x.entry.sessionId === e.sessionId))
      .map(({ e, index }): Ghost => ({ entry: e, index, decision: answered[e.sessionId]!.decision, height: Math.max(heights.current.get(e.sessionId) ?? 0, answered[e.sessionId]!.height), since: Date.now() }))]);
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

/** An answered row keeps its place and says what you did; it is what the row became, not an empty box. */
function GhostRow({ g }: { g: Ghost }) {
  const allowed = g.decision === 'allow';
  return (
    <li data-testid="inbox-row-answered" data-session={g.entry.sessionId} data-decision={g.decision} data-leaving={g.leaving || undefined} style={{ minHeight: g.height }} className="row-leave flex flex-col justify-center">
      <InboxRow testId="inbox-answered-line" sessionId={g.entry.sessionId} title={rowTitle(g.entry.session)} onPick={() => undefined}
        end={<span role="status">{allowed ? C.allowed : C.denied}</span>} />
    </li>
  );
}

function NeedsGroup({ entries, extras, fetched, now, picked, beside, onPick, onWhole }: { entries: readonly NeedsYouEntry[]; extras: readonly FeedItem[]; fetched: ReadonlySet<string>; now: number; picked: string | null; beside: boolean; onPick: Pick; onWhole(sessionId: string): void }) {
  const column = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const ghosts = useGhosts(entries, column);
  const arrivals = useArrivals(entries.map((e) => e.sessionId));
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
  const items: ReactNode[] = entries.map((e) => (
    <NeedsRow key={e.sessionId} entry={e} kind={needsKind(e.waiting, fetched)} now={now} selected={picked === e.sessionId} open={beside && picked === e.sessionId} disarmed={disarmed} arrived={arrivals.has(e.sessionId)} onPick={onPick} onWhole={onWhole} />
  ));
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) items.splice(Math.min(g.index, items.length), 0, <GhostRow key={`g:${g.entry.sessionId}`} g={g} />);
  for (const x of extras) items.push(<ExtraRow key={x.id} x={x} now={now} selected={picked === x.sessionId} onPick={onPick} />);
  // A group with nothing in it is left out; the column stays, so a pointer resting there keeps an answered row in its place.
  return (
    <section ref={column} aria-label={W.needs} data-testid="inbox-col-needs" className="flex min-w-0 flex-col">
      {items.length > 0 ? <GroupHead id="needs" label={W.needs} count={entries.length + extras.length}><AllowAllSafeButton /></GroupHead> : <AllowAllSafeButton className="self-end" />}
      <ul ref={listRef} className="flex flex-col">{items}</ul>
    </section>
  );
}

function WorkingGroup({ rows, picked, onPick, head = true }: { rows: readonly WorkingModel[]; picked: string | null; onPick: Pick; head?: boolean }) {
  // The one clock for every working row: this group redraws once a second, nothing above it does.
  const now = useNow(RENDERER.clockTickMs);
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, HOME_PAGE.workingShown);
  const hidden = rows.length - shown.length;
  const listRef = useRef<HTMLUListElement>(null);
  useListFlip(listRef, shown.map((r) => r.session.id).join(','));
  useWorkingMessages(shown.map((r) => r.session.id));
  if (rows.length === 0) return null;
  return (
    <section aria-label={W.working} data-testid="inbox-col-working" className="flex min-w-0 flex-col">
      {head ? <GroupHead id="working" label={W.working} count={rows.length} /> : null}
      <ul ref={listRef} className="flex flex-col">
        {shown.map((r) => <WorkingRow key={r.session.id} row={r} now={now} selected={picked === r.session.id} onPick={onPick} />)}
        {hidden > 0 || all ? <li><Row variant="list" size="sm" title={all ? C.less : C.more(hidden)} leading={<span aria-hidden />} onClick={() => setAll((v) => !v)} controlProps={{ 'data-testid': 'inbox-working-more' }} /></li> : null}
      </ul>
    </section>
  );
}

/** The day's results already looked at, once its fold is opened. */
function DoneGroup({ rows, now, picked, onPick, onClose, head = true }: { rows: readonly DoneModel[]; now: number; picked: string | null; onPick: Pick; onClose(): void; head?: boolean }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={W.reviewedToday} data-testid="inbox-col-done" className="flex min-w-0 flex-col">
      {head ? <GroupHead id="done" label={W.reviewedToday} count={rows.length} onFold={onClose} /> : null}
      <ul className="flex flex-col">{rows.map((r) => <DoneRow key={r.session.id} row={r} now={now} selected={picked === r.session.id} onPick={onPick} />)}</ul>
    </section>
  );
}

/* ── the page ────────────────────────────────────────────────────────────────────────────────────────────── */

/** The page's name and its keys, in the sheet's header, over the list; the reader draws its own header after them. */
function ListHead({ page, listPx }: { page: RefObject<HTMLElement | null>; listPx: number | null }) {
  const slot = useHeaderSlot((s) => s.el);
  const [inset, setInset] = useState(0);
  // The header leaves room for the window's buttons when the sidebar is away: the list's edge is measured from where the words start.
  useLayoutEffect(() => { if (slot && page.current) setInset(Math.round(slot.getBoundingClientRect().left - page.current.getBoundingClientRect().left)); });
  return (
    <div data-testid="inbox-header" style={listPx === null ? undefined : { width: Math.max(0, listPx - inset) }} className={cn('flex min-w-0 items-center self-stretch', listPx === null ? 'flex-1 pr-2' : 'shrink-0 pr-4')}>
      <h1 className="min-w-0 flex-1 truncate chat-title text-foreground">{C.title}</h1>
      <Tooltip label={W.keysHelp} side="bottom"><IconButton size="sm" variant="quiet" className="app-no-drag" label={W.keysHelp} data-testid="inbox-keys" onClick={() => openShortcutsGuide()}><CircleHelp aria-hidden /></IconButton></Tooltip>
    </div>
  );
}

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

const NO_READY: readonly WorkUpdate[] = [];
const NO_ROWS: readonly ReviewRow[] = [];
/** The first match that is drawn: a request waiting behind another one stays mounted, hidden, and no key may answer it. */
const onScreen = (selector: string): HTMLElement | null => [...document.querySelectorAll<HTMLElement>(selector)].find((x) => x.closest('[hidden]') === null) ?? null;
const byChat = (r: { session: { id: string } }): string => r.session.id;

function Body({ page, list, beside, listPx }: { page: RefObject<HTMLElement | null>; list: RefObject<HTMLDivElement | null>; /** There is room for the picked chat beside the list. */ beside: boolean; listPx: number }) {
  const store = useIdxStore();
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const cards = useIdx((s) => s.projectCards);
  // ticket 2035: the one that has waited longest first, the order of `needsYou.ts`.
  const needsList = useNeedsYouList();
  const fetched = usePendingRequests(needsList);
  const done = useDoneToday();
  const allowAll = useAllowAllSafe();
  // ticket 1328: a chat stopped at a usage limit needs you, but it did not fail: it is not counted as a failure.
  const failedCount = useMemo(() => needsList.filter((e) => needsKind(e.waiting, fetched) === 'error' && !isLimitText(e.session.lastError)).length, [needsList, fetched]);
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
  const workingNow = useMemo(() => workingRows({ sessions, projects, pendingArchive, waiting: waitingIds, queued: queuedIds, agents: chatAgents, hostWorking }), [sessions, projects, pendingArchive, waitingIds, queuedIds, chatAgents, hostWorking]);
  const busy = useMemo(() => new Set([...waitingIds, ...workingNow.map(byChat)]), [waitingIds, workingNow]);
  const snoozes = useIdx((s) => s.snoozes);
  const parked = usePrefs((p) => p.parked);
  const away = useMemo(() => new Set([...Object.keys(snoozes), ...Object.keys(parked)]), [snoozes, parked]);
  const readyAll = useReadyForReview(startOfLocalDay(now), masterOn);
  const doneList = useMemo(() => doneRows(done.results, { sessions, projects, pendingArchive, attention, busy, queued: queuedIds, away }), [done.results, sessions, projects, pendingArchive, attention, busy, queuedIds, away]);
  const extras = useMemo(() => feedOf({ needs: needsList, results: done.results, limits: Object.values(limits).filter((l) => l.state === 'waiting'), workers }).filter((r) => r.kind === 'limit' || r.kind === 'worker'), [needsList, done.results, limits, workers]);
  const unsaved = useMemo(() => unsavedRows({ cards, projects }), [cards, projects]);
  const tickets = useMemo(() => ticketRows(Object.values(sessions).filter((x) => listed(x, { projects, pendingArchive })), { waiting: waitingIds, attention, now }), [sessions, projects, pendingArchive, waitingIds, attention, now]);

  const reviewable = useReviewRows();
  // ticket 1960: a result that asks something or failed a check leads the list, and the keys walk the same order.
  const results: ReadonlyMap<string, ChatResult> = useReviewResults(reviewable);
  const reviewNow = useMemo(() => byVerdict(reviewable, results), [reviewable, results]);
  // A work item already listed under its own chat is not listed twice (the host's own word, `work.updates`).
  const ready = useMemo(() => { const kept = readyAll.filter((u) => u.sessionId === null || (!reviewNow.some((r) => r.session.id === u.sessionId) && !doneList.some((d) => d.session.id === u.sessionId) && !busy.has(u.sessionId) && sessions[u.sessionId]?.archived !== true)); return kept.length > 0 ? kept : NO_READY; }, [readyAll, reviewNow, doneList, busy, sessions]);
  // ticket 1931: a result still to review is listed there, not again among the day's.
  const reviewed = useMemo(() => doneList.filter((d) => !reviewNow.some((r) => r.session.id === d.session.id)), [doneList, reviewNow]);

  // The picked row. Nothing is picked until the person does it, and an answer never picks another: the chat stays open, and the next key goes on from its place.
  const [pickedAt, setPicked] = useState<{ key: string; sessionId: string } | null>(null);
  const known = pickedAt !== null && sessions[pickedAt.sessionId] !== undefined && sessions[pickedAt.sessionId]!.archived !== true && !pendingArchive[pickedAt.sessionId];
  const picked = known ? pickedAt.sessionId : null;

  // Rows keep their place while the pointer is on the list; the keys walk them as drawn.
  const needs = useHeld(needsList, (e) => e.sessionId);
  const reviewAll = useHeld(reviewNow, byChat);
  const working = useHeld(workingNow, byChat);
  const [reviewedOpen, setReviewedOpen] = useState(false);
  // ticket 2049: finished chats with nothing to look at are one line (one alone keeps its name); the picked one is always a row.
  const [quietOpen, setQuietOpen] = useState(false);
  const folded = useHeldFold(useMemo(() => new Set(reviewAll.filter((r) => isQuietResult(results.get(r.session.id) ?? null)).map(byChat)), [reviewAll, results]), list);
  const quiet = useMemo(() => { const all = reviewAll.filter((r) => folded.has(r.session.id)); return all.length < 2 ? NO_ROWS : quietOpen ? all : all.filter((r) => r.session.id !== picked); }, [reviewAll, folded, picked, quietOpen]);
  const review = useMemo(() => reviewAll.filter((r) => !quiet.includes(r)), [reviewAll, quiet]);
  const reviewIds = useMemo(() => [...review, ...(quietOpen ? quiet : NO_ROWS)].map(byChat), [review, quiet, quietOpen]);
  const calm = needsList.length === 0 && extras.length === 0 && reviewNow.length === 0 && ready.length === 0;
  const order = useMemo(() => walkOrder(needs.map((e) => e.sessionId), reviewIds, calm ? [] : working.map(byChat), reviewedOpen ? reviewed.map(byChat) : []), [needs, reviewIds, working, reviewed, reviewedOpen, calm]);

  const place = useRef(0);
  if (known && order.includes(pickedAt.key)) place.current = order.indexOf(pickedAt.key);
  const isResult = picked !== null && reviewNow.some((r) => r.session.id === picked);

  const pick = useCallback((sessionId: string): void => {
    setPicked({ sessionId, key: order.find((k) => k.slice(2) === sessionId) ?? `x:${sessionId}` });
    if (reviewNow.some((r) => r.session.id === sessionId)) landOn(sessionId); // it opens at its last request
  }, [order, reviewNow]);
  const openChat = useCallback((sessionId: string): void => {
    const s = store.getState().sessions[sessionId];
    if (!s) return;
    if (store.getState().attention.some((a) => a.sessionId === sessionId && a.kind === 'done')) landOn(sessionId);
    void actions.openChat(s.projectId, sessionId);
  }, [actions, store]);
  /** A press with the pointer leaves the keyboard free, so the keys answer the picked request; a keyboard press keeps its row. */
  const free = (): void => { const a = document.activeElement; if (a instanceof HTMLElement && list.current?.contains(a)) a.blur(); };
  const onPick = useCallback<Pick>((sessionId, key) => {
    if (!beside) { openChat(sessionId); return; }
    if (picked === sessionId) { if (key) openChat(sessionId); else setPicked(null); return; }
    pick(sessionId);
    if (!key) free();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `free` reads the page
  }, [beside, openChat, pick, picked]);
  const onWhole = useCallback((sessionId: string): void => {
    if (!beside) { openChat(sessionId); return; }
    pick(sessionId);
    free();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `free` reads the page
  }, [beside, openChat, pick]);

  const markReviewed = useMarkReviewed();
  /** Reviewed: it leaves the list and the next result opens; with none left the list is whole again. */
  const reviewedOne = (): void => {
    if (picked === null || !isResult) return;
    const i = reviewIds.indexOf(picked);
    const next = reviewIds[i + 1] ?? reviewIds[i - 1];
    markReviewed([picked]);
    if (next === undefined) setPicked(null); else pick(next);
  };

  const live = useRef({ order, picked, pickedAt, isResult, reviewedOne, pick, openChat, free });
  live.current = { order, picked, pickedAt, isResult, reviewedOne, pick, openChat, free };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return; // the card in the reader (or another part) took it
      const now = live.current;
      const at = e.target instanceof Element ? e.target : null;
      const inside = at !== null && at.closest('[data-home-page]') !== null;
      if (isEditableTarget(e.target) || (!focusIsIdle() && !inside) || store.getState().paletteOpen || document.querySelector('[role="dialog"], [role="menu"]')) return;
      const row = now.picked === null ? null : `[data-session="${CSS.escape(now.picked)}"]`;
      /** An answer button of the picked request: on its row, or on its card in the reader. Never the hold: only a press on it allows a High request. */
      const button = (id: string): HTMLElement | null => (now.picked === null ? null
        : onScreen(`[data-testid="home-needs-row"]${row} [data-testid="${id}"], [data-inbox-reader="${CSS.escape(now.picked)}"] [data-testid="approval-card"] [data-testid="${id}"]`));
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        // The card in the reader takes its own Undo key while the keyboard is free.
        const undo = document.querySelector<HTMLElement>('[data-home-page] [data-inbox-line] [data-testid="approval-undo"]') ?? (focusIsIdle() ? null : button('approval-undo'));
        if (undo) { e.preventDefault(); undo.click(); }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      // Up and Down on a question's card are the card's, also where it has no use for them (its review step, a held key).
      const field = at?.closest('[data-inbox-reader] :is(input, [role="radio"], [role="option"], [data-transcript-scroller], [data-question-card])') != null;
      const move = (d: number): void => {
        e.preventDefault();
        if (now.order.length === 0) return;
        const cur = now.pickedAt !== null && now.picked !== null ? now.order.indexOf(now.pickedAt.key) : -1;
        // Its row is gone from its group (answered, reviewed): on to the row that took its place.
        const to = now.picked === null ? (d > 0 ? 0 : now.order.length - 1) : cur < 0 ? (d > 0 ? place.current : place.current - 1) : cur + d;
        now.free();
        now.pick(now.order[Math.min(now.order.length - 1, Math.max(0, to))]!.slice(2));
      };
      if (key === 'j' || (e.key === 'ArrowDown' && !field)) { move(1); return; }
      if (key === 'k' || (e.key === 'ArrowUp' && !field)) { move(-1); return; }
      if (e.repeat) return; // ticket 2019: a held key walks the list and nothing else: never on to a second press
      if (key === 'a') {
        e.preventDefault();
        // With nothing picked, or with Shift, the list of low-risk requests opens; it allows nothing by itself.
        if (e.shiftKey || now.picked === null) { allowAll.open(); return; }
        // During the short wait the next press is Allow now, as on the card. A High request opens its Review step.
        (button('approval-allow') ?? button('approval-send-now') ?? button('approval-review') ?? button('home-answer'))?.click();
        return;
      }
      if (key === 'd') {
        if (e.shiftKey) return;
        const deny = button('approval-deny');
        if (!deny) return;
        e.preventDefault();
        deny.click();
        return;
      }
      if (key === 'e') { if (now.isResult) { e.preventDefault(); now.reviewedOne(); } return; }
      if (now.picked === null) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        // An open step of an answer goes back first.
        const back = button('approval-not-now');
        if (back) back.click(); else setPicked(null);
        return;
      }
      if (e.key === 'Enter') {
        // A question or a plan in the reader has its own Return; a focused button is pressed by it.
        if (e.target instanceof HTMLButtonElement || onScreen('[data-inbox-reader] [data-permission-card]:not([data-testid="approval-card"])')) return;
        e.preventDefault();
        now.openChat(now.picked);
      } else if (key === 'h') {
        const s = store.getState();
        const x = s.sessions[now.picked];
        if (!x) return;
        e.preventDefault();
        void copyText(handoffText(x, s.projects[x.projectId]), C.summaryWord);
      }
    };
    // A card listens on the window too, and each redraw changes who comes first. The page steps to the end of the line as a key goes down,
    // so a key the card takes is always seen as taken.
    const goLast = (): void => { window.removeEventListener('keydown', onKey); window.addEventListener('keydown', onKey); };
    window.addEventListener('keydown', goLast, true);
    return () => { window.removeEventListener('keydown', goLast, true); window.removeEventListener('keydown', onKey); };
  }, [allowAll, store]);

  const badge = attentionBadge(needsList.length, failedCount);
  const counts = inboxCounts(badge.count, failedCount, working.length, doneList.length + ready.length);
  const reader = beside && picked !== null ? picked : null;
  const folds = { reviewed: reviewed.length, reviewedOpen, onReviewed: () => setReviewedOpen((v) => !v), unsaved, tickets, now };
  const doneGroup = (head: boolean): ReactNode => <DoneGroup rows={reviewed} now={now} picked={picked} onPick={onPick} onClose={() => setReviewedOpen(false)} head={head} />;
  return (
    <>
      <p data-testid="inbox-counts" aria-live="polite" className="sr-only">{counts}</p>
      <SheetHeader><ListHead page={page} listPx={reader === null ? null : listPx} /></SheetHeader>
      <div className="flex min-h-0 min-w-0 flex-1">
        <BesideContext.Provider value={reader !== null}>
          <div ref={list} data-testid="inbox-columns" data-columns={1} style={reader === null ? undefined : { width: listPx }} className={cn('flex min-h-0 min-w-0 flex-col overflow-y-auto', reader === null ? 'flex-1' : 'shrink-0 border-r border-separator')}>
            <div data-testid="home-list" className={cn('mx-auto flex w-full min-w-0 flex-col px-2 pb-6', reader === null ? 'max-w-224 pt-2' : '')}>
              <LaunchNotes />
              <CutOffCard picked={picked} onPick={onPick} />
              <HomeMaster rows={countRows} />
              <NeedsGroup entries={needs} extras={extras} fetched={fetched} now={now} picked={picked} beside={beside} onPick={onPick} onWhole={onWhole} />
              {calm && done.loaded ? (
                <InboxCalm {...folds} working={working.length} workingRows={<WorkingGroup rows={working} picked={picked} onPick={onPick} head={false} />} reviewedRows={doneGroup(false)} />
              ) : (
                <>
                  <ReviewGroup rows={review} quiet={quiet} quietOpen={quietOpen} onQuiet={() => setQuietOpen((v) => !v)} ready={ready} results={results} now={now} picked={picked} onPick={onPick} />
                  <WorkingGroup rows={working} picked={picked} onPick={onPick} />
                  {reviewedOpen ? doneGroup(true) : null}
                  <InboxFolds {...folds} />
                </>
              )}
            </div>
          </div>
        </BesideContext.Provider>
        {reader !== null ? <InboxReader key={reader} sessionId={reader} projectId={sessions[reader]!.projectId} review={isResult} onOpen={() => openChat(reader)} onReviewed={reviewedOne} /> : null}
      </div>
    </>
  );
}

/**
 * ticket 1163, 2035: the Inbox, the page the person opens to decide and to review. One column of one kind of row, its groups always in this order:
 * Cut off by a restart, Needs you (answered on the row), To review, Working, then what asks for nothing behind a word. Picking a row opens its chat
 * beside the list; no key answers before that. The page reads the store plus three host calls. The view id is still `home`; `data-home-page` stays
 * on the root (live scripts use it).
 */
export function InboxPage() {
  const client = useClient();
  const store = useIdxStore();
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const width = useElementWidth(root);
  const hold = useSidebarHold(list);
  useEffect(() => { void loadAllSessions(client, store); }, [client, store]);
  useProjectCardsSync();
  // The list keeps its width while the reader has what it needs; between, the list gives way first.
  const beside = width !== null && width >= HOME_PAGE.listMinPx + HOME_PAGE.readerMinPx;
  const listPx = Math.min(HOME_PAGE.listPx, (width ?? 0) - HOME_PAGE.readerMinPx);
  return (
    <SidebarHold.Provider value={hold}>
      <section ref={root} aria-label={C.title} data-testid="inbox-page" data-home-page data-flip-deep="parts" data-width={width ?? undefined} className="@container flex h-full min-h-0 min-w-0 w-full flex-col">
        <InboxMenu><Body page={root} list={list} beside={beside} listPx={listPx} /></InboxMenu>
      </section>
    </SidebarHold.Provider>
  );
}
