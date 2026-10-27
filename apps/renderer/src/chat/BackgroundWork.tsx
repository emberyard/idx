import { AGENT_ACTIVITY, BACKGROUND_JOBS, BACKGROUND_WORK, RENDERER, STOP_CONFIRM, STUCK_JOBS, resolveStuckMinutes } from '#config';
import { Bot, FileText, PanelRight, Square, SquareTerminal, Eye, Layers, X, XCircle, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { formatAge, formatDuration } from '../lib/format';
import { create } from 'zustand';
import { useEditor } from '../lib/editor';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, IconButton, StopConfirm, useStopConfirm } from '../ui';
import { usePrefs } from '../theme/prefs';
import { useDetails } from '../details/useDetails';
import { outputFileOf } from './ChatStatus';
import { failedJobs, jobTitle, parseProgress, runningWork, stuckVerdict } from './jobs';
import { setFootInView } from './footInView';
import type { TaskPart } from './timeline';

const jobIcon = (t: TaskPart): LucideIcon => (t.taskType === 'local_agent' ? Bot : t.taskType === 'local_bash' || t.detached ? SquareTerminal : t.taskType.includes('monitor') ? Eye : Layers);

/**
 * ticket 399: the last lines of a running shell job's output, asked of the host every `tailPollMs` while its row is on screen (the host finds
 * and reads the file; nothing is read here). Sub-agents have no output file (their Details view is their output). Empty until there is some.
 */
function useJobTail(sessionId: string, task: TaskPart): { lines: string[]; changedAt: number | undefined } {
  const actions = useActions();
  const [lines, setLines] = useState<string[]>([]);
  // ticket 687: when this window last saw the output change (first sight counts), for "Possibly stuck".
  const [changedAt, setChangedAt] = useState<number | undefined>(undefined);
  const seen = useRef<string[] | null>(null);
  const running = task.status === 'running';
  const failed = task.status === 'failed';
  const shell = task.taskType !== 'local_agent';
  useEffect(() => {
    if (!(running || failed) || !shell) return undefined;
    let alive = true;
    const pull = (): void => {
      void actions.jobTail(sessionId, task.taskId).then((l) => {
        if (!alive) return;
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
  return { lines, changedAt };
}

function Job({ task, sessionId, messages, now }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number }) {
  const actions = useActions();
  const editor = useEditor();
  const details = useDetails(sessionId);
  const agent = task.taskType === 'local_agent';
  const Icon = jobIcon(task);
  const title = jobTitle(task, messages);
  const file = outputFileOf(task, messages);
  const { lines: tail, changedAt } = useJobTail(sessionId, task);
  const capPref = usePrefs((p) => p.stuckJobMinutes);
  const stuck = stuckVerdict(task, messages, now, changedAt, resolveStuckMinutes(capPref));
  // The job's own output when the host can read it; else the SDK's one reported line.
  const shownLines = tail.length > 0 ? tail : task.summary ? [task.summary] : [];
  const progress = parseProgress(shownLines);
  const percent = progress.percent;
  const stop = useStopConfirm();
  // A detached job without a pid cannot be stopped from here (there is no process to signal).
  const stoppable = !task.detached || task.pid !== undefined;
  const hover = `${BACKGROUND_WORK.commandHover(task.description)}${task.detached ? `\n${BACKGROUND_WORK.detachedNote}` : ''}`;
  return (
    <li data-bg-job={task.taskId} data-bg-detached={task.detached ? '' : undefined} className="flex min-w-0 items-start gap-2 px-2 py-1.5">
      <Icon aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span data-bg-name className="min-w-0 truncate text-foreground/90" title={hover}>{title}</span>
          {stuck ? <span data-bg-stuck-label className="shrink-0 font-medium tabular-nums text-warning-foreground">{STUCK_JOBS.copy.label(formatDuration(Math.max(0, now - task.startedAt)))}</span> : null}
          <span data-bg-meta className="shrink-0 tabular-nums text-muted-foreground">
            {formatDuration(Math.max(0, now - task.startedAt))}
            {progress.done !== null && progress.total !== null ? ` · ${BACKGROUND_WORK.counted(progress.done, progress.total)}` : ''}
            {progress.eta ? ` · ${BACKGROUND_WORK.eta(progress.eta)}` : ''}
          </span>
        </span>
        {/* ticket 399: the last lines of the job's own output (quiet, static), else its last reported line; nothing when it has none (ticket 632). */}
        {shownLines.map((l, i) => <span key={i} data-bg-line data-bg-tail={tail.length > 0 ? '' : undefined} className="min-w-0 truncate font-mono text-muted-foreground" title={l}>{l}</span>)}
        {/* ticket 687: calm amber, one plain reason, never auto-stopped. */}
        {stuck ? <span data-bg-stuck={stuck.kind} className="min-w-0 text-warning-foreground">{stuck.reason}</span> : null}
        {percent !== null ? (
          <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 overflow-hidden rounded-full bg-hover">
            <div className="h-full rounded-full bg-status-working" style={{ width: `${percent}%` }} />
          </div>
        ) : null}
        {stop.asking ? <StopConfirm question={agent ? STOP_CONFIRM.agent : STOP_CONFIRM.job} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {/* ticket 632: a sub-agent's output is its Details view (the same one its card in the thread opens). */}
        {agent && task.toolUseId ? <IconButton label={`${BACKGROUND_WORK.openAgent}: ${title}`} size="xs" variant="ghost-muted" onClick={() => details.open({ kind: 'agent', id: task.toolUseId! })}><PanelRight /></IconButton> : null}
        {file ? <IconButton label={`${BACKGROUND_WORK.openOutput}: ${title}`} size="xs" variant="ghost-muted" onClick={() => editor.open(file)}><FileText /></IconButton> : null}
        {stuck && stoppable && !stop.asking ? <Button size="xs" variant="ghost-muted" data-bg-stuck-stop aria-label={`${BACKGROUND_WORK.stop} ${title}`} onClick={stop.ask}>{STUCK_JOBS.copy.stop}</Button> : null}
        {stoppable ? <IconButton ref={stop.trigger} label={`${BACKGROUND_WORK.stop} ${title}`} size="xs" variant="ghost-muted" aria-expanded={stop.asking} onClick={stop.ask}><Square /></IconButton> : null}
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

/** ticket 644: a job that failed, in the chat that started it: the failed mark, its name, when it ended, its last lines (or its error), output and Dismiss. */
function FailedJob({ task, sessionId, messages, now }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number }) {
  const editor = useEditor();
  const dismiss = useDismissedJobs((s) => s.dismiss);
  const title = jobTitle(task, messages);
  const file = outputFileOf(task, messages);
  const { lines: tail } = useJobTail(sessionId, task);
  const shownLines = tail.length > 0 ? tail : [task.error, task.summary].filter((l): l is string => !!l && l.trim() !== '').slice(0, BACKGROUND_JOBS.tailLines);
  return (
    <li data-bg-job={task.taskId} data-bg-failed="" className="flex min-w-0 items-start gap-2 px-2 py-1.5">
      <XCircle aria-hidden className="mt-0.5 size-icon shrink-0 text-attn-error-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span data-bg-state className="shrink-0 font-medium text-attn-error-foreground">{BACKGROUND_WORK.failed}</span>
          <span data-bg-name className="min-w-0 truncate text-foreground/90" title={BACKGROUND_WORK.commandHover(task.description)}>{title}</span>
          {task.endedAt !== undefined ? <span data-bg-meta className="shrink-0 tabular-nums text-muted-foreground">{BACKGROUND_WORK.failedAgo(formatAge(Math.max(0, now - task.endedAt)))}</span> : null}
        </span>
        {shownLines.map((l, i) => <span key={i} data-bg-line data-bg-tail={tail.length > 0 ? '' : undefined} className="min-w-0 truncate font-mono text-muted-foreground" title={l}>{l}</span>)}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {file ? <IconButton label={`${BACKGROUND_WORK.openOutput}: ${title}`} size="xs" variant="ghost-muted" onClick={() => editor.open(file)}><FileText /></IconButton> : null}
        <IconButton label={`${BACKGROUND_WORK.dismiss}: ${title}`} size="xs" variant="ghost-muted" data-bg-dismiss onClick={() => dismiss(task.taskId)}><X /></IconButton>
      </div>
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
  const now = useNow(jobs.length > 0 ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  const ref = useRef<HTMLElement>(null);
  const shownNow = jobs.length > 0;
  // The header chip shows the count only while this list is scrolled out of view (one place on screen at a time).
  useEffect(() => {
    const el = ref.current;
    if (!shownNow || !el) { setFootInView(sessionId, null); return; }
    if (typeof IntersectionObserver === 'undefined') { setFootInView(sessionId, true); return () => setFootInView(sessionId, null); }
    const io = new IntersectionObserver((entries) => { const e = entries[entries.length - 1]; if (e) setFootInView(sessionId, e.isIntersecting); });
    io.observe(el);
    return () => { io.disconnect(); setFootInView(sessionId, null); };
  }, [sessionId, shownNow]);
  if (jobs.length === 0 && failed.length === 0) return null;
  const shown = jobs.slice(0, BACKGROUND_WORK.maxRows);
  return (
    <section ref={ref} data-testid="background-work" aria-label={BACKGROUND_WORK.title} className="min-w-0 rounded-md border border-border/60 text-xs">
      <h3 data-bg-header className="flex items-center gap-2 px-2 pt-1.5 font-medium text-muted-foreground">
        {/* ticket 630: one slow spinner per chat, in its header; lists are static. */}
        <Layers aria-hidden className="size-icon-sm shrink-0" />
        <span>{BACKGROUND_WORK.title}</span>
        {jobs.length > 0 ? <span className="font-normal tabular-nums">{BACKGROUND_WORK.count(jobs.length)}</span> : null}
        {failed.length > 0 ? <span data-bg-failed-count className="font-normal tabular-nums text-attn-error-foreground">{BACKGROUND_WORK.failedCount(failed.length)}</span> : null}
      </h3>
      <ul>
        {failed.map((t) => <FailedJob key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}
        {shown.map((t) => <Job key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}
      </ul>
      {jobs.length > shown.length ? <p className="px-2 pb-1.5 text-muted-foreground">{BACKGROUND_WORK.more(jobs.length - shown.length)}</p> : null}
    </section>
  );
}
