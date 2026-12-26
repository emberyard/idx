import { AGENT_CHOICE_LABEL, AGENT_RUNS } from '#config';
import { type ReactNode, useRef, useState } from 'react';
import type { ModelInfo } from '../host/rpc';
import { modelLabel } from '../composer/models';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens, formatUsd } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { WorkerActions, useWorkers } from '../orchestration/LeadStrip';
import { Button, EmptyState, revealGroup, StopConfirm, Tooltip, Truncate, useStopConfirm } from '../ui';
import { StatusGlyph } from '../ui/StatusGlyph';
import { agentOfSession } from '../ui/CliMark';
import { agentLine } from './agentName';
import { isActive, type RosterCounts, type RosterEntry, rosterLine } from './roster';
import { Bot, Check, ChevronRight, GitPullRequest, X } from 'lucide-react';

const P = AGENT_RUNS.panel;

/** "12m", "20s", "1h 5m": an age without the seconds once it is over a minute. */
export const ageOf = (ms: number): string => formatDuration(ms).replace(/^(\d+m) \d+s$/, '$1');


/** The agent and the model it runs on, as the CLI reported: "Claude Opus 4 · High · Main". A model nobody reported is left out (ticket 2023). */
export function useIdentity(): (e: RosterEntry) => { text: string } {
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models) as readonly ModelInfo[];
  return (e) => {
    const key = agentOfSession({ kind: e.cli, profileId: e.profileId }, profiles) ?? e.cli;
    const agent = (AGENT_CHOICE_LABEL as Record<string, string>)[key] ?? key;
    const model = e.model ? modelLabel(e.model, models) : null;
    const text = [model ? agentLine(agent, model) : agent, e.effort, e.account].filter(Boolean).join(' · ');
    return { text };
  };
}

/** The row's facts: steps, tokens in and out, time and last activity. `inline` (a compact row at rest) leaves out the time it already says, and tokens. */
export function Facts({ e, at, inline = false }: { e: RosterEntry; at: number; inline?: boolean }) {
  const active = isActive(e.state);
  const tokens = e.tokensIn !== null || e.tokensOut !== null
    ? P.tokens(e.tokensIn !== null ? formatTokens(e.tokensIn) : null, e.tokensOut !== null ? formatTokens(e.tokensOut) : null)
    : e.tokensTotal !== null ? P.tokensTotal(formatTokens(e.tokensTotal)) : P.tokens(null, null);
  const ran = e.ranMs === null ? P.timeNone : active ? P.running(ageOf(e.ranMs)) : P.ran(ageOf(e.ranMs));
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-1 type-meta text-muted-foreground" data-roster-facts>
      <span data-roster-steps>{e.steps !== null ? P.steps(e.steps) : P.stepsNone}</span>
      {inline ? null : <span data-roster-tokens>{tokens}</span>}
      {e.estUsd !== undefined ? <span data-roster-cost>{P.estimate(formatUsd(e.estUsd))}</span> : null}
      {inline ? null : <span data-roster-ran>{ran}</span>}
      {active ? <span data-roster-last>{e.lastActivityAt !== null ? P.lastActivity(ageOf(Math.max(0, at - e.lastActivityAt))) : P.lastActivityNone}</span> : null}
    </div>
  );
}

export function Keys({ e, projectId, chat }: { e: RosterEntry; projectId: string; chat: string }) {
  const actions = useActions();
  if (!e.ticket && !e.pr) return null;
  return (
    <div className="flex items-center gap-3 type-meta text-muted-foreground" data-roster-keys>
      {e.ticket ? <span data-roster-ticket>{e.ticket}</span> : null}
      {e.pr ? (e.pr.url
        ? <Button look="text" size="sm" variant="quiet" className="gap-1.5" data-roster-pr aria-label={P.prOpen(e.pr.number)} onClick={() => actions.openUrlInPanel(projectId, e.pr!.url!, chat)}><GitPullRequest aria-hidden className="size-icon-sm" />{P.prLabel(e.pr.number)}</Button>
        : <span className="flex items-center gap-1.5" data-roster-pr><GitPullRequest aria-hidden className="size-icon-sm" />{P.prLabel(e.pr.number)}</span>) : null}
    </div>
  );
}

/** A helper's mark, here and in the thread's working block. A stopped one wears the empty ring, never the finished check. */
export function RunMark({ state, label }: { state: RosterEntry['state']; label: string }) {
  if (isActive(state)) return <StatusGlyph kind={state === 'needs' ? 'input' : state === 'queued' ? 'idle' : 'running'} label={label} title={label} />;
  if (state === 'stopped') return <StatusGlyph kind="idle" hollow label={label} title={label} />;
  const Icon = state === 'failed' ? X : Check;
  return <span role="img" aria-label={label} className="inline-flex size-icon-status items-center justify-center"><Icon aria-hidden className={cn('size-icon-status!', state === 'failed' ? 'text-danger' : 'text-muted-foreground')} /></span>;
}

/**
 * ticket 1600, ticket 2034: one row of the Helpers list: the mark, the name over the step it is on, the time and the way in. Who runs it is on hover
 * and in the detail; the state is said in words only where the mark is not enough. `end` (Stop) and `below` (the helper's jobs) are placed by the
 * caller; a Worker row keeps its facts, keys and actions under it.
 */
export function RosterRow({ e, chat, projectId, w, at, onOpen, end, below, expanded, detail }: { e: RosterEntry; chat: string; projectId: string; w: ReturnType<typeof useWorkers>; at: number; onOpen(id: string): void; end?: ReactNode; below?: ReactNode; /** ticket 1600: this row's detail is open in place (one row at a time); `detail` is drawn under the row's lines. */ expanded?: boolean; detail?: ReactNode }) {
  const actions = useActions();
  const identity = useIdentity()(e);
  const titleBtn = useRef<HTMLButtonElement>(null);
  const verb = e.state === 'working' && e.flag === 'stuck' ? AGENT_RUNS.panel.stateWord.working : e.word;
  const bad = e.state === 'needs' ? 'text-attn-text' : e.state === 'failed' || e.state === 'stopped' ? 'text-danger-text' : null;
  const said = (e.state === 'working' || e.state === 'done') && e.line ? '' : verb;
  const sub = [said, e.line].filter(Boolean).join(' · ');
  const two = (
    <span className="flex min-w-0 flex-1 flex-col text-left">
      <span className="min-w-0 whitespace-normal type-ui text-foreground wrap-anywhere">{e.title}</span>
      {sub ? <span data-run-line className={cn('min-w-0 truncate type-caption font-normal', bad ?? 'text-subtle-foreground')}>{sub}</span> : null}
    </span>
  );
  const press = 'h-auto min-h-0 min-w-0 flex-1 shrink items-start justify-start px-0 py-0 text-foreground';
  return (
    <div role="listitem" data-testid={e.kind === 'worker' ? 'worker-row' : undefined} data-roster-row={e.key} data-roster-state={e.state} data-roster-flag={e.flag ?? undefined}
      {...(e.worker ? { 'data-worker-row': e.worker.childId, 'data-worker-state': e.worker.state } : {})}
      // ticket 1600: Esc closes the row's detail in place and puts focus back on the row.
      onKeyDown={(ev) => { if (ev.key === 'Escape' && expanded) { ev.stopPropagation(); onOpen(e.key); titleBtn.current?.focus(); } }}
      {...revealGroup()} className="flex min-w-0 flex-col gap-1.5 py-1">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <span className="mt-0.5 inline-grid size-icon-status shrink-0 place-items-center"><RunMark state={e.state} label={e.word} /></span>
        <Tooltip label={identity.text} describe={false} className="min-w-0 flex-1">
          {e.run
            ? <Button ref={titleBtn} look="text" variant="quiet" size="sm" data-run-row={e.key} data-run-state={e.run.state} data-run-title className={press} aria-label={AGENT_RUNS.openRun(e.title)} aria-description={[sub, identity.text].filter(Boolean).join(' · ')} aria-expanded={expanded ?? false} onClick={() => onOpen(e.key)}>{two}</Button>
            : e.worker?.sessionId
              // ticket 1600: a Worker's row opens its chat (the Worker chat), like the Open button under it.
              ? <Button ref={titleBtn} look="text" variant="quiet" size="sm" data-run-title data-worker-title className={press} aria-label={AGENT_RUNS.openRun(e.title)} onClick={() => { void actions.openChat(projectId, e.worker!.sessionId!); }}>{two}</Button>
              : <span data-run-title className="flex min-w-0 flex-1">{two}</span>}
        </Tooltip>
        {e.flag === 'stuck' ? <span data-roster-mark="stuck" className="shrink-0 rounded-full border border-danger px-2 type-meta text-danger-text">{P.stuck}</span> : null}
        {e.flag === 'failing' ? <span data-roster-mark="failing" className="shrink-0 rounded-full border border-danger px-2 type-meta text-danger-text">{P.failing(e.failedSteps)}</span> : null}
        {end}
        <span data-run-time data-roster-ran className="shrink-0 text-caption/5 tabular-nums text-subtle-foreground" aria-label={e.ranMs === null ? undefined : isActive(e.state) ? P.running(ageOf(e.ranMs)) : P.ran(ageOf(e.ranMs))}>{e.ranMs === null ? P.timeNone : formatDuration(e.ranMs)}</span>
        {e.run || e.worker?.sessionId ? <ChevronRight aria-hidden className="mt-0.5 size-icon-sm shrink-0 text-muted-foreground" /> : null}
      </div>
      {e.worker || below || expanded ? (
        <div className="flex min-w-0 flex-col gap-1.5 pl-5">
          {e.worker ? <><p className="type-meta text-muted-foreground" data-roster-identity>{identity.text}</p><Facts e={e} at={at} inline /><Keys e={e} projectId={projectId} chat={chat} /><WorkerActions row={e.worker} w={w} /></> : null}
          {below}
          {expanded ? <>{e.worker ? null : <p className="type-meta text-muted-foreground" data-roster-identity>{identity.text}</p>}{detail}</> : null}
        </div>
      ) : null}
    </div>
  );
}

/** The footer and the line under the chat say the same thing: this one string. Only the "needs you" part is amber. */
export function RosterLine({ counts, className }: { counts: RosterCounts; className?: string }) {
  const text = rosterLine(counts);
  const needs = counts.needs > 0 ? P.needsPart(counts.needs) : null;
  const at = needs ? text.indexOf(needs) : -1;
  return (
    <span data-roster-line className={className}>
      {needs && at >= 0 ? <>{text.slice(0, at)}<span className="text-attn-text">{needs}</span>{text.slice(at + needs.length)}</> : text}
    </span>
  );
}

/**
 * The Agents list: running ones first (needs you at the top), then ONE fold with the finished. No fold sits inside the fold. Stop all stops
 * the running sub-agents and workers together.
 */
export function AgentsRoster({ chat, projectId, entries, counts, now: at, onOpen }: { chat: string; projectId: string; entries: readonly RosterEntry[]; counts: RosterCounts; now: number; onOpen(id: string): void }) {
  const actions = useActions();
  const w = useWorkers(chat);
  const stop = useStopConfirm();
  const [open, setOpen] = useState<boolean | null>(null);
  const running = entries.filter((e) => isActive(e.state));
  const finished = entries.filter((e) => !isActive(e.state));
  const showFinished = open ?? counts.running === 0;
  const stoppable = running.filter((e) => (e.run ? e.run.item.task?.status === 'running' : !!e.worker));
  if (entries.length === 0) return <EmptyState variant="page" icon={Bot} title={AGENT_RUNS.pane.emptyTitle} description={AGENT_RUNS.pane.emptyBody} />;
  const stopAll = () => {
    stop.close();
    for (const e of stoppable) if (e.run?.item.task) void actions.stopTask(chat, e.run.item.task.taskId);
    if (stoppable.some((e) => e.worker)) w.stopAll();
  };
  return (
    <div data-agents-all className="flex flex-col">
      {w.error ? <p className="px-3 py-1 type-meta text-danger-text">{w.error}</p> : null}
      {stoppable.length > 0 ? (
        <div className="flex justify-end px-3 pt-1">
          <Button ref={stop.trigger} size="sm" variant="quiet" data-agents-stop-all aria-expanded={stop.asking} onClick={stop.ask}>{AGENT_RUNS.pane.stopAll}</Button>
        </div>
      ) : null}
      {stop.asking ? <StopConfirm className="px-3 pb-1.5" question={P.stopAllAsk(stoppable.length)} onConfirm={stopAll} onCancel={stop.close} /> : null}
      <div role="list" aria-label={AGENT_RUNS.pane.listLabel} className="flex flex-col">
        {running.map((e) => <RosterRow key={e.key} e={e} chat={chat} projectId={projectId} w={w} at={at} onOpen={onOpen} />)}
        {finished.length > 0 ? (
          <div className="px-3 py-2">
            <Button look="text" size="sm" variant="quiet" data-roster-fold aria-expanded={showFinished} onClick={() => setOpen(!showFinished)}>{P.finishedFold(finished.length, showFinished)}</Button>
          </div>
        ) : null}
        {showFinished ? finished.map((e) => <RosterRow key={e.key} e={e} chat={chat} projectId={projectId} w={w} at={at} onOpen={onOpen} />) : null}
      </div>
    </div>
  );
}
