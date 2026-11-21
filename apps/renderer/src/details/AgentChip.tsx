import { BACKGROUND_REPLY, DETAILS, HOOK_BLOCK, LIMIT_REACHED, STOP_CONFIRM, shortcutInfo } from '#config';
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
import { Button, Card, FoldChevron, Row, StatusGlyph, StopConfirm, Tooltip, useFold, useStopConfirm } from '../ui';
import { replySummary } from '../chat/replySummary';
import { ReplyBody } from '../chat/LongReplyFoldView';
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
  // A background helper's finished reply lives on this row, folded: its first sentence is the row's line, the rest opens here.
  const reply = !running && item.reply?.detail?.trim() ? item.reply.detail.trim() : null;
  const replyFold = useFold(reply ? `${item.id}:reply` : null, false);
  const result = denial ? HOOK_BLOCK.copy.source(denial.event, denial.tool ?? 'Agent', denial.file) : limitStop ? null : reply && !failed ? replySummary(reply) : agentResultLine(item);
  // ticket 518: a running worker's line (what it is doing now) shows at every Detail level; progress is never hidden behind the chip.
  const showResult = result !== null && (level !== 'summary' || failed || denial !== null || running || reply !== null);
  const failedSteps = agentFailedCount(item);
  const stats = [task?.background === true && running ? DETAILS.copy.workerBackground : null, steps > 0 ? agentStepsLabel(steps) : null, ms !== null ? formatDuration(ms) : null, failedSteps > 0 && !failed ? DETAILS.copy.workerFailed(failedSteps) : null].filter((x): x is string => x !== null);
  // The token count is hover text (it is not repeated on the row). The row's accessible name stays the visible words.
  const hint = `${active ? 'Close' : DETAILS.copy.open} ${type} in Details${tokens ? `\n${tokens}` : ''}`;
  const onClick = (e: MouseEvent) => toggle(ref, e.detail === 0 ? 'keyboard' : 'mouse');
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // O opens (Enter and Space are the button's own click). Esc, once focus is back here from the panel, goes on to the message box.
    if (e.key !== 'Enter' && openKeys.some((k) => matchShortcut(e, k))) { e.preventDefault(); open(ref, 'keyboard'); return; }
    if (dismissKeys.some((k) => matchShortcut(e, k)) && !isActive(ref)) { e.preventDefault(); e.stopPropagation(); focusComposer(); }
  };
  return (
    <Card padded={false} data-subagent data-status={task?.status ?? (item.live ? 'running' : 'completed')} className={cn('min-w-0 border-transparent', active && 'border-ring')}>
      <div className="flex min-w-0 items-start gap-2">
      <Tooltip label={hint} className="min-w-0 flex-1">
      <Row variant="selectable" size="lg" title={type} {...(description ? { description } : {})} leading={<Bot aria-hidden />} selected={active} onClick={onClick}
        className="min-w-0 w-full"
        controlProps={{ 'data-detail-chip': `${ref.kind}:${ref.id}`, 'data-chat': sessionId, ...(active ? { 'data-active': 'true' } : {}), 'aria-pressed': active, onKeyDown }}
        meta={<span className="flex items-center gap-1.5"><StatusGlyph kind={state.glyph} label={state.label} /><span>{state.label}</span>{stats.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span aria-hidden>·</span>{s}</span>)}<span aria-hidden className="flex items-center gap-0.5 pl-1">{DETAILS.copy.open}<ChevronRight className="size-icon-sm" /></span></span>}
        note={showResult ? <span data-testid={denial ? 'subagent-blocked' : failed ? 'subagent-error' : running ? 'subagent-live' : 'subagent-result'} title={stripInlineMarkdown(result)} className={cn('truncate text-xs', failed ? 'text-error-foreground' : 'text-muted-foreground')}><InlineMarkdown text={result} /></span> : null} />
      </Tooltip>
      {running && task && canStop ? (
        <div className="ml-2 shrink-0 self-center pr-1">
          <Button ref={stop.trigger} size="sm" variant="quiet" aria-label={`Stop ${type}`} aria-expanded={stop.asking} onClick={stop.ask}><Square />Stop</Button>
        </div>
      ) : null}
      </div>
      {reply ? (
        <div data-agent-reply className="border-t border-border px-2 py-1">
          <Button variant="quiet" size="sm" {...replyFold.buttonProps} className="justify-start gap-1.5 font-normal text-muted-foreground">
            <FoldChevron open={replyFold.open} />{replyFold.open ? BACKGROUND_REPLY.hideReply : BACKGROUND_REPLY.showReply}
          </Button>
          {replyFold.open ? <div {...replyFold.panelProps} data-background-reply className="px-2 pb-2 pt-1 text-foreground"><ReplyBody id={`${item.id}:reply:rest`} text={reply} /></div> : null}
        </div>
      ) : null}
      {stop.asking && running && task ? <StopConfirm className="px-2 pb-1.5 pl-8" question={STOP_CONFIRM.agent} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
      {/* ticket 314: work that died on a plan limit is Stopped with a manual Resume (a button, so it sits outside the chip's own button). */}
      {limitStop ? <p data-testid="subagent-limit" className="flex flex-wrap items-center gap-2 px-2 pb-1.5 pl-8 text-xs text-muted-foreground">{LIMIT_REACHED.copy.stopped(limitStop)} <LimitResume sessionId={sessionId} /></p> : null}</Card>
  );
}
export const SubagentCard = memo(SubagentCardImpl);
