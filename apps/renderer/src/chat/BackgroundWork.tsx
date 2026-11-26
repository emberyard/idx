import { AGENT_ACTIVITY, BACKGROUND_JOBS, BACKGROUND_WORK, LONG_CHAT, RENDERER, STUCK_JOBS, UNITS, resolveStuckMinutes } from '#config';
import { Bot, Eye, Layers, SquareTerminal, TriangleAlert, X, XCircle, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { formatAge, formatDuration } from '../lib/format';
import { create } from 'zustand';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, IconButton, Meter, StopConfirm, Truncate, useStopConfirm } from '../ui';
import { usePrefs } from '../theme/prefs';
import { isLaunchAck } from '../details/agentFacts';
import { useDetails } from '../details/useDetails';
import { formatTokens } from '../lib/format';
import { outputFileOf } from './ChatStatus';
import { failedJobs, jobBarPercent, jobSentence, jobTitle, parseProgress, runningWork, stuckVerdict } from './jobs';
import { chatTasks } from './timeline';
import { setFootInView } from './footInView';
import type { TaskPart } from './timeline';
import { ChatAgentRows } from './ChatAgentRows';
import { runningChatAgents, useChatAgents } from './chatAgents';

const jobIcon = (t: TaskPart): LucideIcon => (t.taskType === 'local_agent' ? Bot : t.taskType === 'local_bash' || t.detached ? SquareTerminal : t.taskType.includes('monitor') ? Eye : Layers);

/**
 * ticket 399: the last lines of a running shell job's output, asked of the host every `tailPollMs` while its row is on screen (the host finds
 * and reads the file; nothing is read here). Sub-agents have no output file (their Details view is their output). Empty until there is some.
 */
function useJobTail(sessionId: string, task: TaskPart): { lines: string[]; changedAt: number | undefined; cpu: { pct: number; quietMs: number } | null } {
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

function Job({ task, sessionId, messages, now }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number }) {
  const actions = useActions();
  const details = useDetails(sessionId);
  const agent = task.taskType === 'local_agent';
  const Icon = jobIcon(task);
  const title = jobTitle(task, messages);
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
  return (
    <li data-reveal-group="" data-bg-job={task.taskId} data-bg-detached={task.detached ? '' : undefined} data-bg-long={longJob ? '' : undefined} data-bg-cpu={cpu ? String(cpu.pct) : undefined} className="group/bg flex min-w-0 items-start gap-2 px-2 py-1.5">
      <Icon aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <Truncate text={title} full={hover !== title ? hover : undefined} data-bg-name className="text-foreground" />
          <span data-bg-state className="shrink-0 text-muted-foreground">{stateWord}</span>
          {stuck ? <span data-bg-stuck-label className="shrink-0 font-medium tabular-nums text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{STUCK_JOBS.copy.label(formatDuration(elapsed))}</span> : null}
          {stoppable ? <Button ref={stop.trigger} size="sm" variant="quiet" className="ml-auto" data-bg-stop data-bg-stuck-stop={stuck ? '' : undefined} aria-label={`${BACKGROUND_WORK.stop} ${title}`} aria-expanded={stop.asking} onClick={stop.ask}>{BACKGROUND_WORK.stopAsk}</Button> : null}
          <span data-bg-meta className="shrink-0 tabular-nums text-muted-foreground">
            {formatDuration(elapsed)}
            {progress.done !== null && progress.total !== null ? ` · ${BACKGROUND_WORK.counted(progress.done, progress.total)}` : ''}
            {progress.eta ? ` · ${BACKGROUND_WORK.eta(progress.eta)}` : ''}
          </span>
        </span>
        {/* ticket 756: one muted line, the latest. The full command stays on the name. */}
        {lastLine ? <Truncate text={lastLine} data-bg-line data-bg-tail={tail.length > 0 ? '' : undefined} className="text-muted-foreground" /> : null}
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
        {(agent && task.toolUseId) || file ? (
          <div data-reveal="" className="flex min-w-0 items-center gap-1 pt-0.5 transition-quick">
            {agent && task.toolUseId ? <Button size="sm" variant="quiet" onClick={() => details.open({ kind: 'agent', id: task.toolUseId! })}>{BACKGROUND_WORK.openAgent}</Button> : null}
            {file ? <Button size="sm" variant="quiet" data-bg-view-log onClick={() => details.open({ kind: 'job', id: task.taskId })}>{BACKGROUND_WORK.viewLog}</Button> : null}
          </div>
        ) : null}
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

/** ticket 644: a job that failed, in the chat that started it: the failed mark, its name, when it ended, its last line (or its error), output and Dismiss. */
function FailedJob({ task, sessionId, messages, now }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number }) {
  // ticket 1410: View log opens the log in Details (a `.output` file has no app on macOS; it is never handed to one).
  const details = useDetails(sessionId);
  const dismiss = useDismissedJobs((s) => s.dismiss);
  const title = jobTitle(task, messages);
  const nameHover = BACKGROUND_WORK.commandHover(task.description);
  const file = outputFileOf(task, messages);
  const { lines: tail } = useJobTail(sessionId, task);
  const fallback = [task.error, task.summary].filter((l): l is string => !!l && l.trim() !== '');
  const lastLine = tail.length > 0 ? tail[tail.length - 1] : fallback[0];
  return (
    <li data-bg-job={task.taskId} data-bg-failed="" className="flex min-w-0 items-start gap-2 px-2 py-1.5">
      <XCircle aria-hidden className="mt-0.5 size-icon shrink-0 text-danger" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span data-bg-state className="shrink-0 font-medium text-danger-text">{BACKGROUND_WORK.failed}</span>
          <Truncate text={title} full={nameHover !== title ? nameHover : undefined} data-bg-name className="text-foreground" />
          {task.endedAt !== undefined ? <span data-bg-meta className="shrink-0 tabular-nums text-muted-foreground">{BACKGROUND_WORK.failedAgo(formatAge(Math.max(0, now - task.endedAt)))}</span> : null}
        </span>
        {lastLine ? <Truncate text={lastLine} data-bg-line data-bg-tail={tail.length > 0 ? '' : undefined} className="font-mono text-muted-foreground" /> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {file ? <Button size="sm" variant="quiet" data-bg-view-log onClick={() => details.open({ kind: 'job', id: task.taskId })}>{BACKGROUND_WORK.viewLog}</Button> : null}
        <IconButton label={`${BACKGROUND_WORK.dismiss}: ${title}`} size="xs" variant="quiet" data-bg-dismiss onClick={() => dismiss(task.taskId)}><X /></IconButton>
      </div>
    </li>
  );
}

/** ticket 802: finished sub-agents in this list, one row. Running jobs above are untouched. */
function FinishedAgentJobs({ tasks }: { tasks: readonly TaskPart[] }) {
  const [open, setOpen] = useState(false);
  return (
    <li data-bg-finished-agents={tasks.length} className="px-2 py-1.5">
      <Button variant="quiet" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {LONG_CHAT.finishedAgents(tasks.length)}
      </Button>
      {open ? (
        <ul className="mt-1 flex flex-col gap-0.5 pl-4 motion-safe:transition-opacity motion-safe:duration-(--idx-motion-quick) motion-reduce:transition-none">
          {tasks.map((t) => <li key={t.taskId} data-bg-job={t.taskId} className="truncate text-muted-foreground">{t.description || t.subagentType || BACKGROUND_WORK.untitled}</li>)}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * ticket 393: what the agent left running, in plain sight at the foot of the chat: each job's name, how long, its last reported line (and a
 * bar when that line carries a percentage), Stop and its output. Present exactly while a job runs (SDK task events), gone when it ends.
 */
export function BackgroundWork({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  // ticket 632 (H2): the same list the header chip counts (runningWork), sub-agents included, so both say the same number.
  const jobs = useMemo(() => runningWork(messages, working), [messages, working]);
  // ticket 644: failed jobs stay here (with their last lines) until dismissed, so the chat that started one keeps its trace.
  const dismissed = useDismissedJobs((s) => s.ids);
  const failed = useMemo(() => { const gone = new Set(dismissed); return failedJobs(messages).filter((t) => !gone.has(t.taskId)); }, [messages, dismissed]);
  // ticket 802: finished sub-agents share one row. Running rows above stay as they are. The list still hides when nothing is running or failed.
  const finishedAgents = useMemo(() => {
    const seen = new Set<string>();
    const out: TaskPart[] = [];
    for (const t of chatTasks(messages)) {
      if (seen.has(t.taskId) || t.taskType !== 'local_agent' || t.status === 'running' || t.status === 'failed') continue;
      seen.add(t.taskId);
      out.push(t);
    }
    return out;
  }, [messages]);
  // ticket 1399: agents and jobs this chat started on its own (detached, found by the chat id they carry) count here too.
  const ownAll = useChatAgents(sessionId);
  const own = useMemo(() => runningChatAgents(ownAll), [ownAll]);
  const now = useNow(jobs.length + own.length > 0 ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  const ref = useRef<HTMLElement>(null);
  const shownNow = jobs.length + own.length > 0;
  // The header chip shows the count only while this list is scrolled out of view (one place on screen at a time).
  useEffect(() => {
    const el = ref.current;
    if (!shownNow || !el) { setFootInView(sessionId, null); return; }
    if (typeof IntersectionObserver === 'undefined') { setFootInView(sessionId, true); return () => setFootInView(sessionId, null); }
    const io = new IntersectionObserver((entries) => { const e = entries[entries.length - 1]; if (e) setFootInView(sessionId, e.isIntersecting); });
    io.observe(el);
    return () => { io.disconnect(); setFootInView(sessionId, null); };
  }, [sessionId, shownNow]);
  const [open, setOpen] = useState(false);
  if (jobs.length === 0 && failed.length === 0 && own.length === 0) return null;
  // Only sub-agents are running: the reply's agents block says so (count, state, time), so this strip would say it twice.
  if (failed.length === 0 && own.length === 0 && jobs.every((t) => t.taskType === 'local_agent')) return null;
  const shown = jobs.slice(0, BACKGROUND_WORK.maxRows);
  const oldest = Math.max(jobs.reduce((m, t) => Math.max(m, now - t.startedAt), 0), own.reduce((m, p) => Math.max(m, now - p.startedAt), 0));
  const count = jobs.length + own.length;
  const summary = BACKGROUND_WORK.summary(count, count > 0 ? formatDuration(oldest) : null, failed.length);
  return (
    <section ref={ref} data-testid="background-work" aria-label={BACKGROUND_WORK.title} className="transcript-card min-w-0 shrink-0 border-border bg-card text-xs">
      <Button variant="quiet" size="sm" data-bg-header data-bg-toggle aria-expanded={open} onClick={() => setOpen((v) => !v)} className="w-full min-w-0 justify-start gap-2 font-normal">
        {/* ticket 630: one slow spinner per chat, in its header; lists are static. */}
        <Layers aria-hidden className="size-icon-sm shrink-0" />
        <span data-bg-summary className="min-w-0 truncate font-normal">{summary}</span>
        {failed.length > 0 ? <span data-bg-failed-count className="shrink-0 font-normal tabular-nums text-danger-text">{BACKGROUND_WORK.failedCount(failed.length)}</span> : null}
      </Button>
      {open ? (
        <ul>
          {failed.map((t) => <FailedJob key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}
          {shown.map((t) => <Job key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}
          {/* Every program this chat started: the running ones, and the ones that ended (they read Finished or Ended). */}
          {own.length > 0 ? <li data-bg-own className="px-2 py-0.5"><ChatAgentRows list={ownAll} now={now} /></li> : null}
          {finishedAgents.length >= LONG_CHAT.foldAt ? <FinishedAgentJobs tasks={finishedAgents} /> : null}
        </ul>
      ) : null}
      {open && jobs.length > shown.length ? <p className="px-2 pb-1.5 text-muted-foreground">{BACKGROUND_WORK.more(jobs.length - shown.length)}</p> : null}
    </section>
  );
}
