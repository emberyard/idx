import { ATTENTION_STATE, keysFor, RENDERER } from '#config';
import { HOME_PAGE, type HomeSectionId } from '@idx/protocol/config-home';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { type ReactNode, useContext, useEffect, useMemo, useRef } from 'react';
import type { ProjectCard } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useElementWidth } from '../lib/useElementWidth';
import { useNow } from '../lib/useNow';
import { unsavedWhy, useProjectCardsSync } from '../projects/cards';
import { PlaceIcon } from '../shell/PlaceIcon';
import { SidebarHold, useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { useNeedsYouList } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { waitingCount } from '../store/needsYou';
import { activityAt, isListedProject, isQuickChat, placeOf, projectLabel, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { StatusGlyph, Truncate } from '../ui';
import { Kbd } from '../ui/Kbd';
import { ATTENTION_VISUAL, type AttentionLook, lookOf } from '../ui/attentionVisual';
import { CliMark } from '../ui/CliMark';
import { InlineMarkdown, stripInlineMarkdown } from '../chat/inlineMarkdown';
import { useRecapLine } from './recapLine';
import { type TicketState, type HomeChat, type HomeSections, homeSections, holdSections, type HomeTicket, type HomeUnsaved } from './homeSections';

const C = HOME_PAGE.copy;

/** Rows keep their place while the pointer or focus is on the page (the sidebar's rule); new rows join at the end until it leaves. */
function useHeld<T>(rows: readonly T[], key: (r: T) => string): T[] {
  const by = useMemo(() => new Map(rows.map((r) => [key(r), r])), [rows, key]);
  const order = useStableOrder(rows.map(key));
  return order.flatMap((k) => (by.has(k) ? [by.get(k)!] : []));
}

function Section({ id, count, children, empty, foot }: { id: HomeSectionId; count: number; children: ReactNode; empty: boolean; foot?: ReactNode }) {
  return (
    <section aria-label={C.sections[id]} data-home-section={id} className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-2">
      <h2 className="flex items-baseline gap-2 px-2 pb-0.5 pt-1 text-sm font-medium text-foreground">
        {C.sections[id]}<span className="tabular-nums text-xs font-normal text-subtle-foreground">{count}</span>
      </h2>
      {empty ? <p data-home-empty={id} className="px-2 pb-1.5 text-xs text-muted-foreground">{C.empty[id]}</p> : <ul className="flex flex-col gap-px">{children}</ul>}
      {foot}
    </section>
  );
}

/**
 * The row's state word. A chat that needs you sits under that section title, so Approve and Answer are not printed again.
 * Error, Stuck and Failing stay: they are a different fact. Pick up rows have none.
 */
const sourceOf = (r: HomeChat): string =>
  r.kind === 'needsYou' && r.reason && r.reason !== 'approve' && r.reason !== 'answer' ? ATTENTION_STATE.reasons[r.reason].word
    : r.kind === 'unread' ? ATTENTION_STATE.states.new_reply.word
    : r.kind === 'prSeen' ? C.prSeen(r.session.labels?.pr ?? 0)
    : r.kind === 'working' ? ATTENTION_STATE.states.running.word : '';

const stateOf = (r: HomeChat) => (r.kind === 'needsYou' ? { state: 'needs_you' as const, reason: r.reason ?? null } : r.kind === 'working' ? { state: 'running' as const, reason: null } : r.kind === 'unread' ? { state: 'new_reply' as const, reason: null } : { state: 'quiet' as const, reason: null });

function RecapLine({ sessionId, at }: { sessionId: string; at: number }) {
  const line = useRecapLine(sessionId, at);
  const raw = line === undefined ? C.recapLoading : line === null ? C.noRecap : `${C.asked}: ${line}`;
  const plain = stripInlineMarkdown(raw);
  return <Truncate text={plain} className="block text-xs text-muted-foreground">{plain === raw ? undefined : <InlineMarkdown text={raw} />}</Truncate>;
}

function ChatRow({ r, now }: { r: HomeChat; now: number }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[r.projectId]);
  const quick = isQuickChat(project);
  // ticket 925: a recent chat that stopped with an error keeps its error mark here too (its sidebar row and header say Error); no rail, as
  // nothing waits on you once the error was seen.
  const ended = r.kind === 'pickUp' && r.session.status === 'error';
  const look: AttentionLook = ended ? { glyph: 'error', ...(ATTENTION_VISUAL.reason.error.text ? { text: ATTENTION_VISUAL.reason.error.text } : {}) } : lookOf(stateOf(r));
  const source = ended ? ATTENTION_STATE.reasons.error.word : sourceOf(r);
  const place = quick || !project ? C.noProject : placeOf(project);
  const title = sessionLabel(r.session);
  return (
    <li>
      <button type="button" data-home-row={r.session.id} data-home-kind={r.kind} onClick={() => void actions.openChat(r.projectId, r.session.id)}
        title={[title, [source, place].filter(Boolean).join(' · ')].join('\n')}
        className="relative flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {look.rail ? <span aria-hidden className={cn('absolute inset-y-1 left-0 w-0.5 rounded-full', look.rail)} /> : null}
        <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind={look.glyph} label={source || title} /></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <Truncate text={title} className="min-w-0 flex-1 text-sm text-foreground" />
            <CliMark session={r.session} surface="panel" />
          </span>
          <span className="flex min-w-0 items-center gap-1 text-xs">
            {source ? <><span className={cn('shrink-0', look.text ?? 'text-subtle-foreground')}>{source}</span><span aria-hidden className="text-subtle-foreground">·</span></> : null}
            <Truncate text={place} className="min-w-0 text-muted-foreground" />
          </span>
          {r.kind === 'pickUp' ? <RecapLine sessionId={r.session.id} at={r.session.lastEventAt} /> : null}
        </span>
        <span className="shrink-0 self-start pt-0.5 text-xs tabular-nums text-subtle-foreground">{formatAge(Math.max(0, now - r.at))}</span>
      </button>
    </li>
  );
}

function UnsavedRow({ u, now }: { u: HomeUnsaved; now: number }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[u.projectId]);
  const card: ProjectCard = u.card;
  const why = unsavedWhy(card).join(' · ');
  const name = projectLabel(project);
  return (
    <li>
      <button type="button" data-home-unsaved={u.projectId} onClick={() => void actions.openChat(u.projectId)} title={`${name}\n${why}`}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex size-icon shrink-0 items-center justify-center">{project ? <PlaceIcon project={project} className="size-icon-sm text-muted-foreground" /> : null}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <Truncate text={name} className="text-sm text-foreground" />
          <Truncate text={`${PROJECT_CARDS.copy.states[card.state]} · ${why}`} className="text-xs text-muted-foreground" />
        </span>
        <span className="shrink-0 self-start pt-0.5 text-xs tabular-nums text-subtle-foreground">{card.lastActivityAt === null ? '' : formatAge(Math.max(0, now - card.lastActivityAt))}</span>
      </button>
    </li>
  );
}

const TICKET_LOOK: Readonly<Record<TicketState, Parameters<typeof lookOf>[0]>> = {
  needs_you: { state: 'needs_you', reason: 'answer' }, running: { state: 'running', reason: null }, new_reply: { state: 'new_reply', reason: null }, quiet: { state: 'quiet', reason: null },
};

function TicketRow({ t, now }: { t: HomeTicket; now: number }) {
  const actions = useActions();
  const look = lookOf(TICKET_LOOK[t.state]);
  const word = ATTENTION_STATE.states[TICKET_LOOK[t.state].state].word || t.key;
  const title = sessionLabel(t.newest);
  return (
    <li>
      <button type="button" data-home-ticket={t.key} data-home-ticket-state={t.state} onClick={() => void actions.openChat(t.newest.projectId, t.newest.id)}
        title={`${t.key} · ${C.ticketChats(t.chats.length)}\n${t.chats.map(sessionLabel).join('\n')}\n${C.ticketNoJira}`}
        className="relative flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {look.rail ? <span aria-hidden className={cn('absolute inset-y-1 left-0 w-0.5 rounded-full', look.rail)} /> : null}
        <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind={look.glyph} label={word} /></span>
        <span className="shrink-0 font-mono text-xs text-foreground">{t.key}</span>
        <Truncate text={title} className="min-w-0 flex-1 text-sm text-muted-foreground" />
        <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">{C.ticketChats(t.chats.length)}</span>
        <span className="w-12 shrink-0 text-right text-xs tabular-nums text-subtle-foreground">{formatAge(Math.max(0, now - t.at))}</span>
      </button>
    </li>
  );
}

const more = (n: number) => (n > 0 ? <p data-home-more className="px-2 pb-1 text-xs text-subtle-foreground">{C.more(n)}</p> : null);
const chatKey = (r: HomeChat) => r.session.id;
const unsavedKey = (u: HomeUnsaved) => u.projectId;
const ticketKey = (t: HomeTicket) => t.key;

function useSectionBlocks(s: HomeSections, now: number): Record<HomeSectionId, ReactNode> {
  const review = useHeld(s.review, chatKey);
  const working = useHeld(s.working, chatKey);
  const pickUp = useHeld(s.pickUp, chatKey);
  const unsaved = useHeld(s.unsaved, unsavedKey);
  const tickets = useHeld(s.tickets, ticketKey);
  return {
    review: <Section id="review" count={review.length + s.more.review} empty={review.length === 0} foot={more(s.more.review)}>{review.map((r) => <ChatRow key={r.session.id} r={r} now={now} />)}</Section>,
    working: <Section id="working" count={working.length} empty={working.length === 0}>{working.map((r) => <ChatRow key={r.session.id} r={r} now={now} />)}</Section>,
    pickUp: <Section id="pickUp" count={pickUp.length} empty={pickUp.length === 0}>{pickUp.map((r) => <ChatRow key={r.session.id} r={r} now={now} />)}</Section>,
    unsaved: <Section id="unsaved" count={unsaved.length + s.more.unsaved} empty={unsaved.length === 0} foot={more(s.more.unsaved)}>{unsaved.map((u) => <UnsavedRow key={u.projectId} u={u} now={now} />)}</Section>,
    tickets: <Section id="tickets" count={tickets.length + s.more.tickets} empty={tickets.length === 0}
      foot={<>{more(s.more.tickets)}<p className="px-2 pb-1 text-2xs text-subtle-foreground">{C.ticketNoJira}</p></>}>{tickets.map((t) => <TicketRow key={t.key} t={t} now={now} />)}</Section>,
  };
}

/**
 * ticket 790 / ticket 925: nothing listed and no project open. A first run gets the one next step (open a folder, or a chat with no project),
 * centred on the page; someone whose projects are only closed gets the way back to them instead of "open a folder".
 */
function EmptyNext() {
  const actions = useActions();
  const hasProjects = useIdx((st) => Object.values(st.projects).some(isListedProject));
  const primary = 'inline-flex h-control items-center gap-2 rounded-md bg-foreground px-3.5 text-sm font-medium text-background hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const secondary = 'inline-flex h-control items-center gap-2 rounded-md px-1.5 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-16">
      <div data-testid="home-next" data-home-next={hasProjects ? 'closed' : 'first'} className="flex max-w-md flex-col items-start gap-2 text-left">
        <h2 className="text-base font-medium text-foreground">{hasProjects ? C.closedTitle : C.nextTitle}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{hasProjects ? C.closedHint : C.nextHint}</p>
        <div className="flex flex-wrap items-center gap-3 pt-2">
          {hasProjects
            ? <button type="button" data-testid="home-projects" onClick={() => actions.openProjects()} className={primary}>{C.openProjects}</button>
            : <button type="button" data-testid="home-open-folder" onClick={() => void actions.addFolder()} className={primary}>{C.openFolder}<Kbd keys={keysFor('project.open')} tone="on-inverse" /></button>}
          <button type="button" data-testid="home-new-chat" onClick={() => void actions.newChat()} className={secondary}>{C.newChat}<Kbd keys={keysFor('chat.new')} /></button>
        </div>
      </div>
    </div>
  );
}

/** ticket 879: projects are open but nothing is ready, working, recent, unsaved or ticketed. One line; the sidebar already lists the projects. */
function Quiet() {
  return <p data-testid="home-quiet" className="max-w-prose text-sm text-muted-foreground">{C.quiet}</p>;
}

function Body({ width }: { width: number | null }) {
  const now = useNow(RENDERER.ageTickMs);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const cards = useIdx((s) => s.projectCards);
  const snoozed = useIdx((s) => s.snoozes);
  const parked = usePrefs((p) => p.parked);
  const live = useIdx((s) => s.live);
  const needsYou = useNeedsYouList();
  const raw = useMemo(() => homeSections({ sessions, projects, pendingArchive, attention, needsYou, cards, snoozed, parked, live, now }),
    // `now` moves every age tick; the lists themselves only change with the store, so the minute tick is enough.
    [sessions, projects, pendingArchive, attention, needsYou, cards, snoozed, parked, live, now]);
  // Sections held while the pointer or focus is on the page (holdSections), then rows held in place within each (useHeld).
  const holding = useContext(SidebarHold);
  const last = useRef<HomeSections | null>(null);
  const s = holdSections(last.current, raw, holding);
  last.current = s;
  const blocks = useSectionBlocks(s, now);
  const counts: Record<HomeSectionId, number> = {
    review: s.review.length + s.more.review, working: s.working.length,
    pickUp: s.pickUp.length, unsaved: s.unsaved.length + s.more.unsaved, tickets: s.tickets.length + s.more.tickets,
  };
  const any = HOME_PAGE.sections.some((id) => counts[id] > 0);
  const anyOpen = useIdx((st) => st.windowProjectIds.some((id) => st.projects[id] && !st.projects[id]!.quick));
  if (!any) return anyOpen ? <Quiet /> : <EmptyNext />;
  // ticket 879: Home says only what the sidebar does not: no Needs you list and no project grid here (the sidebar has both, once).
  const layout = HOME_PAGE.columns.find((c) => width !== null && width >= c.minPx)?.layout ?? [HOME_PAGE.sections];
  const shown = layout.map((col) => col.filter((id) => counts[id] > 0)).filter((col) => col.length > 0);
  return (
    <div data-home-columns={shown.length} className="grid min-h-0 flex-1 items-start gap-3 overflow-y-auto pb-3"
      style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
      {shown.map((col, i) => <div key={i} className="flex min-w-0 flex-col gap-3">{col.map((id) => <div key={id}>{blocks[id]}</div>)}</div>)}
    </div>
  );
}

/**
 * ticket 727 Home: where a main window lands with nothing in front (sidebar Home, ⌘K). Needs you · Ready for review · Working · Pick up where you left ·
 * Unsaved work in old folders · My tickets, in that fixed order, from what the window already holds (no Jira, no model). Only Needs you is
 * amber. Rows never move under the pointer (stableOrder.ts); every row says where its fact came from and how old it is.
 */
export function HomePage() {
  const client = useClient();
  const store = useIdxStore();
  const root = useRef<HTMLElement>(null);
  const width = useElementWidth(root);
  const hold = useSidebarHold(root);
  useEffect(() => { void loadAllSessions(client, store); }, [client, store]);
  useProjectCardsSync();
  return (
    <SidebarHold.Provider value={hold}>
      <section ref={root} aria-label={C.title} data-home-page className="@container flex h-full min-h-0 w-full flex-col gap-4 px-page-gutter pt-6">
        <h1 className="text-xs font-medium tracking-wide text-muted-foreground">{C.title}</h1>
        <Body width={width} />
      </section>
    </SidebarHold.Provider>
  );
}
