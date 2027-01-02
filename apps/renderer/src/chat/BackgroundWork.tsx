import { AGENT_ACTIVITY, ATTENTION_STATE, BACKGROUND_CALM, BACKGROUND_JOBS, BACKGROUND_WORK, JOB_FAILURE, RENDERER, STUCK_JOBS, UNITS, WORDS, resolveStuckMinutes } from '#config';
import { Bot, ChevronRight, Copy, Eye, Layers, SquareTerminal, TriangleAlert, X, XCircle, type LucideIcon } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { formatAge, formatDuration } from '../lib/format';
import { create } from 'zustand';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { ATTENTION_VISUAL } from '../ui/attentionVisual';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { Button, IconButton, Meter, RevealSlot, revealGroup, StopConfirm, Tooltip, Truncate, useStopConfirm, Well } from '../ui';
import { usePrefs } from '../theme/prefs';
import { isLaunchAck } from '../details/agentFacts';
import { useDetails } from '../details/useDetails';
import { formatTokens } from '../lib/format';
import { outputFileOf } from './ChatStatus';
import { failedJobs, jobBarPercent, jobSentence, jobTitle, parseProgress, stuckVerdict } from './jobs';
import { setFootInView } from './footInView';
import type { TaskPart } from './timeline';
import { useChatAgents } from './chatAgents';
import { type NoteItem, plainJobName, useBackgroundCount } from './backgroundCount';
import { useMessageFacts } from './useMessageFacts';

const NO_NOTES: readonly NoteItem[] = [];

const jobIcon = (t: TaskPart): LucideIcon => (t.taskType === 'local_agent' ? Bot : t.taskType === 'local_bash' || t.detached ? SquareTerminal : t.taskType.includes('monitor') ? Eye : Layers);

/** The exact command, whole, with its Copy. */
function CommandWell({ command }: { command: string }) {
  return (
    <Well flush className="flex min-w-0 items-start gap-1 rounded-md border-separator p-0.5 text-foreground">
      <code data-bg-command-text className="min-w-0 flex-1 whitespace-pre-wrap break-words py-1 pl-3 type-code">{command}</code>
      <IconButton label={WORDS.request.copy} size="xs" variant="quiet" onClick={() => void copyText(command, WORDS.request.lineWord)}><Copy /></IconButton>
    </Well>
  );
}

/**
 * ticket 399: the last lines of a running shell job's output, asked of the host every `tailPollMs` while its row is on screen (the host finds
 * and reads the file; nothing is read here). Sub-agents have no output file (their Details view is their output). Empty until there is some.
 */
export function useJobTail(sessionId: string, task: TaskPart): { lines: string[]; changedAt: number | undefined; cpu: { pct: number; quietMs: number } | null } {
  const actions = useActions();
  const [lines, setLines] = useState<string[]>([]);
  // ticket 687: when this window last saw the output change (first sight counts), for "Possibly stuck".
  const [changedAt, setChangedAt] = useState<number | undefined>(undefined);
  // ticket 758: the host's sample from the same read (null until the poll has seen this job's pid).
  const [cpu, setCpu] = useState<{ pct: number; quietMs: number } | null>(null);
  const seen = useRef<string[] | null>(null);
  const pullGen = useRef(0);
  const running = task.status === 'running';
  const failed = task.status === 'failed';
  const shell = task.taskType !== 'local_agent';
  useEffect(() => {
    if (!(running || failed) || !shell) return undefined;
    let alive = true;
    const pull = (): void => {
      const mine = ++pullGen.current;
      void actions.jobTail(sessionId, task.taskId).then((r) => {
        if (!alive || mine !== pullGen.current) return;
        const l = r.lines;
        setCpu(r.cpu);
        const same = seen.current !== null && seen.current.length === l.length && seen.current.every((x, i) => x === l[i]);
        if (!same) { seen.current = l; setLines(l); setChangedAt(Date.now()); }
      });
    };
    pull();
    // ticket 644: a failed job's output no longer changes: read it once.
    if (failed) return () => { alive = false; };
    const t = window.setInterval(pull, BACKGROUND_JOBS.tailPollMs);
    return () => { alive = false; window.clearInterval(t); };
  }, [actions, sessionId, task.taskId, running, failed, shell]);
  return { lines, changedAt, cpu };
}

export function Job({ task, sessionId, messages, now, block = false }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number; /** ticket 2034: Overview's Background task block (the exact command, then one line with name, time, View log and Stop). */ block?: boolean }) {
  const actions = useActions();
  const details = useDetails(sessionId);
  const agent = task.taskType === 'local_agent';
  const Icon = jobIcon(task);
  // A raw command line as a name reads as its program; the whole line is in the hover.
  const title = plainJobName(jobTitle(task, messages));
  const file = outputFileOf(task, messages);
  const { lines: tail, changedAt, cpu } = useJobTail(sessionId, task);
  const capPref = usePrefs((p) => p.stuckJobMinutes);
  const stuck = stuckVerdict(task, messages, now, changedAt, resolveStuckMinutes(capPref), cpu);
  // ticket 945: no output change for the same minutes, and no processor sample to call it stuck: say so plainly, with Keep waiting.
  const [keptAt, setKeptAt] = useState<number | undefined>(undefined);
  const silentMs = task.status === 'running' && !agent && changedAt !== undefined ? Math.max(0, now - changedAt) : null;
  const silent = stuck === null && silentMs !== null && silentMs >= resolveStuckMinutes(capPref) * UNITS.minuteMs && keptAt !== changedAt;
  // The job's own output when the host can read it; else the SDK's one reported line.
  // ticket 755: this row is the job's one place. A running sub-agent keeps its progress line here (the model-written line, else the step it is on).
  const agentLine = agent && tail.length === 0
    ? (task.summary && !isLaunchAck(task.summary) ? task.summary : task.lastTool ? `Using ${task.lastTool}` : undefined)
    : undefined;
  const shownLines = tail.length > 0 ? tail : agentLine ? [agentLine] : task.summary ? [task.summary] : [];
  const progress = parseProgress(shownLines);
  const percent = jobBarPercent(task, messages, shownLines);
  const stop = useStopConfirm();
  // A detached job without a pid cannot be stopped from here (there is no process to signal).
  const stoppable = !task.detached || task.pid !== undefined;
  const elapsed = Math.max(0, now - task.startedAt);
  // ticket 756: every Stop asks. Past confirmAfterMin the question is mandatory (there is no other way to stop).
  const longJob = elapsed >= BACKGROUND_WORK.confirmAfterMin * UNITS.minuteMs;
  const stateWord = task.taskType.includes('monitor') ? BACKGROUND_WORK.waiting : BACKGROUND_WORK.running;
  const tokens = agent && task.tokens !== undefined ? `${formatTokens(task.tokens)} tokens` : '';
  const sentence = jobSentence(task, messages);
  const hover = `${sentence ? `${sentence}\n` : ''}${BACKGROUND_WORK.commandHover(task.description)}${task.detached ? `\n${BACKGROUND_WORK.detachedNote}` : ''}${tokens ? `\n${tokens}` : ''}`;
  const lastLine = shownLines.length > 0 ? shownLines[shownLines.length - 1] : undefined;
  const meta = (
    <span data-bg-meta className={cn('shrink-0 tabular-nums', !block && 'text-muted-foreground')}>
      {formatDuration(elapsed)}
      {progress.done !== null && progress.total !== null ? ` · ${BACKGROUND_WORK.counted(progress.done, progress.total)}` : ''}
      {progress.eta ? ` · ${BACKGROUND_WORK.eta(progress.eta)}` : ''}
    </span>
  );
  const command = task.taskType === 'local_bash' || task.detached ? task.description : '';
  const [commandShown, setCommandShown] = useState(false);
  const opens = (agent && task.toolUseId) || file ? (
    <span className="flex items-center gap-1">
      {agent && task.toolUseId ? <Button size="sm" variant="quiet" onClick={() => details.open({ kind: 'agent', id: task.toolUseId! })}>{BACKGROUND_WORK.openAgent}</Button> : null}
      {file ? <Button size="sm" variant="quiet" data-bg-view-log onClick={() => details.open({ kind: 'job', id: task.taskId })}>{BACKGROUND_WORK.viewLog}</Button> : null}
    </span>
  ) : null;
  // What a job says only when something is off or it reports how far it is, and its Stop question: the same in both shapes.
  // ticket 2067: the running row shows its exact command on request (Overview's block always does).
  const showCommand = !block && command ? (
    <Button size="sm" variant="quiet" data-bg-command aria-expanded={commandShown} onClick={() => setCommandShown((v) => !v)}>{commandShown ? WORDS.work.hideCommand : WORDS.work.showCommand}</Button>
  ) : null;
  const notes = (
    <>
      {/* ticket 687: calm amber, one plain reason, never auto-stopped. */}
      {stuck ? <span data-bg-stuck={stuck.kind} className="min-w-0 text-muted-foreground">{stuck.reason}</span> : null}
      {silent && silentMs !== null ? (
        <span data-bg-silent className="flex min-w-0 flex-wrap items-center gap-x-2 text-muted-foreground">
          <span className="tabular-nums">{BACKGROUND_WORK.silent(formatDuration(silentMs))}</span>
          <Button size="sm" variant="quiet" data-bg-keep-waiting onClick={() => setKeptAt(changedAt)}>{BACKGROUND_WORK.keepWaiting}</Button>
        </span>
      ) : null}
      {percent !== null ? (
        <Meter label={title} value={percent} valueText={`${Math.round(percent)}%`} />
      ) : null}
      {stop.asking ? <StopConfirm destructive initialFocus="cancel" question={BACKGROUND_WORK.confirmJob(title, formatDuration(elapsed))} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
    </>
  );
  const stuckLabel = stuck ? <span data-bg-stuck-label className="shrink-0 font-medium tabular-nums text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{STUCK_JOBS.copy.label(formatDuration(elapsed))}</span> : null;
  const last = lastLine ? <Truncate text={lastLine} data-bg-line data-bg-tail={tail.length > 0 ? '' : undefined} className="text-muted-foreground" /> : null;
  if (block) {
    return (
      <li data-overview-task={task.taskId} data-bg-job={task.taskId} data-bg-detached={task.detached ? '' : undefined} data-bg-long={longJob ? '' : undefined} data-bg-cpu={cpu ? String(cpu.pct) : undefined} className="flex min-w-0 flex-col pt-px type-meta">
        {command ? <CommandWell command={command} /> : null}
        <div className="flex min-h-7 min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center text-subtle-foreground">
            <Truncate text={title} full={hover !== title ? hover : undefined} data-bg-name className="min-w-0" />
            <span aria-hidden className="whitespace-pre">{' \u00b7 '}</span>
            {meta}
            {task.taskType.includes('monitor') ? <span data-bg-state className="ml-1 shrink-0">{stateWord}</span> : null}
            {stuckLabel ? <span className="ml-1 shrink-0">{stuckLabel}</span> : null}
          </span>
          {opens}
          {stoppable ? <Tooltip label={WORDS.work.stopTaskHelp}><Button ref={stop.trigger} size="sm" variant="secondary" data-bg-stop data-overview-stop data-bg-stuck-stop={stuck ? '' : undefined} aria-label={`${BACKGROUND_WORK.stop} ${title}`} aria-expanded={stop.asking} onClick={stop.ask}>{BACKGROUND_WORK.stopAsk}</Button></Tooltip> : null}
        </div>
        {/* The job's latest line, only when it reported one; View log has all of it. */}
        {last}
        {notes}
      </li>
    );
  }
  return (
    <li {...revealGroup()} data-bg-job={task.taskId} data-bg-detached={task.detached ? '' : undefined} data-bg-long={longJob ? '' : undefined} data-bg-cpu={cpu ? String(cpu.pct) : undefined} className="flex min-w-0 items-start gap-2 px-2 py-1.5">
      <Icon aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <Truncate text={title} full={hover !== title ? hover : undefined} data-bg-name className="text-foreground" />
          <span data-bg-state className="shrink-0 text-muted-foreground">{stateWord}</span>
          {stuckLabel}
          {stoppable ? <Button ref={stop.trigger} size="sm" variant="quiet" className="ml-auto" data-bg-stop data-bg-stuck-stop={stuck ? '' : undefined} aria-label={`${BACKGROUND_WORK.stop} ${title}`} aria-expanded={stop.asking} onClick={stop.ask}>{BACKGROUND_WORK.stopAsk}</Button> : null}
          {/* Open in Details and View log take the place of the time on hover or keyboard focus (the kit slot): the row never grows under the pointer. */}
          {opens ? <RevealSlot className="shrink-0" rest={meta}>{opens}</RevealSlot> : meta}
        </span>
        {/* ticket 756: one muted line, the latest. The full command stays on the name. */}
        {last}
        {showCommand ? <span className="flex">{showCommand}</span> : null}
        {showCommand && commandShown ? <CommandWell command={command} /> : null}
        {notes}
      </div>
    </li>
  );
}

/** ticket 644: failed jobs the person dismissed (per task id), kept in this browser's storage so a relaunch does not bring them back. */
const readDismissed = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(BACKGROUND_WORK.dismissedKey) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
};
export const useDismissedJobs = create<{ ids: string[]; dismiss(id: string): void }>((set) => ({
  ids: readDismissed(),
  dismiss: (id) => set((s) => {
    const ids = [...s.ids.filter((x) => x !== id), id].slice(-BACKGROUND_WORK.dismissedMax);
    try { localStorage.setItem(BACKGROUND_WORK.dismissedKey, JSON.stringify(ids)); } catch { /* storage off: dismissed for this window only */ }
    return { ids };
  }),
}));

/**
 * the three choices a failed job that needs the person has, the same on Home and in the Work list: Tell the agent (the job's name
 * and its last lines go in the message box, nothing is sent), View log (opens it in Details), Dismiss (this window forgets it and the item
 * that asked for the person ends). Each one opens the chat first, so the box and the panel are that chat's.
 */
export function useJobFailureActions(sessionId: string, taskId: string, name: string) {
  const actions = useActions();
  const details = useDetails(sessionId);
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const dismissLocal = useDismissedJobs((s) => s.dismiss);
  const front = async (): Promise<void> => { if (projectId) await actions.openChat(projectId, sessionId); };
  return {
    tellAgent: async (): Promise<void> => {
      const lines = await actions.jobTail(sessionId, taskId).then((r) => r.lines.slice(-JOB_FAILURE.tellLines), () => [] as string[]);
      await front();
      actions.mentionInComposer(JOB_FAILURE.copy.tell(name, lines));
    },
    viewLog: async (): Promise<void> => { await front(); details.open({ kind: 'job', id: taskId }); },
    dismiss: (): void => { dismissLocal(taskId); void actions.dismissAttention(sessionId); },
  };
}

/**
 * ticket 644 / a job that failed, in the chat that started it. Quiet by default (a muted "Failed" mark, its name, when it ended, its last
 * line, View log and Dismiss): the agent has the result or is still working, nothing needs the person. Only a job the host marked `needsYou`
 * (idle chat, result not taken) is the amber Needs you row, with one calm line and three choices.
 */
export function FailedJob({ task, sessionId, messages, now, below }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number; /** ticket 2067: a failed workflow's figures, under the same row. */ below?: ReactNode }) {
  const details = useDetails(sessionId);
  const dismissLocal = useDismissedJobs((s) => s.dismiss);
  const title = plainJobName(jobTitle(task, messages));
  const nameHover = BACKGROUND_WORK.commandHover(task.description);
  const file = outputFileOf(task, messages);
  const { lines: tail } = useJobTail(sessionId, task);
  const acts = useJobFailureActions(sessionId, task.taskId, title);
  const needs = task.needsYou === true;
  const fallback = [task.error, task.summary].filter((l): l is string => !!l && l.trim() !== '');
  const lastLine = tail.length > 0 ? tail[tail.length - 1] : fallback[0];
  const ago = task.endedAt !== undefined ? <span data-bg-meta className="shrink-0 tabular-nums text-muted-foreground">{BACKGROUND_WORK.failedAgo(formatAge(Math.max(0, now - task.endedAt)))}</span> : null;
  if (!needs) {
    return (
      <li data-bg-job={task.taskId} data-bg-failed="" data-bg-quiet="" className="flex min-w-0 items-start gap-2 px-2 py-1.5">
        <XCircle aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span data-bg-state aria-description={JOB_FAILURE.copy.quietHover} className="shrink-0 text-muted-foreground">{JOB_FAILURE.copy.quiet}</span>
            <Truncate text={title} full={nameHover !== title ? nameHover : undefined} data-bg-name className="text-foreground" />
            {ago}
          </span>
          {lastLine ? <Truncate text={lastLine} data-bg-line data-bg-tail={tail.length > 0 ? '' : undefined} className="font-mono text-muted-foreground" /> : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {file ? <Button size="sm" variant="quiet" data-bg-view-log onClick={() => details.open({ kind: 'job', id: task.taskId })}>{BACKGROUND_WORK.viewLog}</Button> : null}
          <IconButton label={`${JOB_FAILURE.copy.dismiss}: ${title}`} size="xs" variant="quiet" data-bg-dismiss onClick={() => dismissLocal(task.taskId)}><X /></IconButton>
        </div>
      </li>
    );
  }
  return (
    <li data-bg-job={task.taskId} data-bg-failed="" data-attention="needs_you" data-attention-reason="error" className="flex min-w-0 flex-col gap-1 px-2 py-1.5">
      <div className="flex min-w-0 items-start gap-2">
        <XCircle aria-hidden className={cn('mt-0.5 size-icon shrink-0', ATTENTION_VISUAL.reason.error.text)} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span data-bg-state className={cn('shrink-0 font-medium', ATTENTION_VISUAL.reason.error.text)}>{BACKGROUND_WORK.failed}</span>
            <span data-bg-needs-you className="shrink-0 text-muted-foreground">{ATTENTION_STATE.states.needs_you.word}</span>
            <Truncate text={title} full={nameHover !== title ? nameHover : undefined} data-bg-name className="text-foreground" />
            {ago}
          </span>
          <span data-bg-calm className="min-w-0 text-muted-foreground">{JOB_FAILURE.line(title)}</span>
          {lastLine ? <Truncate text={lastLine} data-bg-line data-bg-tail={tail.length > 0 ? '' : undefined} className="font-mono text-muted-foreground" /> : null}
        </div>
      </div>
      {below}
      <div className="flex items-center justify-end gap-1">
        <Button size="sm" variant="secondary" data-bg-tell onClick={() => void acts.tellAgent()}>{JOB_FAILURE.copy.tellAgent}</Button>
        <Button size="sm" variant="quiet" data-bg-view-log onClick={() => void acts.viewLog()}>{JOB_FAILURE.copy.viewLog}</Button>
        <Button size="sm" variant="quiet" data-bg-dismiss onClick={acts.dismiss}>{JOB_FAILURE.copy.dismiss}</Button>
      </div>
    </li>
  );
}

/** the failed jobs of a chat that need the person and were not dismissed. A quiet failed job is counted nowhere. */
export function useBackgroundFailed(sessionId: string): number {
  const messages = useMessageFacts(sessionId);
  const dismissed = useDismissedJobs((s) => s.ids);
  return useMemo(() => { const gone = new Set(dismissed); return failedJobs(messages).filter((t) => t.needsYou === true && !gone.has(t.taskId)).length; }, [messages, dismissed]);
}

/** ticket 1552: the line asked to open Details at the list; the list scrolls to itself and takes focus once per ask, and remembers who opened the panel. */
export const useBackgroundAsk = create<{ nonce: number; openedByLine: boolean; ask(): void; clear(): void }>((set) => ({
  nonce: 0, openedByLine: false,
  ask: () => set((s) => ({ nonce: s.nonce + 1, openedByLine: true })),
  clear: () => set({ openedByLine: false }),
}));

/**
 * ticket 1552: what the agent left running, in the thread, as ONE calm line that never grows: "3 running · 1 finished · oldest 30m", a failed count,
 * the first workers' names. A press opens Details at the list (the list is bounded and scrolls there); nothing expands in the thread, so the
 * conversation is never pushed away or covered, whatever the number of jobs. Its count is `backgroundCount`, the same one Details and the sidebar say.
 */
export function BackgroundWork({ sessionId, notes = NO_NOTES }: { sessionId: string; notes?: readonly NoteItem[] }) {
  const messages = useMessageFacts(sessionId);
  const count = useBackgroundCount(sessionId);
  const actions = useActions();
  const failedN = useBackgroundFailed(sessionId);
  const ownAll = useChatAgents(sessionId);
  const now = useNow(count.running > 0 ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  const ref = useRef<HTMLElement>(null);
  const shownNow = count.running > 0;
  // The header chip shows the count only while this line is scrolled out of view (one place on screen at a time).
  useEffect(() => {
    const el = ref.current;
    if (!shownNow || !el) { setFootInView(sessionId, null); return; }
    if (typeof IntersectionObserver === 'undefined') { setFootInView(sessionId, true); return () => setFootInView(sessionId, null); }
    const io = new IntersectionObserver((entries) => { const e = entries[entries.length - 1]; if (e) setFootInView(sessionId, e.isIntersecting); });
    io.observe(el);
    return () => { io.disconnect(); setFootInView(sessionId, null); };
  }, [sessionId, shownNow]);
  if (count.running + count.finished + failedN + notes.length === 0 && ownAll.length === 0) return null;
  const workers = [
    ...count.jobs.filter((t) => t.taskType === 'local_agent').map((t) => plainJobName(jobTitle(t, messages))),
    ...count.ownRunning.filter((p) => p.kind === 'agent').map((p) => p.name),
  ];
  const named = workers.slice(0, BACKGROUND_CALM.namedWorkers);
  const more = workers.length - named.length;
  const oldest = count.oldestStart !== null ? formatDuration(Math.max(0, now - count.oldestStart)) : null;
  const line = BACKGROUND_CALM.line(count.running, count.finished, oldest);
  return (
    <section ref={ref} data-testid="background-work" aria-label={BACKGROUND_WORK.title} className="transcript-card min-w-0 shrink-0 border-border bg-card text-xs">
      <Button variant="quiet" size="sm" data-bg-header data-bg-open aria-label={BACKGROUND_CALM.lineLabel(line, failedN)}
        onClick={() => { actions.openPanel('info'); useBackgroundAsk.getState().ask(); }} className="w-full min-w-0 justify-start gap-2 font-normal">
        <Layers aria-hidden className="size-icon-sm shrink-0" />
        <span data-bg-summary data-bg-running={count.running} className="shrink-0 font-normal tabular-nums">{line || BACKGROUND_WORK.title}</span>
        {failedN > 0 ? <span data-bg-failed-count className="shrink-0 font-normal tabular-nums text-danger-text">{BACKGROUND_WORK.failedCount(failedN)}</span> : null}
        {named.length > 0 ? <Truncate text={`\u00b7 ${named.join(', ')}${more > 0 ? ` ${BACKGROUND_CALM.more(more)}` : ''}`} data-bg-workers className="min-w-0 flex-1 text-left font-normal text-muted-foreground" /> : <span className="flex-1" />}
        <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
      </Button>
    </section>
  );
}
