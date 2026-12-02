import { AGENT_RUNS, DETAILS, LIMIT_REACHED, STOP_CONFIRM } from '#config';
import { Copy, Square } from 'lucide-react';
import { useState } from 'react';
import { LimitResume } from '../accounts/LimitStopped';
import { Entry } from '../chat/WorkRow';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { formatDuration, formatTokens } from '../lib/format';
import { agentIdentity } from '../details/agentFacts';
import { useActions, useIdx } from '../store/context';
import { Button, StopConfirm, useStopConfirm } from '../ui';
import { useIdentity } from './AgentsRoster';
import { entryOfRun } from './roster';
import { lineTone, RunDot } from './RunDot';
import { type AgentRun, runResult } from './runs';

function Label({ children, action }: { children: string; action?: React.ReactNode }) {
  return <div className="mb-1.5 flex items-center justify-between gap-2 type-caption text-muted-foreground"><span>{children}</span>{action}</div>;
}

/** The plain reason a run did not finish, from what the chat holds: the rule's name and its own message, the error, the limit, or the request it waits on. */
function ReasonBox({ run, sessionId }: { run: AgentRun; sessionId: string }) {
  const r = run.reason;
  if (!r) return null;
  const tone = r.kind === 'asks' ? 'bg-attn-surface' : 'bg-danger-surface';
  return (
    <div data-run-reason={r.kind} className={cn('flex flex-col gap-2 rounded-xl px-3.5 py-3 type-ui text-foreground', tone)}>
      {r.kind === 'rule' ? (
        <>
          <p>{AGENT_RUNS.run.neverStarted(r.block.file)}</p>
          {r.block.message ? <div><p className="type-caption text-muted-foreground">{AGENT_RUNS.run.ruleSays}</p><p className="wrap-anywhere text-muted-foreground">{r.block.message}</p></div> : null}
          {r.block.message ? <div className="flex gap-2"><Button size="sm" variant="secondary" data-action="copy-rule" onClick={() => void copyText(r.block.message, 'the rule’s message')}><Copy />{AGENT_RUNS.run.copyRule}</Button></div> : null}
        </>
      ) : r.kind === 'limit' ? (
        <p className="flex flex-wrap items-center gap-2">{LIMIT_REACHED.copy.stopped(r.name)} <LimitResume sessionId={sessionId} /></p>
      ) : r.kind === 'failed' ? (
        <><p>{AGENT_RUNS.run.failed}</p>{r.text ? <p className="wrap-anywhere text-muted-foreground">{r.text}</p> : null}</>
      ) : r.kind === 'asks' ? (
        <><p>{AGENT_RUNS.run.asking}</p><p className="wrap-anywhere text-muted-foreground">{r.what}</p></>
      ) : <p>{AGENT_RUNS.run.stopped}</p>}
    </div>
  );
}

/** One opened run: its title and one meta line, why it stopped, what it was asked, what it did and what it came back with. */
export function RunView({ run, index, total, sessionId }: { run: AgentRun; index: number; total: number; sessionId: string }) {
  const actions = useActions();
  // ticket 1605: the helper's OWN agent and model, as its row says them (never the lead chat's model); unknown reads "Model not reported" in both places.
  const session = useIdx((s) => s.sessions[sessionId]);
  const profiles = useIdx((s) => s.profiles);
  const identity = useIdentity();
  const agent = identity(entryOfRun(run, { session, profiles, now: 0 })).text;
  const canStop = useIdx((s) => s.sessions[sessionId]?.status === 'working') || run.item.task?.background === true;
  const stop = useStopConfirm();
  const [all, setAll] = useState(false);
  const { prompt } = agentIdentity(run.item);
  const result = runResult(run);
  const working = run.state === 'working' || run.state === 'needs';
  const task = run.item.task;
  const meta = [agent, run.ms !== null ? formatDuration(run.ms) : null, run.tokens !== null ? AGENT_RUNS.run.tokensRead(formatTokens(run.tokens)) : null, AGENT_RUNS.run.kOf(index + 1, total)].filter((x): x is string => x !== null);
  const ruled = run.reason?.kind === 'rule';
  return (
    <div data-testid="agent-run" data-run-state={run.state} className="flex min-w-0 flex-col gap-4 px-5.5 pb-6 pt-2">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-start gap-2">
          <h2 data-testid="agent-title" className="min-w-0 flex-1 wrap-anywhere card-title">{run.title}</h2>
          {working && task && canStop ? <Button ref={stop.trigger} size="sm" variant="quiet" aria-label={`${AGENT_RUNS.run.stop} ${run.title}`} aria-expanded={stop.asking} onClick={stop.ask}><Square />{AGENT_RUNS.run.stop}</Button> : null}
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 type-meta text-muted-foreground">
          <RunDot state={run.state} label={run.word} />
          <span data-run-word className={cn('font-medium', lineTone(run.state))}>{run.word}</span>
          {meta.map((m, i) => <span key={i} className="flex items-center gap-2"><span aria-hidden>{'·'}</span><span>{m}</span></span>)}
        </p>
        {stop.asking && working && task ? <StopConfirm className="pt-1" question={STOP_CONFIRM.agent} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
      </div>
      <ReasonBox run={run} sessionId={sessionId} />
      {prompt ? (
        <div>
          <Label action={<Button size="sm" variant="quiet" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? AGENT_RUNS.run.showLess : AGENT_RUNS.run.showAll}</Button>}>{AGENT_RUNS.run.askedTo}</Label>
          <p data-testid="agent-prompt" className={cn('whitespace-pre-wrap wrap-anywhere type-ui text-muted-foreground', !all && 'line-clamp-3')}>{prompt}</p>
        </div>
      ) : null}
      <div data-run-did>
        <Label>{AGENT_RUNS.run.didTitle}</Label>
        {ruled ? <div className="flex min-h-7 items-center gap-2.5 type-ui text-muted-foreground"><RunDot state="stopped" label={AGENT_RUNS.stoppedByRule} /><span className="flex-1">{AGENT_RUNS.run.startStopped}</span></div> : null}
        {run.item.steps.length > 0
          ? <div data-testid="agent-steps">{run.item.steps.map((e, i) => <Entry key={i} entry={e} live={run.item.live} now={0} foldId={`${run.item.id}:thinking:${i}`} />)}</div>
          : <div className="flex min-h-7 items-center gap-2.5 type-ui text-subtle-foreground"><RunDot state="done" label="" /><span>{working ? AGENT_RUNS.run.starting : AGENT_RUNS.run.nothingElse}</span></div>}
      </div>
      {result ? (
        <div>
          <Label action={<Button size="sm" variant="quiet" onClick={() => void copyText(result, 'the result')}><Copy />{DETAILS.copy.copyResult}</Button>}>{AGENT_RUNS.run.resultTitle}</Label>
          <div data-testid="agent-result" className="type-ui text-foreground"><Markdown text={result} /></div>
        </div>
      ) : working ? <p className="type-meta text-muted-foreground">{AGENT_RUNS.run.noResultYet}</p> : null}
    </div>
  );
}
