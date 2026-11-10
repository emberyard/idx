import { HOME_PAGE } from '@idx/protocol/config-home';
import { APPROVALS, keysFor, RENDERER } from '#config';
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStopChat } from '../chat/stopChat';
import { focusIsIdle } from '../chat/cardFocus';
import { cn } from '../lib/cn';
import { isEditableTarget } from '../lib/dom';
import { useElementWidth } from '../lib/useElementWidth';
import { useNow } from '../lib/useNow';
import { useProjectCardsSync } from '../projects/cards';
import { SidebarHold, useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { isListedProject } from '../store/selectors';
import { Button, Kbd } from '../ui';
import { AllowAllSafeButton, useAllowAllSafe } from '../approval/AllowAllSafeButton';
import { useAnswered } from './answered';
import { DoneRow } from './DoneRow';
import { Fold, TicketItem, UnsavedItem } from './InboxFolds';
import { handoffText } from './handoff';
import { columnsFor, doneRows, listed, needsKind, ticketRows, unsavedRows, walkOrder, workingRows } from './inboxModel';
import { NeedsRow } from './NeedsRow';
import { useDoneToday } from './useDoneToday';
import { usePendingRequests } from './usePendingRequests';
import { WorkingRow } from './WorkingRow';

const C = HOME_PAGE.copy;

/** Rows keep their place while the pointer or focus is on the page (the sidebar's rule); new rows join at the end until it leaves. */
function useHeld<T>(rows: readonly T[], key: (r: T) => string): T[] {
  const by = useMemo(() => new Map(rows.map((r) => [key(r), r])), [rows, key]);
  const order = useStableOrder(rows.map(key));
  return order.flatMap((k) => (by.has(k) ? [by.get(k)!] : []));
}

function ColumnHead({ label, count }: { label: string; count: number }) {
  return (
    <h2 className="sticky top-0 z-10 flex items-baseline gap-2 bg-background pb-2 pt-1 text-sm font-medium text-foreground">
      {label}{count > 0 ? <span className="tabular-nums text-xs font-normal text-muted-foreground">{count}</span> : null}
    </h2>
  );
}

const Empty = ({ id, text }: { id: string; text: string }) => <p data-testid={`inbox-empty-${id}`} className="text-sm text-muted-foreground">{text}</p>;

/* ── Needs you ───────────────────────────────────────────────────────────────────────────────────────────── */

interface Ghost { entry: NeedsYouEntry; index: number; decision: 'allow' | 'deny'; height: number; since: number }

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
      .map(({ e, index }): Ghost => ({ entry: e, index, decision: answered[e.sessionId]!.decision, height: heights.current.get(e.sessionId) ?? 0, since: Date.now() }))]);
  }, [entries, answered]);
  useEffect(() => {
    if (ghosts.length === 0) return;
    const sweep = (): void => {
      const t = Date.now();
      setGhosts((g) => {
        const keep = g.filter((x) => t - x.since < HOME_PAGE.answeredLingerMs || pointerIn.current);
        for (const x of g) if (!keep.includes(x)) clear(x.entry.sessionId);
        return keep.length === g.length ? g : keep;
      });
    };
    const id = window.setInterval(sweep, HOME_PAGE.answeredLingerMs / 3);
    const el = column.current;
    const enter = (): void => { pointerIn.current = true; };
    const leave = (): void => { pointerIn.current = false; sweep(); };
    el?.addEventListener('pointerenter', enter); el?.addEventListener('pointerleave', leave);
    return () => { window.clearInterval(id); el?.removeEventListener('pointerenter', enter); el?.removeEventListener('pointerleave', leave); };
  }, [ghosts.length, column, clear]);
  return ghosts;
}

function GhostRow({ g }: { g: Ghost }) {
  return (
    <li data-testid="inbox-row-answered" data-session={g.entry.sessionId} data-decision={g.decision} style={{ minHeight: g.height }}
      className="flex items-center justify-center rounded-lg border border-border bg-card px-4 text-sm text-muted-foreground">
      <span role="status">{g.decision === 'allow' ? C.allowed : C.denied}</span>
    </li>
  );
}

function NeedsColumn({ list, fetched, now, activeKey, narrow, onCopied, stacked }: {
  list: readonly NeedsYouEntry[]; fetched: ReadonlySet<string>; now: number; activeKey: string | null; narrow: boolean; onCopied(ok: boolean): void; stacked: boolean;
}) {
  const entries = useHeld(list, (e) => e.sessionId);
  const column = useRef<HTMLElement>(null);
  const ghosts = useGhosts(entries, column);
  const windowed = entries.length > HOME_PAGE.needsVirtualiseOver;
  // Whenever the list changes shape (a row leaves, enters, reorders or a ghost comes and goes) every row ignores pointer presses and answer
  // keys for `APPROVALS.armMs`, so a second click aimed at the old row can never land on another request's Allow.
  const shape = `${entries.map((e) => e.sessionId).join(',')}|${ghosts.map((g) => g.entry.sessionId).join(',')}`;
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
    <NeedsRow key={e.sessionId} entry={e} kind={needsKind(e.waiting, fetched)} now={now} active={activeKey === `n:${e.sessionId}`} disarmed={disarmed} onCopied={onCopied} />
  ));
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) items.splice(Math.min(g.index, items.length), 0, <GhostRow key={`g:${g.entry.sessionId}`} g={g} />);
  return (
    <section ref={column} aria-label={C.columns.needs} data-testid="inbox-col-needs" className={cn('flex min-w-0 flex-col', stacked ? '' : 'min-h-0 overflow-y-auto pr-1')} style={stacked ? undefined : { flex: HOME_PAGE.columnFlex.needs }}>
      <ColumnHead label={C.columns.needs} count={list.length} />
      {entries.length === 0 && ghosts.length === 0 ? <Empty id="needs" text={C.empty.needs} /> : (
        <ul className={cn('flex flex-col gap-3 pb-4', windowed && '[&>li]:[content-visibility:auto] [&>li]:[contain-intrinsic-size:auto_11rem]')}>{items}</ul>
      )}
    </section>
  );
}

/* ── Working ─────────────────────────────────────────────────────────────────────────────────────────────── */

function WorkingColumn({ rows, activeKey, narrow, stacked }: { rows: ReturnType<typeof workingRows>; activeKey: string | null; narrow: boolean; stacked: boolean }) {
  // The one clock for every working row: this column redraws once a second, nothing above it does.
  const now = useNow(RENDERER.clockTickMs);
  const stop = useStopChat();
  const held = useHeld(rows, (r) => r.session.id);
  const [all, setAll] = useState(false);
  const shown = all ? held : held.slice(0, HOME_PAGE.workingShown);
  const hidden = held.length - shown.length;
  return (
    <section aria-label={C.columns.working} data-testid="inbox-col-working" className={cn('flex min-w-0 flex-col', stacked ? '' : 'min-h-0 overflow-y-auto pr-1')} style={stacked ? undefined : { flex: HOME_PAGE.columnFlex.working }}>
      <ColumnHead label={C.columns.working} count={rows.length} />
      {rows.length === 0 ? <Empty id="working" text={C.empty.working} /> : (
        <ul className="flex flex-col gap-px pb-4">
          {shown.map((r) => <WorkingRow key={r.session.id} row={r} now={now} active={activeKey === `w:${r.session.id}`} narrow={narrow} onStop={(id) => void stop(id)} />)}
          {hidden > 0 || all ? <li><button type="button" data-testid="inbox-working-more" onClick={() => setAll((v) => !v)} className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground">{all ? C.less : C.more(hidden)}</button></li> : null}
        </ul>
      )}
    </section>
  );
}

/* ── Done today ──────────────────────────────────────────────────────────────────────────────────────────── */

function DoneColumn({ rows, unsaved, tickets, now, activeKey, stacked }: {
  rows: ReturnType<typeof doneRows>; unsaved: ReturnType<typeof unsavedRows>; tickets: ReturnType<typeof ticketRows>; now: number; activeKey: string | null; stacked: boolean;
}) {
  const held = useHeld(rows, (r) => r.session.id);
  const [all, setAll] = useState(false);
  const shown = all ? held : held.slice(0, HOME_PAGE.doneShown);
  const hidden = held.length - shown.length;
  return (
    <section aria-label={C.columns.done} data-testid="inbox-col-done" className={cn('flex min-w-0 flex-col', stacked ? '' : 'min-h-0 overflow-y-auto pr-1')} style={stacked ? undefined : { flex: HOME_PAGE.columnFlex.done }}>
      <ColumnHead label={C.columns.done} count={rows.length} />
      {rows.length === 0 ? <Empty id="done" text={C.empty.done} /> : (
        <ul className="flex flex-col gap-px">
          {shown.map((r) => <DoneRow key={r.session.id} row={r} now={now} active={activeKey === `d:${r.session.id}`} />)}
          {hidden > 0 || all ? <li><button type="button" data-testid="inbox-done-more" onClick={() => setAll((v) => !v)} className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground">{all ? C.less : C.more(hidden)}</button></li> : null}
        </ul>
      )}
      <div className="mt-3 flex flex-col pb-4">
        <Fold id="unsaved" label={C.unsaved} count={unsaved.length}>{unsaved.slice(0, HOME_PAGE.foldRowsMax).map((u) => <UnsavedItem key={u.projectId} u={u} now={now} />)}</Fold>
        <Fold id="tickets" label={C.tickets} count={tickets.length}>{tickets.slice(0, HOME_PAGE.foldRowsMax).map((t) => <TicketItem key={t.key} t={t} now={now} />)}</Fold>
      </div>
    </section>
  );
}

/* ── the page ────────────────────────────────────────────────────────────────────────────────────────────── */

/** A first run: no project to look at and nothing to say. One next step. */
function EmptyNext() {
  const actions = useActions();
  const hasProjects = useIdx((st) => Object.values(st.projects).some(isListedProject));
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6">
      <div data-testid="home-next" data-home-next={hasProjects ? 'closed' : 'first'} className="flex max-w-sm flex-col items-center gap-3 text-center">
        <h2 className="card-title">{hasProjects ? C.closedTitle : C.nextTitle}</h2>
        {hasProjects
          ? <Button data-testid="home-projects" onClick={() => actions.openProjects()}>{C.openProjects}</Button>
          : <Button data-testid="home-open-folder" onClick={() => void actions.addFolder()}>{C.openFolder}<Kbd keys={keysFor('project.open')} tone="on-inverse" /></Button>}
      </div>
    </div>
  );
}

function Body({ width }: { width: number | null }) {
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
  const waitingIds = useMemo(() => new Set(needsList.map((e) => e.sessionId)), [needsList]);
  const working = useMemo(() => workingRows({ sessions, projects, pendingArchive, waiting: waitingIds }), [sessions, projects, pendingArchive, waitingIds]);
  const busy = useMemo(() => new Set([...waitingIds, ...working.map((w) => w.session.id)]), [waitingIds, working]);
  const doneList = useMemo(() => doneRows(done.results, { sessions, projects, pendingArchive, attention, busy }), [done.results, sessions, projects, pendingArchive, attention, busy]);
  const unsaved = useMemo(() => unsavedRows({ cards, projects }), [cards, projects]);
  const tickets = useMemo(() => ticketRows(Object.values(sessions).filter((x) => listed(x, { projects, pendingArchive })), { waiting: waitingIds, attention, now }), [sessions, projects, pendingArchive, waitingIds, attention, now]);

  const columns = columnsFor(width);
  const narrow = width !== null && width < HOME_PAGE.narrowPx;

  // The keyboard: one row at a time across the columns, top to bottom (Needs you, Working, Done today).
  const order = useMemo(() => walkOrder(needsList.map((e) => e.sessionId), working.map((w) => w.session.id), doneList.map((d) => d.session.id)), [needsList, working, doneList]);
  const [activeKey, setActive] = useState<string | null>(null);
  const lastIndex = useRef(0);
  const live = activeKey !== null && order.includes(activeKey) ? activeKey : activeKey === null ? null : order[Math.min(lastIndex.current, order.length - 1)] ?? null;
  if (live !== null) lastIndex.current = order.indexOf(live);
  const [copied, setCopied] = useState<boolean | null>(null);
  const markCopied = useCallback((ok: boolean) => setCopied(ok), []);
  useEffect(() => {
    if (copied === null) return;
    const id = window.setTimeout(() => setCopied(null), HOME_PAGE.copiedMs);
    return () => window.clearTimeout(id);
  }, [copied]);
  const liveRef = useRef({ live, order, sessions, projects });
  liveRef.current = { live, order, sessions, projects };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const { live: cur, order: o, sessions: ss, projects: ps } = liveRef.current;
      const inside = e.target instanceof Element && e.target.closest('[data-home-page]') !== null;
      if (isEditableTarget(e.target) || (!focusIsIdle() && !inside) || store.getState().paletteOpen) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        const undo = document.querySelector<HTMLElement>('[data-home-page] [data-testid="approval-undo"]');
        if (undo) { e.preventDefault(); undo.click(); }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const move = (d: number): void => { e.preventDefault(); if (o.length === 0) return; const at = cur === null ? (d > 0 ? 0 : o.length - 1) : Math.min(o.length - 1, Math.max(0, o.indexOf(cur) + d)); setActive(o[at]!); };
      if (e.key === 'j' || e.key === 'ArrowDown') { move(1); return; }
      if (e.key === 'k' || e.key === 'ArrowUp') { move(-1); return; }
      if (e.key === 'a' || e.key === 'A') { if (!inside && !focusIsIdle()) return; e.preventDefault(); allowAll.open(); return; }
      if (cur === null) return;
      const id = cur.slice(2);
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

  const anyOpen = useIdx((st) => st.windowProjectIds.some((id) => st.projects[id] && !st.projects[id]!.quick));
  const nothing = needsList.length === 0 && working.length === 0 && doneList.length === 0 && unsaved.length === 0 && tickets.length === 0;
  if (nothing && !anyOpen && done.loaded) return <EmptyNext />;

  const needs = <NeedsColumn list={needsList} fetched={fetched} now={now} activeKey={live} narrow={narrow} onCopied={markCopied} stacked={columns === 1} />;
  const work = <WorkingColumn rows={working} activeKey={live} narrow={narrow} stacked={columns !== 3} />;
  const finished = <DoneColumn rows={doneList} unsaved={unsaved} tickets={tickets} now={now} activeKey={live} stacked={columns !== 3} />;
  return (
    <>
      <header data-testid="inbox-strip" className="flex h-12 shrink-0 items-center gap-3 px-page-gutter">
        <h1 className="sr-only">{C.title}</h1>
        <p data-testid="inbox-counts" aria-live="polite" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {C.counts(needsList.length, working.length, doneList.length)}
          {copied !== null ? <span className="ml-3">{copied ? C.copied : C.copyFailed}</span> : null}
        </p>
        <AllowAllSafeButton />
      </header>
      {columns === 3 ? (
        <div data-testid="inbox-columns" data-columns={3} className="flex min-h-0 flex-1 gap-6 px-page-gutter pt-1">{needs}{work}{finished}</div>
      ) : columns === 2 ? (
        <div data-testid="inbox-columns" data-columns={2} className="flex min-h-0 flex-1 gap-6 px-page-gutter pt-1">
          {needs}
          <div className="flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto pr-1" style={{ flex: HOME_PAGE.columnFlex.working + HOME_PAGE.columnFlex.done }}>{work}{finished}</div>
        </div>
      ) : (
        <div data-testid="inbox-columns" data-columns={1} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-page-gutter pt-1">{needs}{work}{finished}</div>
      )}
    </>
  );
}

/**
 * ticket 1163: the Inbox, where a main window lands and what the sidebar's Inbox row opens. Three groups, always in this order: Needs you
 * (answerable in place), Working (one live line each), Done today (what happened, and a way into the changes). The page reads the store plus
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
      <section ref={root} aria-label={C.title} data-testid="inbox-page" data-home-page data-width={width ?? undefined} className="@container flex h-full min-h-0 w-full flex-col">
        <Body width={width} />
      </section>
    </SidebarHold.Provider>
  );
}
