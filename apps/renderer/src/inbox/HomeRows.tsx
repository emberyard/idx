import { HOME_PAGE } from '@idx/protocol/config-home';
import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { CLI_MARK } from '#config';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import { memo, type MouseEvent, type ReactNode, useEffect, useRef } from 'react';
import { useChatRoster } from '../agentruns/useRoster';
import { agentOfSession } from '../ui/CliMark';
import { modelLabel, isUnresolvedModelId } from '../composer/models';
import { cn } from '../lib/cn';
import { formatAge, formatElapsed, plainWhen } from '../lib/format';
import { plainStop } from '../lib/plainError';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import type { NeedsYouEntry } from '../store/attention';
import { Button, IconButton, StatusGlyph, TextLink, Tooltip, Truncate } from '../ui';
import { useOverflowing } from '../ui/Truncate';
import { MoreIcon } from '../ui/icons';
import { RiskLabel } from '../approval/CardFrame';
import { riskHint } from '../approval/riskWord';
import { isChatStopped } from '../chat/stoppedAsk';
import { useSwapGuard } from '../chat/cardFocus';
import { str } from '../chat/toolSteps';
import { RowAnswer } from './RowAnswer';
import { usePr } from '../ship/usePr';
import { chipWord } from '../ship/model';
import { liveStepOf } from './liveStep';
import { StallActions } from '../work/StallActions';
import type { WorkUpdate } from '@idx/protocol/schemas';
import { type DoneRow as DoneModel, finishedLine, needsAsk, type NeedsKind, riskTier, type WorkingRow as WorkingModel } from './inboxModel';

const L = HOME_PAGE.copy.list;

/**
 * ticket 1602 / 2019: ONE line per row on ONE column grid, the same in every group, so every column starts at one x:
 * mark · chat name · what · project · time · actions. The actions column has a fixed width (no row's buttons move another row's columns).
 * Below the narrow width (a small window, the largest text) the project drops and what is asked and its buttons take their own lines, so a command stays whole.
 */
export const ROW_GRID = 'grid grid-cols-[1rem_minmax(0,13rem)_minmax(0,1fr)_minmax(0,8rem)_4.5rem_13rem] items-center gap-x-4 @max-5xl:grid-cols-[1rem_minmax(0,1fr)_4.5rem] @max-5xl:[&>[data-col=project]]:hidden @max-5xl:[&>[data-col=what]]:col-span-2 @max-5xl:[&>[data-col=what]]:col-start-2 @max-5xl:[&>[data-col=actions]]:col-span-2 @max-5xl:[&>[data-col=actions]]:col-start-2';

/** A group head (Failed and Error rows are red only with the X glyph and the word, from `StatusGlyph` kind `error`): a plain word and its count. Only Needs you carries colour (a small amber dot beside the count). */
export function GroupHead({ id, label, count, amber = false }: { id: 'needs' | 'working' | 'done' | 'review'; label: string; count: number; amber?: boolean }) {
  return (
    <h2 data-testid={`home-head-${id}`} className="flex h-8 items-center gap-2 card-title text-foreground">
      {amber && count > 0 ? <span aria-hidden data-testid="home-needs-dot" className="size-1.5 shrink-0 rounded-full bg-attn" /> : null}
      <span>{label}</span>
      <span data-testid={`home-count-${id}`} className={cn('tabular-nums type-caption font-normal', amber && count > 0 ? 'text-attn-text' : 'text-muted-foreground')}>{count}</span>
    </h2>
  );
}

/** An empty group is one quiet line. No icon, no card. */
export function QuietLine({ id, text }: { id: 'needs' | 'working' | 'done'; text: string }) {
  return <p data-testid={`inbox-empty-${id}`} className="py-2 type-meta text-muted-foreground">{text}</p>;
}

const Cell = ({ col, children, className }: { col: 'project' | 'time'; children?: ReactNode; className?: string }) => (
  <span data-col={col} className={cn('flex min-w-0 items-center gap-2 type-meta text-muted-foreground', col === 'time' && 'justify-end tabular-nums', className)}>{children}</span>
);

/** The agent and model a chat runs on, as the CLI reported them; the model is left out when it is not reported (never a raw id). */
export function useAgentModel(session: Pick<WorkingModel['session'], 'kind' | 'profileId' | 'model'>): string | null {
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const agent = agentOfSession(session, profiles);
  if (!agent) return null;
  const profile = profiles.find((p) => p.id === session.profileId);
  const effective = session.model ?? profile?.model ?? null;
  const named = effective ? modelLabel(effective, models) : null;
  const model = !effective || isUnresolvedModelId(effective, models) ? null : named;
  return L.agentModel(CLI_MARK.names[agent], model);
}

/** One row's shell: a click anywhere that is not a control opens its chat (ticket 2019: no Open button; the chat's name is the keyboard's way in). */
export function Line({ testId, session, onOpen, extra, children, className }: { testId: string; session: string; onOpen(): void; extra?: Record<string, string | boolean | undefined>; children: ReactNode; className?: string }) {
  const click = (e: MouseEvent<HTMLDivElement>): void => { if (!(e.target as Element).closest('button, a, input, textarea, select, [role="menu"]')) onOpen(); };
  return <div data-testid={testId} data-session={session} {...extra} onClick={click} className={cn(ROW_GRID, 'min-h-10 cursor-pointer rounded-md px-2 py-1.5 hover:bg-hover', className)}>{children}</div>;
}

/** The first column of every row: the chat's name, which opens it. `more` is said on hover with the whole name. */
export function ChatName({ name, more, onOpen }: { name: string; more?: string | undefined; onOpen(): void }) {
  return (
    <span data-col="chat" className="flex min-w-0">
      <TextLink tone="inherit" data-testid="home-open" onClick={onOpen} className="flex min-w-0 max-w-full text-sm text-foreground no-underline hover:underline">
        <Truncate text={name} {...(more ? { full: `${name} \u00b7 ${more}` } : {})} className="min-w-0" data-testid="row-chat" />
      </TextLink>
    </span>
  );
}

const What = ({ children }: { children?: ReactNode }) => <span data-col="what" className="flex min-w-0 items-center gap-2">{children}</span>;
const Actions = ({ children }: { children?: ReactNode }) => <span data-col="actions" className="flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</span>;

/* ── Needs you ───────────────────────────────────────────────────────────────────────────────────────────── */

export interface NeedsLineProps { entry: NeedsYouEntry; kind: NeedsKind; now: number; active: boolean; open: boolean; /** ticket 1938: the page's one filled button (the keyboard row, else the first). */ primary?: boolean; /** The list just changed shape: answer buttons are off for the arming window. */ disarmed?: boolean; onToggle(): void }

export const NeedsLine = memo(function NeedsLine({ entry, kind, now, active, open, primary = false, disarmed = false, onToggle }: NeedsLineProps) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[entry.projectId]);
  const stopped = useIdx((s) => isChatStopped(s, entry.sessionId));
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const ask = needsAsk(entry.waiting, kind, entry.waiting.attention?.summary ?? plainStop(entry.session.lastError));
  const failed = kind === 'error';
  const request = entry.waiting.requests[0];
  const tier = request && (kind === 'tool' || kind === 'edit') ? riskTier(request) : null;
  // ticket 2019: a Low or Medium command is answered on its row only when ALL of it is on the row: one request, one line, nothing cut.
  const command = request?.tool === 'Bash' ? str(request.input, 'command')?.trim() ?? null : null;
  const commandRef = useRef<HTMLElement>(null);
  const commandLines = command?.split(/\r\n|[\r\n\u2028\u2029]/) ?? [];
  const cut = useOverflowing([commandRef], [command, request?.id]);
  const onRow = request !== undefined && kind === 'tool' && tier !== 'high' && entry.waiting.requests.length === 1 && !stopped && !!command && commandLines.length === 1 && !cut;
  // ticket 1880: a newer request can take this line just before a click lands.
  const swap = useSwapGuard(request?.id);
  const openChat = (): void => void actions.openChat(entry.projectId, entry.sessionId);
  const line = (answers: ReactNode) => (
    <Line testId="home-needs-line" session={entry.sessionId} onOpen={openChat}>
      <StatusGlyph kind={failed ? 'error' : 'approval'} label={failed ? HOME_PAGE.copy.failedChip : HOME_PAGE.copy.needsChip} mark="dot" />
      <ChatName name={sessionLabel(entry.session)} onOpen={openChat} />
      <What>
        {tier ? <span className="shrink-0"><RiskLabel tier={tier} hint={request ? riskHint(request) : undefined} /></span> : null}
        {command !== null && tier === 'high'
          // ticket 2023: a High command is read whole on its row (very long: it scrolls), never cut at the column's edge.
          ? <code ref={commandRef} data-testid="home-ask" data-whole className="max-h-40 min-w-0 overflow-y-auto whitespace-pre-wrap wrap-anywhere type-code text-foreground">{command}</code>
          : command !== null
          ? <code ref={commandRef} data-testid="home-ask" className="min-w-0 overflow-hidden text-ellipsis whitespace-pre type-code text-foreground">{commandLines[0]}</code>
          : <Truncate text={ask} className="min-w-0 text-sm text-foreground" data-testid="home-ask" />}
        {commandLines.length > 1 && tier !== 'high' ? <span data-testid="row-more-lines" className="shrink-0 type-meta text-muted-foreground">{L.moreLines(commandLines.length - 1)}</span> : null}
      </What>
      <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
      <Cell col="time">
        <Tooltip bare label={new Date(entry.since).toLocaleString()}><time data-testid="row-age" dateTime={new Date(entry.since).toISOString()}>{formatAge(Math.max(0, now - entry.since))}</time></Tooltip>
      </Cell>
      <Actions>{answers}</Actions>
    </Line>
  );
  const cardButton = <Button size="sm" variant={primary && !open ? 'primary' : 'secondary'} data-testid="home-answer" aria-expanded={open} onClick={onToggle}>{open ? L.hideAnswer : tier === 'high' ? SERIOUS_APPROVAL.copy.review : L.answer}</Button>;
  const whole = <IconButton size="xs" variant="quiet" label={L.wholeRequest} data-testid="home-answer" aria-expanded={open} onClick={onToggle}><MoreIcon aria-hidden /></IconButton>;
  return (
    <li ref={root} tabIndex={-1} data-testid="home-needs-row" data-session={entry.sessionId} data-kind={kind} data-active={active || undefined} data-open={open || undefined} className={cn('flex flex-col rounded-lg focus-ring', active && 'row-current')}>
      {request && kind === 'tool'
        ? <RowAnswer key={request.id} permission={request} on={onRow && !open} primary={primary} disarmed={disarmed} swap={swap} more={<Tooltip label={L.wholeRequest}>{whole}</Tooltip>} otherwise={cardButton} render={line} />
        : line(kind === 'quiet' || kind === 'unsent' ? <StallActions entry={entry} /> : cardButton)}
    </li>
  );
});

/** A line that is not a waiting chat: a usage limit or a queued worker (the feed's extras). Open is its one action. */
export function ExtraLine({ kind, sessionId, projectId, title, body, at, now }: { kind: string; sessionId: string; projectId: string; title: string; body: string; at: number; now: number }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[projectId]);
  const chat = useIdx((s) => s.sessions[sessionId]);
  const go = (): void => void actions.openChat(projectId, sessionId);
  return (
    <li data-testid="inbox-extra" data-kind={kind} data-session={sessionId} className="flex flex-col">
      <Line testId="home-extra-line" session={sessionId} onOpen={go}>
        <StatusGlyph kind={kind === 'limit' ? 'limit' : 'approval'} label={title} mark="dot" />
        <ChatName name={chat ? sessionLabel(chat) : title} onOpen={go} />
        <What><Truncate text={chat ? [title, body].filter(Boolean).join(' · ') : body} className="min-w-0 text-sm text-foreground" /></What>
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="time"><time dateTime={new Date(at).toISOString()}>{formatAge(Math.max(0, now - at))}</time></Cell>
        <Actions />
      </Line>
    </li>
  );
}

/* ── Working ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** The helpers of a chat, from the one roster count (`rosterCounts`), never counted here. Nothing is said for none. */
function HelpersCount({ sessionId }: { sessionId: string }) {
  const { counts } = useChatRoster(sessionId);
  if (counts.helpers === 0) return null;
  return <span data-testid="row-helpers" className="shrink-0 type-meta text-muted-foreground">{L.helpers(counts.helpers)}</span>;
}

export const WorkingLine = memo(function WorkingLine({ row, now, active }: { row: WorkingModel; now: number; active: boolean }) {
  const actions = useActions();
  const store = useIdxStore();
  const { session } = row;
  const project = useIdx((s) => s.projects[row.projectId]);
  const agentModel = useAgentModel(session);
  const step = row.agentsOnly ? null : liveStepOf(store.getState(), session.id, now);
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  // The chat's name leads the row; what it is doing follows. A chat kept working only by programs it started has no turn: those programs are named (the roster's helpers are counted apart).
  const title = sessionLabel(session);
  const doing = row.agentsOnly ? row.agents.map((a) => a.name).join(' · ') : step ?? '';
  const go = (): void => void actions.openChat(row.projectId, session.id);
  return (
    <li ref={root} data-testid="inbox-working-row" data-session={session.id} data-active={active || undefined} className={cn(active && 'row-current')}>
      <Line testId="home-working-line" session={session.id} onOpen={go}>
        <StatusGlyph kind="running" label={HOME_PAGE.copy.working} />
        <ChatName name={title} more={agentModel ?? undefined} onOpen={go} />
        <What>
          {doing ? <Truncate text={doing} className="min-w-0 type-meta text-muted-foreground" data-testid="row-step" /> : null}
          {row.agentsOnly ? row.agents.length > 0 ? <span data-testid="row-agents-count" className="shrink-0 type-meta text-muted-foreground">{CHAT_AGENTS.copy.count(row.agents.length)}</span> : null : <HelpersCount sessionId={session.id} />}
        </What>
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="time">
          <Tooltip bare label={row.exact ? '' : 'Since the last activity'}><span data-testid="row-elapsed">{formatElapsed(Math.max(0, now - row.startedAt))}</span></Tooltip>
        </Cell>
        <Actions />
      </Line>
    </li>
  );
});

/* ── Ready for review (work items) ──────────────────────────────────────────────────────────────────────── */

/** A work item whose owner chat finished its turn with nothing pending: it never closes the item. Review opens the chat and its changes where there are any. */
export const ReadyLine = memo(function ReadyLine({ update, now }: { update: WorkUpdate; now: number }) {
  const actions = useActions();
  const project = useIdx((s) => (update.projectId ? s.projects[update.projectId] : undefined));
  const chat = useIdx((s) => (update.sessionId ? s.sessions[update.sessionId] : undefined));
  const go = (): Promise<void> => (update.projectId && update.sessionId ? actions.openChat(update.projectId, update.sessionId) : Promise.resolve());
  return (
    <li data-testid="home-ready-row" data-item={update.itemId} data-session={update.sessionId ?? undefined}>
      <Line testId="home-ready-line" session={update.sessionId ?? update.itemId} onOpen={() => void go()}>
        <StatusGlyph kind="done" label={L.ready} />
        <ChatName name={chat ? sessionLabel(chat) : update.title} onOpen={() => void go()} />
        <What>
          <span data-testid="row-ready-word" className="shrink-0 text-sm font-medium text-foreground">{L.ready}</span>
          {chat ? <Truncate text={update.title} className="min-w-0 text-sm text-foreground" data-testid="row-outcome" /> : null}
        </What>
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="time"><time dateTime={new Date(update.at).toISOString()}>{formatAge(Math.max(0, now - update.at))}</time></Cell>
        <Actions>
          <Button size="sm" variant="secondary" data-testid="row-review" disabled={!update.sessionId} onClick={() => void go()}>{L.review}</Button>
        </Actions>
      </Line>
    </li>
  );
});

/* ── Finished today ──────────────────────────────────────────────────────────────────────────────────────── */

export const FinishedLine = memo(function FinishedLine({ row, now, active }: { row: DoneModel; now: number; active: boolean }) {
  const actions = useActions();
  const { result, session } = row;
  const project = useIdx((s) => s.projects[row.projectId]);
  const failed = result.outcome === 'failed';
  const prState = usePr(session.id, { ask: false });
  const prWord = prState.pr && prState.pr.state === 'OPEN' ? chipWord(prState.pr, prState.checks) : null;
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const open = (): void => void actions.openChat(row.projectId, session.id);
  const canReview = result.files.count > 0 && !!result.summaryId;
  const review = (): void => {
    void actions.openChat(row.projectId, session.id).then(() => { if (result.summaryId) actions.openDiff({ sessionId: session.id, messageId: result.summaryId }); });
  };
  const line = finishedLine(result);
  return (
    <li ref={root} data-testid="inbox-done-row" data-session={session.id} data-outcome={result.outcome} data-unread={row.unread || undefined} data-active={active || undefined} className={cn(active && 'row-current')}>
      <Line testId="home-done-line" session={session.id} onOpen={open}>
        <StatusGlyph kind={failed ? 'error' : 'done'} label={failed ? HOME_PAGE.copy.failed : 'Done'} />
        <ChatName name={sessionLabel(session)} onOpen={open} />
        <What>
          {failed ? <span data-testid="row-failed" className="shrink-0 text-sm font-medium text-danger-text">{HOME_PAGE.copy.failed}</span> : null}
          {!failed && prWord?.glyph === 'fail' ? <span data-testid="row-checks-failing" className="shrink-0 text-sm font-medium text-error-foreground">{prWord.short}</span> : null}
          <Truncate text={line} full={result.spokenSummary ?? undefined} className="min-w-0 text-sm text-foreground" data-testid="row-outcome" />
        </What>
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="time"><Tooltip bare label={plainWhen(result.finishedAt, now)}><time dateTime={new Date(result.finishedAt).toISOString()}>{formatAge(Math.max(0, now - result.finishedAt))}</time></Tooltip></Cell>
        <Actions>
          {canReview ? <Button size="sm" variant="secondary" data-testid="row-review" onClick={review}>{L.review}</Button> : null}
        </Actions>
      </Line>
    </li>
  );
});
