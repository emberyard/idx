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
import { Check, CheckCheck, CircleCheck, Loader2, MessageSquarePlus, TriangleAlert, X } from 'lucide-react';
import { Button, Card, EmptyState, Kbd, Row } from '../ui';
import { formatAge } from '../lib/format';
import { AllowAllSafeButton, useAllowAllSafe } from '../approval/AllowAllSafeButton';
import { isLimitText } from '../accounts/limitText';
import { useAnswered } from './answered';
import { DoneRow } from './DoneRow';
import { InboxLimitsLine } from '../activity/InboxLimitsLine';
import { HomeMaster } from '../home/HomeMaster';
import { Fold, TicketItem, UnsavedItem } from './InboxFolds';
import { handoffText } from './handoff';
import { attentionBadge, inboxCounts } from '@idx/protocol/chat-facts';
import { type FeedItem, feedOf, isLongRun, type WorkerStamp } from './inboxFeed';
import { doneRows, listed, needsKind, quietMs, riskTier, ticketRows, unsavedRows, walkOrder, workingRows } from './inboxModel';
import { lastSignal } from '../store/liveSignal';
import { NeedsRow } from './NeedsRow';
import { useDoneToday } from './useDoneToday';
import { usePendingRequests } from './usePendingRequests';
import { WorkingRow } from './WorkingRow';
import { useArrivals, useListFlip } from './listMotion';
import { useWorkingMessages } from './useWorkingMessages';

const C = HOME_PAGE.copy;

/** Rows keep their place while the pointer or focus is on the page (the sidebar's rule); new rows join at the end until it leaves. */
function useHeld<T>(rows: readonly T[], key: (r: T) => string): T[] {
  const by = useMemo(() => new Map(rows.map((r) => [key(r), r])), [rows, key]);
  const order = useStableOrder(rows.map(key));
  return order.flatMap((k) => (by.has(k) ? [by.get(k)!] : []));
}

/** One head for each group: the same height and the same left edge. */
function ColumnHead({ label, count, tone = 'muted', children }: { label: string; count: number; tone?: 'muted' | 'danger'; children?: ReactNode }) {
  return (
    <div className="sticky top-0 layer-sticky flex h-8 shrink-0 items-center gap-2 bg-background">
      <h2 className="flex items-baseline gap-2 card-title text-foreground">
        {label}{count > 0 ? <span data-count-tone={tone} className={cn('tabular-nums type-caption font-normal', tone === 'danger' ? 'text-danger-text' : 'text-muted-foreground')}>{count}</span> : null}
      </h2>
      {children}
    </div>
  );
}

/** ticket 1350: a column with nothing in it is the kit's compact empty state (one mark, one line), the same look as every other list. */
const EMPTY_ICON = { needs: CircleCheck, working: Loader2, done: CheckCheck } as const;
const Empty = ({ id, text }: { id: keyof typeof EMPTY_ICON; text: string }) => <EmptyState compact testId={`inbox-empty-${id}`} icon={EMPTY_ICON[id]} title={text} />;

/** Working and Done today: plain lists on the window (ticket 1183: no card, no divider; the row fill on hover is the only edge). */
const GROUP = 'flex flex-col';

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
    if (root) for (const el of root.querySelectorAll<HTMLElement>('[data-testid="inbox-row"]')) heights.current.set(el.dataset.session!, el.offsetHeight);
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
  return ghosts;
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
        <Mark aria-hidden className="size-icon-sm shrink-0" /><span>{allowed ? C.allowed : C.denied}</span>
      </p>
      </Card>
    </li>
  );
}

/** The calm Needs you block: what it means, and how long ago you last answered one (this window). */
function CalmColumn({ lastAnswered }: { lastAnswered: number | null }) {
  const now = useNow(RENDERER.ageTickMs);
  return (
    <div data-testid="inbox-empty-needs" className="min-h-0 flex-1">
      <EmptyState variant="page" icon={CircleCheck} title={C.calm.title}
        description={lastAnswered !== null ? C.calm.lastAnswered(formatAge(Math.max(0, now - lastAnswered))) : C.calm.columnMeaning} />
    </div>
  );
}

function NeedsColumn({ list, extras, fetched, now, activeKey, keysLive, narrow, onCopied, stacked, copied, otherRows, label = C.columns.needs, countTone = 'muted', testId = 'inbox-col-needs' }: {
  list: readonly NeedsYouEntry[]; extras: readonly FeedItem[]; fetched: ReadonlySet<string>; now: number; activeKey: string | null; keysLive: boolean; narrow: boolean; onCopied(ok: boolean): void; stacked: boolean;
  /** The "Copied" / "Could not copy" note of Copy handoff (true / false; null = nothing to say). */ copied: boolean | null;
  /** Working or Done has rows: with nothing waiting this column shrinks to a calm block and they take the room. */ otherRows: boolean;
  label?: string; countTone?: 'muted' | 'danger'; testId?: string;
}) {
  const sorted = useMemo(() => orderByProjectNewest(list.map((e) => ({ ...e, id: e.sessionId, at: e.since }))), [list]);
  const entries = useHeld(sorted, (e) => e.sessionId);
  const column = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const ghosts = useGhosts(entries, column);
  const arrivals = useArrivals(entries.map((e) => e.sessionId));
  const answeredAt = useAnswered((s) => s.by);
  const lastAnswered = Object.values(answeredAt).reduce<number | null>((m, x) => (m === null || x.at > m ? x.at : m), null);
  const windowed = entries.length > HOME_PAGE.needsVirtualiseOver;
  // Whenever the list changes shape (a row leaves, enters, reorders or a ghost comes and goes) every row ignores pointer presses and answer
  // keys for `APPROVALS.armMs`, so a second click aimed at the old row can never land on another request's Allow.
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
  // ticket 1183: the project is named on a card only when the waiting requests span several projects; only the focused card (the first, until a key moves) has the filled button.
  const showProject = new Set(entries.map((e) => e.projectId)).size > 1;
  const answerable = (e: NeedsYouEntry): boolean => { const r = e.waiting.requests[0]; const k = needsKind(e.waiting, fetched); return !(r && (k === 'tool' || k === 'edit') && riskTier(r) === 'high'); };
  const focusId = activeKey?.startsWith('n:') ? activeKey.slice(2) : activeKey === null ? (entries.find(answerable) ?? entries[0])?.sessionId : undefined;
  const stable = ghosts.length === 0 && entries.length === sorted.length && entries.every((e, i) => e.sessionId === sorted[i]?.sessionId);
  const projects = useIdx((s) => s.projects);
  const actions = useActions();
  const rowOf = (e: NeedsYouEntry) => (
    <NeedsRow key={e.sessionId} entry={e} kind={needsKind(e.waiting, fetched)} now={now} active={activeKey === `n:${e.sessionId}`} listen={keysLive} disarmed={disarmed} arrived={arrivals.has(e.sessionId)} showProject={showProject} primary={e.sessionId === focusId} onCopied={onCopied} />
  );
  const items: ReactNode[] = [];
  if (stable && extras.length > 0) {
    const merged = orderByProjectNewest([
      ...entries.map((e) => ({ id: e.sessionId, projectId: e.projectId, at: e.since, kind: 'needs' as const, sessionId: e.sessionId, title: '', body: '', entry: e })),
      ...extras.map((x) => ({ ...x, entry: undefined as NeedsYouEntry | undefined })),
    ]);
    const several = new Set(merged.map((r) => r.projectId)).size > 1;
    let lastProject = '';
    for (const row of merged) {
      if (several && row.projectId !== lastProject) {
        lastProject = row.projectId;
        const name = projects[row.projectId]?.name || ATTENTION_INBOX.copy.projectFallback;
        items.push(<li key={`p:${row.projectId}`} data-testid="inbox-project" className="type-caption text-muted-foreground">{name}</li>);
      }
      if (row.entry) items.push(rowOf(row.entry));
      else items.push(
        <li key={row.id} data-testid="inbox-extra" data-kind={row.kind} data-session={row.sessionId} className="flex items-center gap-2 border-t border-separator py-2">
          <span className={cn('min-w-0 flex-1 truncate type-meta', row.kind === 'limit' || row.kind === 'worker' ? 'text-attn-text' : 'text-muted-foreground')}>{row.title}{row.body ? ` · ${row.body}` : ''}</span>
          <Button size="sm" variant="secondary" data-testid="inbox-extra-open" onClick={() => void actions.openChat(row.projectId, row.sessionId)}>{ATTENTION_INBOX.copy.open}</Button>
        </li>,
      );
    }
  } else {
    for (const e of entries) items.push(rowOf(e));
    for (const g of [...ghosts].sort((a, b) => a.index - b.index)) items.splice(Math.min(g.index, items.length), 0, <GhostRow key={`g:${g.entry.sessionId}`} g={g} active={activeKey === `n:${g.entry.sessionId}`} />);
  }
  const calm = entries.length === 0 && ghosts.length === 0 && extras.length === 0 && otherRows && !stacked;
  return (
    <section ref={column} aria-label={label} data-testid={testId} data-calm={calm || undefined} className={cn('flex min-w-0 flex-col', stacked ? '' : 'min-h-0 overflow-y-auto pr-1')}
      style={stacked ? undefined : calm ? { flex: `0 0 ${HOME_PAGE.calmColumnPx}px` } : { flex: HOME_PAGE.columnFlex.needs }}>
      <ColumnHead label={label} count={list.length} tone={countTone}>
        {testId === 'inbox-col-needs' ? <span className="ml-auto flex items-center gap-3">
          {copied !== null ? <span role="status" className="type-caption text-muted-foreground">{copied ? C.copied : C.copyFailed}</span> : null}
          <AllowAllSafeButton />
        </span> : null}
      </ColumnHead>
      {items.length === 0 ? (calm ? <CalmColumn lastAnswered={lastAnswered} /> : <Empty id="needs" text={C.empty.needs} />) : (
        <ul ref={listRef} className={cn('flex flex-col gap-3 pb-4', windowed && '[&>li]:[content-visibility:auto] [&>li]:[contain-intrinsic-size:auto_11rem]')}>{items}</ul>
      )}
    </section>
  );
}

/** The page's keys, said once under Needs you: the card's own keys (Allow, Deny, 1 2 3) are on its buttons. */
function KeyHints() {
  return (
    <p data-testid="inbox-keys" className="-mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 type-caption text-subtle-foreground">
      {C.keyHints.map((h) => <span key={h.word} className="flex items-center gap-1.5">{h.keys.map((k) => <Kbd key={k} keys={k} size="sm" />)}<span>{h.word}</span></span>)}
    </p>
  );
}

/* ── Working ─────────────────────────────────────────────────────────────────────────────────────────────── */

const isStalled = (sessionId: string, now: number): boolean => {
  const silent = quietMs(lastSignal(sessionId), now);
  return silent !== null && silent >= HOME_PAGE.quietAmberMs;
};

function WorkingColumn({ rows, activeKey, narrow, stacked }: { rows: ReturnType<typeof workingRows>; activeKey: string | null; narrow: boolean; stacked: boolean }) {
  // The one clock for every working row: this column redraws once a second, nothing above it does.
  const now = useNow(RENDERER.clockTickMs);
  const stop = useStopChat();
  const held = useHeld(rows, (r) => r.session.id);
  // N10-81-08: one pass per tick, not two.
  const stalled: typeof held = [];
  const live: typeof held = [];
  // ticket 1478: a chat kept working only by its own agents has no turn whose silence could mean stuck; its agents carry their own state.
  for (const r of held) (!r.agentsOnly && isStalled(r.session.id, now) ? stalled : live).push(r);
  const [all, setAll] = useState(false);
  const shown = all ? live : live.slice(0, HOME_PAGE.workingShown);
  const hidden = live.length - shown.length;
  const listRef = useRef<HTMLUListElement>(null);
  useListFlip(listRef, [...stalled, ...shown].map((r) => r.session.id).join(','));
  useWorkingMessages([...stalled, ...shown].map((r) => r.session.id));
  const row = (r: (typeof held)[number], quiet: boolean) => (
    <WorkingRow key={r.session.id} row={r} now={now} stalled={quiet} active={activeKey === `w:${r.session.id}`} narrow={narrow} onStop={(id) => void stop(id)} />
  );
  return (
    <section aria-label={C.columns.working} data-testid="inbox-col-working" className={cn('flex min-w-0 flex-col', stacked ? '' : 'min-h-0 overflow-y-auto pr-1')} style={stacked ? undefined : { flex: HOME_PAGE.columnFlex.working }}>
      {stalled.length > 0 ? (
        <>
          <ColumnHead label={C.look} count={stalled.length} />
          <ul data-testid="inbox-stalled" className={cn(GROUP, '-mx-2 mb-4')}>{stalled.map((r) => row(r, true))}</ul>
        </>
      ) : null}
      <ColumnHead label={C.columns.working} count={live.length} />
      {live.length === 0 ? <Empty id="working" text={C.empty.working} /> : (
        <ul ref={listRef} className={cn(GROUP, '-mx-2 mb-4')}>
            {shown.map((r) => row(r, false))}
            {hidden > 0 || all ? <li><Row variant="list" size="sm" title={all ? C.less : C.more(hidden)} leading={<span aria-hidden />} onClick={() => setAll((v) => !v)} controlProps={{ 'data-testid': 'inbox-working-more' }} /></li> : null}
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
  const listRef = useRef<HTMLUListElement>(null);
  useListFlip(listRef, shown.map((r) => r.session.id).join(','));
  return (
    <section aria-label={C.columns.done} data-testid="inbox-col-done" className={cn('flex min-w-0 flex-col', stacked ? '' : 'min-h-0 overflow-y-auto pr-1')} style={stacked ? undefined : { flex: HOME_PAGE.columnFlex.done }}>
      <ColumnHead label={C.columns.done} count={rows.length} />
      {rows.length === 0 ? <Empty id="done" text={C.empty.done} /> : (
        <ul ref={listRef} className={cn(GROUP, '-mx-2')}>
            {shown.map((r) => <DoneRow key={r.session.id} row={r} now={now} active={activeKey === `d:${r.session.id}`} />)}
            {hidden > 0 || all ? <li><Row variant="list" size="sm" title={all ? C.less : C.more(hidden)} leading={<span aria-hidden />} onClick={() => setAll((v) => !v)} controlProps={{ 'data-testid': 'inbox-done-more' }} /></li> : null}
        </ul>
      )}
      <div className="mt-3 flex flex-col pb-4">
        <Fold id="unsaved" label={C.unsaved} hint={C.unsavedHint} count={unsaved.length}>{unsaved.slice(0, HOME_PAGE.foldRowsMax).map((u) => <UnsavedItem key={u.projectId} u={u} now={now} />)}</Fold>
        <Fold id="tickets" label={C.tickets} hint={C.ticketsHint} count={tickets.length}>{tickets.slice(0, HOME_PAGE.foldRowsMax).map((t) => <TicketItem key={t.key} t={t} now={now} />)}</Fold>
      </div>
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
      <EmptyState variant="page" icon={kind === 'first' ? MessageSquarePlus : CircleCheck} title={kind === 'first' ? C.calm.noProjectTitle : C.calm.title} description={kind === 'first' ? C.calm.noProjectMeaning : C.calm.meaning}
        benefits={C.calm.explain.map((x) => ({ icon: EXPLAIN_ICON[x.id], text: `${x.word}: ${x.line}` }))}
        action={kind === 'first'
          ? <Button data-testid="home-start-chat" onClick={() => void actions.newChat()}>{C.calm.startChat}<Kbd keys={keysFor('chat.new')} tone="on-primary" /></Button>
          : kind === 'closed'
            ? <Button data-testid="home-projects" onClick={() => actions.openProjects()}>{C.openProjects}</Button>
            : <Button data-testid="home-start-chat" onClick={() => void actions.newChatInProject(front!)}>{C.calm.startChat}<Kbd keys={keysFor('chat.new')} tone="on-primary" /></Button>} />
    </div>
  );
}

const EXPLAIN_ICON = { needs: TriangleAlert, working: Loader2, done: CheckCheck } as const;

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

function Body({ width }: { width: number | null }) {
  const { ref: columnRef, max: columnMax, split } = usePageColumn<HTMLDivElement>();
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
  const queuedMap = useIdx((s) => s.queued);
  const messageMap = useIdx((s) => s.messages);
  const queuedIds = useMemo(() => {
    const ids = new Set<string>(Object.keys(queuedMap));
    for (const [id, list] of Object.entries(messageMap)) if (list.some((m) => m.queued)) ids.add(id);
    return ids;
  }, [queuedMap, messageMap]);
  const waitingIds = useMemo(() => new Set(needsList.map((e) => e.sessionId)), [needsList]);
  const chatAgents = useIdx((s) => s.chatAgents);
  const working = useMemo(() => workingRows({ sessions, projects, pendingArchive, waiting: waitingIds, queued: queuedIds, agents: chatAgents }), [sessions, projects, pendingArchive, waitingIds, queuedIds, chatAgents]);
  const busy = useMemo(() => new Set([...waitingIds, ...working.map((w) => w.session.id)]), [waitingIds, working]);
  const snoozes = useIdx((s) => s.snoozes);
  const parked = usePrefs((p) => p.parked);
  const away = useMemo(() => new Set([...Object.keys(snoozes), ...Object.keys(parked)]), [snoozes, parked]);
  const longIds = useMemo(() => new Set(done.results.filter(isLongRun).map((r) => r.sessionId)), [done.results]);
  const doneList = useMemo(() => doneRows(done.results, { sessions, projects, pendingArchive, attention, busy, queued: queuedIds, away }).filter((r) => !longIds.has(r.session.id)), [done.results, sessions, projects, pendingArchive, attention, busy, queuedIds, away, longIds]);
  const extras = useMemo(() => feedOf({
    needs: sortedNeeds,
    results: done.results,
    limits: Object.values(limits).filter((l) => l.state === 'waiting'),
    workers,
  }).filter((r) => r.kind !== 'needs'), [sortedNeeds, done.results, limits, workers]);
  const unsaved = useMemo(() => unsavedRows({ cards, projects }), [cards, projects]);
  const tickets = useMemo(() => ticketRows(Object.values(sessions).filter((x) => listed(x, { projects, pendingArchive })), { waiting: waitingIds, attention, now }), [sessions, projects, pendingArchive, waitingIds, attention, now]);

  const narrow = width !== null && width < HOME_PAGE.narrowPx;

  // The keyboard: one row at a time across the columns, top to bottom (Needs you, Working, Done today).
  const order = useMemo(() => walkOrder(sortedNeeds.map((e) => e.sessionId), working.map((w) => w.session.id), doneList.map((d) => d.session.id)), [sortedNeeds, working, doneList]);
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
        if (!inside && !focusIsIdle()) return;
        e.preventDefault();
        const sid = cur?.startsWith('n:') ? cur.slice(2) : '';
        const allow = sid && !e.shiftKey && e.key === 'a' ? document.querySelector<HTMLElement>(`[data-testid="inbox-row"][data-session="${CSS.escape(sid)}"] [data-testid="approval-allow"]`) : null;
        if (allow) allow.click();
        else allowAll.open();
        return;
      }
      if (e.key === 'd' || e.key === 'D') {
        if (!inside && !focusIsIdle() || e.shiftKey) return;
        const sid = cur?.startsWith('n:') ? cur.slice(2) : '';
        const deny = sid ? document.querySelector<HTMLElement>(`[data-testid="inbox-row"][data-session="${CSS.escape(sid)}"] [data-testid="approval-deny"]`) : null;
        if (!deny) return;
        e.preventDefault();
        deny.click();
        return;
      }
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

  const nothing = needsList.length === 0 && working.length === 0 && doneList.length === 0 && unsaved.length === 0 && tickets.length === 0 && extras.length === 0;
  if (nothing && done.loaded) {
    return (
      <div ref={columnRef} data-page-column style={{ maxWidth: columnMax }} className="mx-auto flex min-h-0 w-full flex-1 flex-col px-page-gutter pb-12 pt-8">
        <header className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <h1 className="page-title mr-auto">{C.title}</h1>
          <InboxLimitsLine inline />
        </header>
        <HomeMaster />
        <CalmEmpty />
      </div>
    );
  }

  const badge = attentionBadge(needsList.length, failedList.length);
  const needs = <NeedsColumn list={sortedNeeds} extras={extras} fetched={fetched} now={now} activeKey={live} keysLive={keysLive} narrow={narrow} onCopied={markCopied} stacked copied={copied} otherRows={working.length > 0 || doneList.length > 0} />;
  const work = <WorkingColumn rows={working} activeKey={live} narrow={narrow} stacked />;
  const finished = <DoneColumn rows={doneList} unsaved={unsaved} tickets={tickets} now={now} activeKey={live} stacked />;
  const counts = inboxCounts(badge.count, failedList.length, working.length, doneList.length);
  // ticket 1259 (large display): on a big window, Needs you (the cards you answer) sits beside Working and Done today instead of above them,
  // in a wider frame. Only when both sides have rows: one list alone keeps the one column. The DOM order and the j / k walk stay the same.
  const twoUp = split !== null && needsList.length > 0 && (working.length > 0 || doneList.length > 0 || unsaved.length > 0 || tickets.length > 0);
  return (
    <>
      <p data-testid="inbox-counts" aria-live="polite" className="sr-only">{counts}</p>
      <div data-testid="inbox-columns" data-columns={twoUp ? 2 : 1} className="scrollbar-gutter-stable flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <div ref={columnRef} data-page-column style={{ maxWidth: twoUp ? split : columnMax }} className="mx-auto flex w-full min-w-0 flex-col gap-6 px-page-gutter pb-12 pt-3">
          <header className="flex flex-wrap items-end gap-x-4 gap-y-2 pt-5 pb-1">
            <div className="mr-auto flex min-w-0 flex-col gap-1">
              <h1 className="page-title">{C.title}</h1>
              <p aria-hidden data-testid="inbox-summary" className="type-meta text-muted-foreground">{counts}</p>
            </div>
            <InboxLimitsLine inline />
          </header>
          <HomeMaster />
          {twoUp ? (
            <div data-inbox-split className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-stretch">
              <div className="flex min-w-0 flex-col gap-6 pr-10">{needs}<KeyHints /></div>
              <div className="flex min-w-0 flex-col gap-8 border-l border-border pl-10">{work}{finished}</div>
            </div>
          ) : (
            <>
              {needs}
              {needsList.length > 0 ? <KeyHints /> : null}
              {work}{finished}
            </>
          )}
        </div>
      </div>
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
      <section ref={root} aria-label={C.title} data-testid="inbox-page" data-home-page data-width={width ?? undefined} className="@container flex h-full min-h-0 min-w-0 w-full flex-col">
        <Body width={width} />
      </section>
    </SidebarHold.Provider>
  );
}
