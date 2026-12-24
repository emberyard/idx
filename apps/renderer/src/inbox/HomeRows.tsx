import { HOME_PAGE } from '@idx/protocol/config-home';
import { CLI_MARK } from '#config';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import { memo, type ReactNode, useEffect, useRef } from 'react';
import { useChatRoster } from '../agentruns/useRoster';
import { agentOfSession } from '../ui/CliMark';
import { modelLabel, isUnresolvedModelId } from '../composer/models';
import { cn } from '../lib/cn';
import { formatAge, formatElapsed, plainWhen } from '../lib/format';
import { plainStop } from '../lib/plainError';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import type { NeedsYouEntry } from '../store/attention';
import { Button, StatusGlyph, Tooltip, Truncate } from '../ui';
import { usePr } from '../ship/usePr';
import { chipWord } from '../ship/model';
import { liveStepOf } from './liveStep';
import { StallActions } from '../work/StallActions';
import type { WorkUpdate } from '@idx/protocol/schemas';
import { type DoneRow as DoneModel, finishedLine, needsAsk, type NeedsKind, type WorkingRow as WorkingModel } from './inboxModel';

const L = HOME_PAGE.copy.list;

/**
 * ticket 1602: ONE line per row, the same six places in every group, so the three groups read as one list:
 * mark · what (one line) · project · chat or agent · time · actions. Below the narrow width the project and chat places drop.
 */
export const ROW_GRID = 'grid grid-cols-[1rem_minmax(0,1fr)_minmax(0,12rem)_minmax(0,14rem)_4.5rem_auto] items-center gap-x-4 @max-4xl:grid-cols-[1rem_minmax(0,1fr)_4.5rem_auto] @max-4xl:[&>[data-col=project]]:hidden @max-4xl:[&>[data-col=who]]:hidden';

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

const Cell = ({ col, children, className }: { col: 'project' | 'who' | 'time'; children?: ReactNode; className?: string }) => (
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

/** One row's shell: it is a listitem; the first mark and the last actions are its edges. */
function Line({ testId, session, extra, children, className }: { testId: string; session: string; extra?: Record<string, string | boolean | undefined>; children: ReactNode; className?: string }) {
  return <div data-testid={testId} data-session={session} {...extra} className={cn(ROW_GRID, 'min-h-10 rounded-md px-2 py-1.5 hover:bg-hover', className)}>{children}</div>;
}

/* ── Needs you ───────────────────────────────────────────────────────────────────────────────────────────── */

export const NeedsLine = memo(function NeedsLine({ entry, kind, now, active, open, primary = false, onToggle }: { entry: NeedsYouEntry; kind: NeedsKind; now: number; active: boolean; open: boolean; /** ticket 1938: the page's one filled button (the keyboard row, else the first). */ primary?: boolean; onToggle(): void }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[entry.projectId]);
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const ask = needsAsk(entry.waiting, kind, entry.waiting.attention?.summary ?? plainStop(entry.session.lastError));
  const failed = kind === 'error';
  return (
    <li ref={root} tabIndex={-1} data-testid="home-needs-row" data-session={entry.sessionId} data-kind={kind} data-active={active || undefined} data-open={open || undefined} className={cn('flex flex-col rounded-lg focus-ring', active && 'row-current')}>
      <Line testId="home-needs-line" session={entry.sessionId}>
        <StatusGlyph kind={failed ? 'error' : 'approval'} label={failed ? HOME_PAGE.copy.failedChip : HOME_PAGE.copy.needsChip} mark="dot" />
        <Truncate text={ask} className="min-w-0 text-sm text-foreground" data-testid="home-ask" />
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="who"><Truncate text={sessionLabel(entry.session)} /></Cell>
        <Cell col="time">
          <Tooltip bare label={new Date(entry.since).toLocaleString()}><time data-testid="row-age" dateTime={new Date(entry.since).toISOString()}>{formatAge(Math.max(0, now - entry.since))}</time></Tooltip>
        </Cell>
        <span className="flex items-center justify-end gap-2">
          {kind === 'quiet' || kind === 'unsent' ? <StallActions entry={entry} /> : <Button size="sm" variant={primary && !open ? 'primary' : 'secondary'} data-testid="home-answer" aria-expanded={open} onClick={onToggle}>{open ? L.hideAnswer : L.answer}</Button>}
          <Button size="sm" variant="secondary" data-testid="home-open" onClick={() => void actions.openChat(entry.projectId, entry.sessionId)}>{L.open}</Button>
        </span>
      </Line>
    </li>
  );
});

/** A line that is not a waiting chat: a usage limit or a queued worker (the feed's extras). Open is its one action. */
export function ExtraLine({ kind, sessionId, projectId, title, body, at, now }: { kind: string; sessionId: string; projectId: string; title: string; body: string; at: number; now: number }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[projectId]);
  return (
    <li data-testid="inbox-extra" data-kind={kind} data-session={sessionId} className="flex flex-col">
      <Line testId="home-extra-line" session={sessionId}>
        <StatusGlyph kind={kind === 'limit' ? 'limit' : 'approval'} label={title} mark="dot" />
        <Truncate text={body ? `${title} · ${body}` : title} className="min-w-0 text-sm text-foreground" />
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="who" />
        <Cell col="time"><time dateTime={new Date(at).toISOString()}>{formatAge(Math.max(0, now - at))}</time></Cell>
        <span className="flex items-center justify-end"><Button size="sm" variant="secondary" data-testid="inbox-extra-open" onClick={() => void actions.openChat(projectId, sessionId)}>{L.open}</Button></span>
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
  return (
    <li ref={root} data-testid="inbox-working-row" data-session={session.id} data-active={active || undefined} className={cn(active && 'row-current')}>
      <Line testId="home-working-line" session={session.id}>
        <StatusGlyph kind="running" label={HOME_PAGE.copy.working} />
        <span className="flex min-w-0 items-center gap-2">
          <Truncate text={title} className="min-w-0 text-sm text-foreground" data-testid="row-chat" />
          {doing ? <Truncate text={doing} className="min-w-0 type-meta text-muted-foreground" data-testid="row-step" /> : null}
        </span>
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="who"><Truncate text={agentModel ?? ''} data-testid="row-agent" /></Cell>
        <Cell col="time">
          <Tooltip bare label={row.exact ? '' : 'Since the last activity'}><span data-testid="row-elapsed">{formatElapsed(Math.max(0, now - row.startedAt))}</span></Tooltip>
        </Cell>
        <span className="flex items-center justify-end gap-3">
          {row.agentsOnly ? row.agents.length > 0 ? <span data-testid="row-agents-count" className="shrink-0 type-meta text-muted-foreground">{CHAT_AGENTS.copy.count(row.agents.length)}</span> : null : <HelpersCount sessionId={session.id} />}
          <Button size="sm" variant="secondary" data-testid="home-open" onClick={() => void actions.openChat(row.projectId, session.id)}>{L.open}</Button>
        </span>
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
      <Line testId="home-ready-line" session={update.sessionId ?? update.itemId}>
        <StatusGlyph kind="done" label={L.ready} />
        <span className="flex min-w-0 items-center gap-2">
          <span data-testid="row-ready-word" className="shrink-0 text-sm font-medium text-foreground">{L.ready}</span>
          <Truncate text={update.title} className="min-w-0 text-sm text-foreground" data-testid="row-outcome" />
        </span>
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="who"><Truncate text={chat ? sessionLabel(chat) : ''} /></Cell>
        <Cell col="time"><time dateTime={new Date(update.at).toISOString()}>{formatAge(Math.max(0, now - update.at))}</time></Cell>
        <span className="flex items-center justify-end gap-2">
          <Button size="sm" variant="secondary" data-testid="row-review" disabled={!update.sessionId} onClick={() => void go()}>{L.review}</Button>
        </span>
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
      <Line testId="home-done-line" session={session.id}>
        <StatusGlyph kind={failed ? 'error' : 'done'} label={failed ? HOME_PAGE.copy.failed : 'Done'} />
        <span className="flex min-w-0 items-center gap-2">
          {failed ? <span data-testid="row-failed" className="shrink-0 text-sm font-medium text-danger-text">{HOME_PAGE.copy.failed}</span> : null}
          {!failed && prWord?.glyph === 'fail' ? <span data-testid="row-checks-failing" className="shrink-0 text-sm font-medium text-error-foreground">{prWord.short}</span> : null}
          <Truncate text={line} full={result.spokenSummary ?? undefined} className="min-w-0 text-sm text-foreground" data-testid="row-outcome" />
        </span>
        <Cell col="project"><Truncate text={placeOf(project) || HOME_PAGE.copy.noProject} /></Cell>
        <Cell col="who"><Truncate text={sessionLabel(session)} /></Cell>
        <Cell col="time"><Tooltip bare label={plainWhen(result.finishedAt, now)}><time dateTime={new Date(result.finishedAt).toISOString()}>{formatAge(Math.max(0, now - result.finishedAt))}</time></Tooltip></Cell>
        <span className="flex items-center justify-end gap-2">
          {canReview ? <Button size="sm" variant="secondary" data-testid="row-review" onClick={review}>{L.review}</Button> : null}
          <Button size="sm" variant={canReview ? 'quiet' : 'secondary'} data-testid="home-open" onClick={open}>{L.open}</Button>
        </span>
      </Line>
    </li>
  );
});
