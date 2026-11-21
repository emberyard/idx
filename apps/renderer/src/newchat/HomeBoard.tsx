import { HOME_PAGE } from '@idx/protocol/config-home';
import { APPROVALS, LAYOUT, NEEDS_YOU, PROJECTS_PAGE, RENDERER, USAGE_PAGE } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { CheckCheck, Gauge, Loader2, TriangleAlert } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStopChat } from '../chat/stopChat';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { focusWaitingCardSoon } from '../app/regions';
import { resetText, useAccountMeta } from '../accounts/meta';
import { clockText } from '../activity/limitsModel';
import { isSafePermission } from '../approval/allowAllSafe';
import { useAnswerFlow } from '../approval/useAnswerFlow';
import type { Permission } from '../host/rpc';
import { askText, byUrgency, doneRows, needsKind, quietMs, riskTier, singleQuestion, workingRows } from '../inbox/inboxModel';
import { DoneRow } from '../inbox/DoneRow';
import { WorkingRow } from '../inbox/WorkingRow';
import { useDoneToday } from '../inbox/useDoneToday';
import { usePendingRequests } from '../inbox/usePendingRequests';
import { useWorkingMessages } from '../inbox/useWorkingMessages';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { AddProjectDialog } from '../projects/AddProjectDialog';
import { ChatMark } from '../sidebar/marks';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { isListedProject, placeOf, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { Button, type GlyphKind, Row, StatusGlyph, TextLink, Tooltip } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { CliMark } from '../ui/CliMark';
import { Bar } from '../usage/UsageStrip';
import { headlineWindow } from '../usage/barModel';
import { stripAccounts } from '../usage/stripModel';
import { RecentChats } from './RecentChats';
import { PermissionsOffer, usePermissionsOffer } from '../settings/Permissions';

const B = PROJECTS_PAGE.board;

/** One area of the board: a quiet heading with its count, then its rows. No box: the areas are told apart by a hairline and space. */
function Area({ id, label, count, tone = 'muted', className, children }: { id: string; label: string; count: number; tone?: 'muted' | 'attn'; className?: string | undefined; children: ReactNode }) {
  return (
    <section aria-label={label} data-home-area={id} className={cn('flex min-w-0 flex-col gap-2', className)}>
      <h2 className="flex h-7 items-center gap-2 card-title text-foreground">
        {tone === 'attn' && count > 0 ? <span aria-hidden className="size-1.5 rounded-full bg-attn" /> : null}
        {label}
        {count > 0 ? <span className="tabular-nums font-normal text-muted-foreground">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

const Calm = ({ text }: { text: string }) => <p data-home-calm className="py-1 type-meta text-muted-foreground">{text}</p>;

/* ── Needs you ─────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * One waiting chat on one line pair: what is asked in plain words (the command in mono), where and how long ago, and the answer at the right.
 * A request the host rated safe is answered here (Allow / Deny, the same rule as Allow all safe); anything else is Deny or Review, and Review
 * opens the chat with its card in focus, where the card's own rules (confirm, hold) apply.
 */
function NeedLine({ entry, fetched, disarmed }: { entry: NeedsYouEntry; fetched: ReadonlySet<string>; disarmed: boolean }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const project = useIdx((s) => s.projects[entry.projectId]);
  const kind = needsKind(entry.waiting, fetched);
  const request = entry.waiting.requests[0];
  const tool = !!request && (kind === 'tool' || kind === 'edit');
  const safe = useIdx((s) => (tool && request ? isSafePermission(s, request) : false));
  const tier = tool && request ? riskTier(request) : null;
  const worst = entry.waiting.cause === 'permission' ? worstRisk(entry.waiting.requests) : null;
  const raw: GlyphKind = kind === 'error' ? 'error' : worst ? glyphOfRisk(worst) : entry.waiting.cause === 'permission' ? 'approval' : 'input';
  const glyph: GlyphKind = raw.startsWith('approval') ? 'approval' : raw;
  const q = request && kind === 'question' ? singleQuestion(request) : null;
  const ask = tool && request ? askText(request) : q?.question ?? entry.waiting.attention?.summary ?? entry.session.lastError ?? NEEDS_YOU.cause[entry.waiting.cause];
  const title = sessionLabel(entry.session);
  const open = (): void => { void actions.openChat(entry.projectId, entry.sessionId); if (entry.waiting.cause === 'permission') focusWaitingCardSoon(); };
  const age = formatAge(Math.max(0, now - entry.since));
  return (
    <li data-home-need={entry.sessionId} data-kind={kind} data-safe={safe || undefined} data-risk={tier ?? undefined}
      className="group/need flex min-w-0 items-start gap-3 border-t border-border py-3 first:border-t-0 first:pt-1">
      <span className="mt-0.5 shrink-0"><ChatMark kind={glyph} label={NEEDS_YOU.cause[entry.waiting.cause]} /></span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <TextLink tone="inherit" onClick={open} className="min-w-0 truncate type-ui font-medium text-foreground no-underline hover:underline">{title}</TextLink>
        <p data-home-ask className={cn('min-w-0 text-muted-foreground', tool ? 'truncate font-mono type-meta' : 'line-clamp-2 type-meta')} title={ask}>{ask}</p>
        <p className="flex min-w-0 items-center gap-1.5 type-caption text-subtle-foreground">
          {tier === 'high' && request?.risk?.reason ? <><span className="min-w-0 truncate font-medium text-danger-text">{request.risk.reason}</span><span aria-hidden>·</span></> : null}
          <span className="min-w-0 truncate">{placeOf(project)}</span>
          <CliMark session={entry.session} surface="panel" />
          <span aria-hidden>·</span>
          <time className="shrink-0 tabular-nums" dateTime={new Date(entry.since).toISOString()}>{age}</time>
        </p>
      </div>
      <div className={cn('flex shrink-0 items-center gap-1.5 pt-0.5', disarmed && '[&_button]:cursor-progress')} aria-busy={disarmed || undefined}>
        {tool && request ? <ToolAnswer request={request} safe={safe} disarmed={disarmed} onReview={open} /> : null}
        {!tool ? <Button size="sm" variant="secondary" data-home-open onClick={open}>{kind === 'question' || kind === 'questions' || kind === 'form' ? B.answer : kind === 'terminal' ? B.reply : B.open}</Button> : null}
      </div>
    </li>
  );
}

/**
 * The answer buttons of a tool request, through the same flow as the approval card (so a safe Allow keeps its Undo window and Deny is sent at
 * once). Anything not rated safe offers Review, which opens the chat at its card.
 */
function ToolAnswer({ request, safe, disarmed, onReview }: { request: Permission; safe: boolean; disarmed: boolean; onReview(): void }) {
  const flow = useAnswerFlow(request);
  const guard = (f: () => void) => (): void => { if (!disarmed) f(); };
  if (flow.state === 'undo' || flow.state === 'sent') {
    return (
      <span className="flex items-center gap-1.5 type-meta text-muted-foreground" role="status">
        {flow.decision === 'deny' ? B.denied : B.allowed}
        {flow.state === 'undo' ? <Button size="sm" variant="quiet" data-home-undo onClick={flow.undo}>{B.undo}</Button> : null}
      </span>
    );
  }
  if (flow.state === 'confirm') {
    // A request that needs care asks once more, as on its card.
    return (
      <>
        <Button size="sm" variant="quiet" data-home-not-now onClick={flow.cancel}>{B.notNow}</Button>
        <Button size="sm" variant="primary" data-home-confirm onClick={guard(() => flow.press('allow'))}>{B.confirmAllow}</Button>
      </>
    );
  }
  return (
    <>
      <Button size="sm" variant="quiet" data-home-deny onClick={guard(() => flow.press('deny'))}>{B.deny}</Button>
      {safe ? <Button size="sm" variant="primary" data-home-allow onClick={guard(() => flow.press('allow'))}>{B.allow}</Button>
        : <Button size="sm" variant="secondary" data-home-review onClick={onReview}>{B.review}</Button>}
    </>
  );
}

function NeedsArea({ list, fetched, offer, className }: { list: readonly NeedsYouEntry[]; fetched: ReadonlySet<string>; offer: ReturnType<typeof usePermissionsOffer>; className?: string }) {
  const actions = useActions();
  const shown = list.slice(0, B.needsMax);
  const more = list.length - shown.length;
  // Whenever the list changes shape every answer button rests for the arming window, so a second click aimed at a row that moved never lands on another request.
  const shape = shown.map((e) => e.sessionId).join(',');
  const seen = useRef(shape);
  const [disarmed, setDisarmed] = useState(false);
  useLayoutEffect(() => {
    if (seen.current === shape) return;
    seen.current = shape;
    setDisarmed(true);
    const id = window.setTimeout(() => setDisarmed(false), APPROVALS.armMs);
    return () => window.clearTimeout(id);
  }, [shape]);
  return (
    <Area id="needs" label={B.needs} count={list.length} tone="attn" className={className}>
      {/* A first-run question from the app itself (macOS permissions) waits here with the agents' questions, never floating over the page. */}
      {offer.show ? <PermissionsOffer offer={offer} /> : null}
      {list.length === 0 ? (offer.show ? null : <Calm text={B.calm.needs} />) : (
        <ul className="flex flex-col">
          {shown.map((e) => <NeedLine key={e.sessionId} entry={e} fetched={fetched} disarmed={disarmed} />)}
          {more > 0 ? (
            <li className="border-t border-border pt-2">
              <Button size="sm" variant="quiet" data-deck-more onClick={() => actions.openHome()} className="-ml-3">{PROJECTS_PAGE.deckMore(more)}</Button>
            </li>
          ) : null}
        </ul>
      )}
    </Area>
  );
}

/* ── Working now ───────────────────────────────────────────────────────────────────────────────────────── */

type Working = ReturnType<typeof workingRows>[number];

function WorkingArea({ rows, limited, className }: { rows: readonly Working[]; limited: readonly { id: string; projectId: string; at: number }[]; className?: string }) {
  // The one clock of the area: it redraws once a second, nothing above it does.
  const now = useNow(RENDERER.clockTickMs);
  const stop = useStopChat();
  const actions = useActions();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const shown = rows.slice(0, B.workingMax);
  useWorkingMessages(shown.map((r) => r.session.id));
  const stalled = (id: string): boolean => { const q = quietMs(lastSignal(id), now); return q !== null && q >= HOME_PAGE.quietAmberMs; };
  const count = rows.length + limited.length;
  return (
    <Area id="working" label={B.working} count={count} className={className}>
      {count === 0 ? <Calm text={B.calm.working} /> : (
        <ul className="-mx-2 flex flex-col">
          {shown.map((r) => <WorkingRow key={r.session.id} row={r} now={now} active={false} narrow={false} stalled={stalled(r.session.id)} onStop={(id) => void stop(id)} />)}
          {limited.map((l) => {
            const s = sessions[l.id];
            if (!s) return null;
            return (
              <li key={l.id} data-home-limited={l.id}>
                <Row variant="list" size="md" title={sessionLabel(s)} leading={<StatusGlyph kind="limit" label={B.limitWait(clockText(l.at, now))} />}
                  onClick={() => void actions.openChat(l.projectId, l.id)} controlProps={{ 'aria-description': placeOf(projects[l.projectId]) }}
                  meta={<span className="type-caption text-muted-foreground">{B.limitWait(clockText(l.at, now))}</span>} />
              </li>
            );
          })}
          {rows.length > shown.length ? (
            <li><Button size="sm" variant="quiet" data-home-working-more onClick={() => actions.openHome()} className="ml-1">{PROJECTS_PAGE.deckMore(rows.length - shown.length)}</Button></li>
          ) : null}
        </ul>
      )}
    </Area>
  );
}

/* ── Recent results ────────────────────────────────────────────────────────────────────────────────────── */

function ResultsArea({ rows, hasChats, className }: { rows: ReturnType<typeof doneRows>; hasChats: boolean; className?: string }) {
  const now = useNow(RENDERER.ageTickMs);
  const shown = rows.slice(0, B.resultsMax);
  // Nothing finished today: the last chats stand in, so this area is still a way back into work.
  if (rows.length === 0 && hasChats) {
    return (
      <Area id="results" label={B.recentChats} count={0} className={className}>
        <div className="-mx-2"><RecentChats bare heading={false} /></div>
      </Area>
    );
  }
  return (
    <Area id="results" label={B.results} count={rows.length} className={className}>
      {rows.length === 0 ? <Calm text={B.calm.results} /> : (
        <ul className="-mx-2 flex flex-col">
          {shown.map((r) => <DoneRow key={r.session.id} row={r} now={now} active={false} />)}
        </ul>
      )}
    </Area>
  );
}

/* ── Limits ────────────────────────────────────────────────────────────────────────────────────────────── */

/** The headline limit of every account the agents reported on, on one thin line; a click opens Activity (all windows, per account). */
function LimitsGlance() {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_PAGE.tickMs);
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  const lines = accounts.flatMap((a) => { const w = headlineWindow(a); return w ? [{ a, w }] : []; });
  if (lines.length === 0) return null;
  return (
    <div data-home-limits className="flex min-w-0 flex-wrap items-center justify-end gap-x-6 gap-y-1">
      <span className="type-caption text-subtle-foreground">{B.limits}</span>
      {lines.map(({ a, w }) => {
        const p = profiles.find((x) => x.id === a.id);
        const icon = brandIconForAccountKind(p?.kind ?? p?.provider);
        const reset = resetText(w.resetsAt, now);
        return (
          <Tooltip key={a.id} label={B.openActivity}><Button size="sm" variant="quiet" data-home-limit={a.id} onClick={() => actions.openActivity()}
            className="min-w-0 gap-2 type-meta font-normal text-muted-foreground hover:text-foreground">
            {icon ? <BrandIcon id={icon} size="icon-sm" /> : null}
            <span className="max-w-40 truncate text-foreground">{a.label}</span>
            <Bar w={w} className="w-16" />
            <span className={cn('tabular-nums', w.reached && 'font-medium text-foreground')}>{w.reached ? 'Limit reached' : w.percent !== undefined ? `${w.percent}%` : '—'}</span>
            {reset ? <span className="truncate text-subtle-foreground">{reset}</span> : null}
          </Button></Tooltip>
        );
      })}
    </div>
  );
}

/* ── First run ─────────────────────────────────────────────────────────────────────────────────────────── */

/** No project and nothing running: what the page is for, one step, and beside it a small inert picture of the page in use. */
function Teach() {
  const [adding, setAdding] = useState(false);
  const T = B.teach;
  return (
    <div data-home-teach className="@container mx-auto w-full px-page-gutter pt-14" style={{ maxWidth: LAYOUT.pageColumnWide }}>
      <div className="grid grid-cols-1 items-center gap-12 border-t border-border pt-10 @4xl:grid-cols-2">
        <div className="flex min-w-0 flex-col items-start gap-5">
          <h2 className="section-title text-pretty">{T.title}</h2>
          <ul className="flex flex-col gap-2.5">
            {T.benefits.map((b, i) => {
              const Icon = [TriangleAlert, Loader2, CheckCheck, Gauge][i]!;
              return <li key={b} className="flex items-center gap-3 type-ui text-foreground"><Icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />{b}</li>;
            })}
          </ul>
          <Button data-home-add-project onClick={() => setAdding(true)}>{T.action}</Button>
        </div>
        <div aria-hidden data-empty-example className="pointer-events-none hidden min-w-0 select-none flex-col gap-5 rounded-xl bg-well p-6 @4xl:flex">
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-2 type-caption text-muted-foreground"><span className="size-1.5 rounded-full bg-attn" />{B.needs}</span>
            <span className="type-ui font-medium">{T.example.needs.title}</span>
            <span className="flex items-center justify-between gap-3"><code className="truncate font-mono type-meta text-muted-foreground">{T.example.needs.ask}</code>
              <span className="flex shrink-0 gap-1.5"><span className="rounded-md px-2.5 py-1 type-meta text-muted-foreground">{B.deny}</span><span className="rounded-md bg-accent-solid px-2.5 py-1 type-meta text-accent-on">{B.allow}</span></span></span>
          </div>
          <div className="flex flex-col gap-1 border-t border-border pt-4">
            <span className="type-caption text-muted-foreground">{B.working}</span>
            <span className="flex items-center gap-2 type-ui"><Loader2 className="size-icon text-muted-foreground" />{T.example.working.title}<span className="ml-auto type-meta text-muted-foreground">{T.example.working.note}</span></span>
          </div>
          <div className="flex flex-col gap-1 border-t border-border pt-4">
            <span className="type-caption text-muted-foreground">{B.results}</span>
            <span className="flex items-center gap-2 type-ui"><CheckCheck className="size-icon text-success-foreground" />{T.example.done.title}<span className="ml-auto type-meta text-muted-foreground">{T.example.done.note}</span></span>
          </div>
        </div>
      </div>
      <AddProjectDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

/* ── The board ─────────────────────────────────────────────────────────────────────────────────────────── */

/** What the board would show, so the page can tell whether it has one (the box sits higher when it does). */
function useBoard() {
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const queuedMap = useIdx((s) => s.queued);
  const resumeAt = useIdx((s) => s.resumeAt);
  const snoozes = useIdx((s) => s.snoozes);
  const parked = usePrefs((p) => p.parked);
  const all = useNeedsYouList();
  const fetched = usePendingRequests(all);
  const needs = useMemo(() => byUrgency(all, fetched), [all, fetched]);
  const done = useDoneToday();
  const waitingIds = useMemo(() => new Set(all.map((e) => e.sessionId)), [all]);
  const queued = useMemo(() => new Set(Object.keys(queuedMap)), [queuedMap]);
  const working = useMemo(() => workingRows({ sessions, projects, pendingArchive, waiting: waitingIds, queued }), [sessions, projects, pendingArchive, waitingIds, queued]);
  const limited = useMemo(() => Object.entries(resumeAt).flatMap(([id, w]) => {
    const s = sessions[id];
    return w.state === 'waiting' && s && s.status !== 'working' && !waitingIds.has(id) && projects[s.projectId] ? [{ id, projectId: s.projectId, at: w.at }] : [];
  }), [resumeAt, sessions, projects, waitingIds]);
  const busy = useMemo(() => new Set([...waitingIds, ...working.map((w) => w.session.id)]), [waitingIds, working]);
  const away = useMemo(() => new Set([...Object.keys(snoozes), ...Object.keys(parked)]), [snoozes, parked]);
  const results = useMemo(() => doneRows(done.results, { sessions, projects, pendingArchive, attention, busy, queued, away }), [done.results, sessions, projects, pendingArchive, attention, busy, queued, away]);
  const hasChats = useMemo(() => Object.values(sessions).some((x) => !x.archived && projects[x.projectId] && !projects[x.projectId]!.archived), [sessions, projects]);
  const hasProjects = useMemo(() => Object.values(projects).some(isListedProject), [projects]);
  const offer = usePermissionsOffer();
  return { needs, fetched, working, limited, results, hasChats, hasProjects, offer };
}

/**
 * Under the New chat box on every window size: Needs you, Working now and Recent results. Three columns side by side on a big window (a hairline
 * between them), Needs you beside the other two on a laptop, one column on a small window. Nothing is boxed: rows sit on the page.
 */
export function HomeBoard() {
  const { needs, fetched, working, limited, results, hasChats, hasProjects, offer } = useBoard();
  const any = offer.show || needs.length > 0 || working.length > 0 || limited.length > 0 || results.length > 0 || hasChats;
  if (!any) return hasProjects ? null : <Teach />;
  const quiet = !offer.show && needs.length === 0 && working.length === 0 && limited.length === 0 && results.length === 0;
  const summary = B.summary(needs.length, working.length + limited.length, results.length);
  return (
    <div data-home-board data-quiet={quiet || undefined} className="@container mx-auto w-full px-page-gutter pt-14 pb-12" style={{ maxWidth: quiet ? LAYOUT.pageColumnWide : LAYOUT.pageColumnSplit }}>
      <div className="mb-5 flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-border pb-3">
        <p className="type-meta text-muted-foreground">{quiet ? B.calm.all : summary}</p>
        <LimitsGlance />
      </div>
      {quiet ? (
        // Nothing waits, runs or finished today: the board is one calm line and the last chats, in two columns, not three empty headings.
        <section aria-label={B.recentChats} data-home-area="recent" className="-mx-2"><RecentChats bare columns heading={false} /></section>
      ) : (
        <div className="grid grid-cols-1 items-start gap-y-10 @5xl:grid-cols-2 @7xl:grid-cols-3">
          <NeedsArea list={needs} fetched={fetched} offer={offer} className="@5xl:row-span-2 @5xl:self-stretch @5xl:border-r @5xl:border-border @5xl:pr-10 @7xl:row-span-1" />
          <WorkingArea rows={working} limited={limited} className="@5xl:pl-10 @7xl:self-stretch @7xl:border-r @7xl:border-border @7xl:pr-10" />
          <ResultsArea rows={results} hasChats={hasChats} className="@5xl:pl-10" />
        </div>
      )}
    </div>
  );
}
