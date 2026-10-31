import { DETAILS, HOOK_BLOCK, LIMIT_REACHED, STOP_CONFIRM, shortcutInfo } from '#config';
import { LimitResume } from '../accounts/LimitStopped';
import { Bot, ChevronRight, Square } from 'lucide-react';
import { memo } from 'react';
import { type KeyboardEvent, type MouseEvent } from 'react';
import { useDetailLevelInForce } from '../chat/detailLevel';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { matchShortcut } from '../keys/shortcuts';
import { useActions, useIdx } from '../store/context';
import { Button, StatusGlyph, StopConfirm, useStopConfirm } from '../ui';
import { type AgentItem, agentDurationMs, agentFailedCount, agentIdentity, agentResultLine, agentState, agentStepCount, agentStepsLabel, agentTickMs, agentTokens } from './agentFacts';
import { agentRef } from './useChatItems';
import { InlineMarkdown, stripInlineMarkdown } from '../chat/inlineMarkdown';
import { useFocusComposer, useDetails } from './useDetails';

const openKeys = shortcutInfo('details.open').keys;
const dismissKeys = shortcutInfo('details.dismiss').keys;

/**
 * ticket 258: a sub-agent in the thread is ONE calm chip: its name, status, steps, time, tokens and a one-line result, and Open. The
 * whole row opens it in Details (↵, Space or O on the keyboard; a second click closes it again). Stop sits outside the row with
 * 8 px between, so a click never stops a run by mistake. The steps live in the panel, not in the scroll; a failure always shows
 * here (the result line is the error), at every Detail level.
 */
function SubagentCardImpl({ item, sessionId }: { item: AgentItem; sessionId: string }) {
  const ref = agentRef(item);
  const { toggle, open, isActive } = useDetails(sessionId);
  const focusComposer = useFocusComposer();
  const actions = useActions();
  const level = useDetailLevelInForce();
  const stop = useStopConfirm();
  const canStop = useIdx((s) => s.sessions[sessionId]?.status === 'working') || item.task?.background === true;
  const { task, call } = item;
  const { type, description } = agentIdentity(item);
  const { state, denial, limitStop } = agentState(item);
  const running = state.glyph === 'working';
  const failed = state.glyph === 'error' && !limitStop;
  const now = useNow(agentTickMs(running));
  const active = isActive(ref);
  const steps = agentStepCount(item);
  const ms = agentDurationMs(item, now);
  const tokens = agentTokens(item);
  // ticket 313: a hook of the user's refused the call: Blocked, with the hook named in plain words (never a failure).
  const result = denial ? HOOK_BLOCK.copy.source(denial.event, denial.tool ?? 'Agent', denial.file) : limitStop ? null : agentResultLine(item);
  // ticket 518: a running worker's line (what it is doing now) shows at every Detail level; progress is never hidden behind the chip.
  const showResult = result !== null && (level !== 'summary' || failed || denial !== null || running);
  const failedSteps = agentFailedCount(item);
  const stats = [task?.background === true && running ? DETAILS.copy.workerBackground : null, steps > 0 ? agentStepsLabel(steps) : null, ms !== null ? formatDuration(ms) : null, failedSteps > 0 && !failed ? DETAILS.copy.workerFailed(failedSteps) : null].filter((x): x is string => x !== null);
  const onClick = (e: MouseEvent) => toggle(ref, e.detail === 0 ? 'keyboard' : 'mouse');
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // O opens (Enter and Space are the button's own click). Esc, once focus is back here from the panel, goes on to the message box.
    if (e.key !== 'Enter' && openKeys.some((k) => matchShortcut(e, k))) { e.preventDefault(); open(ref, 'keyboard'); return; }
    if (dismissKeys.some((k) => matchShortcut(e, k)) && !isActive(ref)) { e.preventDefault(); e.stopPropagation(); focusComposer(); }
  };
  return (
    <div data-subagent data-status={task?.status ?? (item.live ? 'running' : 'completed')} className={cn('min-w-0 rounded-lg border border-border/80', active && 'border-ring/60 bg-hover')}>
      <div className="flex min-w-0 items-start gap-2">
      <button type="button" data-detail-chip={`${ref.kind}:${ref.id}`} data-chat={sessionId} data-active={active || undefined} aria-pressed={active} onClick={onClick} onKeyDown={onKeyDown}
        title={`${active ? 'Close' : DETAILS.copy.open} ${type} in Details${tokens ? `\n${tokens}` : ''}`}
        className="group/chip flex min-h-control-sm min-w-0 flex-1 flex-col justify-center rounded-lg px-2 py-1 text-left text-foreground/85 transition-quick hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex min-w-0 items-center gap-2">
          <Bot aria-hidden className="size-icon shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">{type}</span>
          {description ? <span className="min-w-0 truncate text-muted-foreground">{description}</span> : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            <StatusGlyph kind={state.glyph} label={state.label} />
            <span>{state.label}</span>
            {stats.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span aria-hidden>·</span>{s}</span>)}
            <span aria-hidden className="flex items-center gap-0.5 pl-1 text-foreground/70">{DETAILS.copy.open}<ChevronRight className="size-icon-sm" /></span>
          </span>
        </span>
        {showResult ? <span data-testid={denial ? 'subagent-blocked' : failed ? 'subagent-error' : running ? 'subagent-live' : 'subagent-result'} title={stripInlineMarkdown(result)} className={cn('truncate pl-7 text-xs', failed ? 'text-error-foreground' : 'text-muted-foreground')}><InlineMarkdown text={result} /></span> : null}
      </button>
      {running && task && canStop ? (
        <div className="ml-2 shrink-0 self-center pr-1">
          <Button ref={stop.trigger} size="xs" variant="ghost-muted" aria-label={`Stop ${type}`} aria-expanded={stop.asking} onClick={stop.ask}><Square />Stop</Button>
        </div>
      ) : null}
      </div>
      {stop.asking && running && task ? <StopConfirm className="px-2 pb-1.5 pl-9" question={STOP_CONFIRM.agent} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
      {/* ticket 314: work that died on a plan limit is Stopped with a manual Resume (a button, so it sits outside the chip's own button). */}
      {limitStop ? <p data-testid="subagent-limit" className="flex flex-wrap items-center gap-2 px-2 pb-1.5 pl-9 text-xs text-muted-foreground">{LIMIT_REACHED.copy.stopped(limitStop)} <LimitResume sessionId={sessionId} /></p> : null}
    </div>
  );
}
export const SubagentCard = memo(SubagentCardImpl);
