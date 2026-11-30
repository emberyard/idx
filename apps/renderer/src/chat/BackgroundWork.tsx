import { AGENT_ACTIVITY, BACKGROUND_CALM, BACKGROUND_JOBS, BACKGROUND_WORK, RENDERER, STUCK_JOBS, UNITS, resolveStuckMinutes } from '#config';
import { Bot, ChevronRight, Eye, Layers, SquareTerminal, TriangleAlert, X, XCircle, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge, formatDuration } from '../lib/format';
import { create } from 'zustand';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, Fold, IconButton, Meter, RevealSlot, revealGroup, StopConfirm, Truncate, useStopConfirm } from '../ui';
import { usePrefs } from '../theme/prefs';
import { isLaunchAck } from '../details/agentFacts';
import { useDetails } from '../details/useDetails';
import { formatTokens } from '../lib/format';
import { outputFileOf } from './ChatStatus';
import { failedJobs, jobBarPercent, jobSentence, jobTitle, parseProgress, stuckVerdict } from './jobs';
import { setFootInView } from './footInView';
import type { TaskPart } from './timeline';
import { ChatAgentRows } from './ChatAgentRows';
import { useChatAgents } from './chatAgents';
import { type NoteItem, plainJobName, useBackgroundCount } from './backgroundCount';
import { NoticeRow } from './AgentActivity';
import { useBgCalm } from './bgCalmMode';

const NO_NOTES: readonly NoteItem[] = [];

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
    <span data-bg-meta className="shrink-0 tabular-nums text-muted-foreground">
      {formatDuration(elapsed)}
      {progress.done !== null && progress.total !== null ? ` · ${BACKGROUND_WORK.counted(progress.done, progress.total)}` : ''}
      {progress.eta ? ` · ${BACKGROUND_WORK.eta(progress.eta)}` : ''}
    </span>
  );
  const opens = (agent && task.toolUseId) || file ? (
    <span className="flex items-center gap-1">
      {agent && task.toolUseId ? <Button size="sm" variant="quiet" onClick={() => details.open({ kind: 'agent', id: task.toolUseId! })}>{BACKGROUND_WORK.openAgent}</Button> : null}
      {file ? <Button size="sm" variant="quiet" data-bg-view-log onClick={() => details.open({ kind: 'job', id: task.taskId })}>{BACKGROUND_WORK.viewLog}</Button> : null}
    </span>
  ) : null;
  return (
    <li {...revealGroup()} data-bg-job={task.taskId} data-bg-detached={task.detached ? '' : undefined} data-bg-long={longJob ? '' : undefined} data-bg-cpu={cpu ? String(cpu.pct) : undefined} className="flex min-w-0 items-start gap-2 px-2 py-1.5">
      <Icon aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <Truncate text={title} full={hover !== title ? hover : undefined} data-bg-name className="text-foreground" />
          <span data-bg-state className="shrink-0 text-muted-foreground">{stateWord}</span>
          {stuck ? <span data-bg-stuck-label className="shrink-0 font-medium tabular-nums text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{STUCK_JOBS.copy.label(formatDuration(elapsed))}</span> : null}
          {stoppable ? <Button ref={stop.trigger} size="sm" variant="quiet" className="ml-auto" data-bg-stop data-bg-stuck-stop={stuck ? '' : undefined} aria-label={`${BACKGROUND_WORK.stop} ${title}`} aria-expanded={stop.asking} onClick={stop.ask}>{BACKGROUND_WORK.stopAsk}</Button> : null}
          {/* Open in Details and View log take the place of the time on hover or keyboard focus (the kit slot): the row never grows under the pointer. */}
          {opens ? <RevealSlot className="shrink-0" rest={meta}>{opens}</RevealSlot> : meta}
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

/**
 * ticket 393: what the agent left running, in plain sight at the foot of the chat, as ONE block: failed jobs, each running row (name, how long,
 * its last line, Stop), the programs the chat started, one line naming what finished, and the notes from background commands folded inside it.
 * Its header count is `backgroundCount`, the same one Details and the sidebar row read. Notes arrive from the transcript (the items under the
 * last answer), which no longer shows them itself.
 */
export function BackgroundWork({ sessionId, notes = NO_NOTES }: { sessionId: string; notes?: readonly NoteItem[] }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const count = useBackgroundCount(sessionId);
  // A running helper whose call is in the thread is listed once, in its reply's agents block; here it is only counted in the header.
  const inThread = useMemo(() => {
    const ids = new Set<string>();
    const tools: readonly string[] = AGENT_ACTIVITY.subagentTools;
    for (const m of messages) for (const p of m.parts) if (p.type === 'tool_use' && tools.includes(p.name)) ids.add(p.id);
    return ids;
  }, [messages]);
  const jobs = useMemo(() => count.jobs.filter((t) => !(t.taskType === 'local_agent' && t.toolUseId !== undefined && inThread.has(t.toolUseId))), [count.jobs, inThread]);
  // ticket 644: failed jobs stay here (with their last lines) until dismissed, so the chat that started one keeps its trace.
  const dismissed = useDismissedJobs((s) => s.ids);
  const failed = useMemo(() => { const gone = new Set(dismissed); return failedJobs(messages).filter((t) => !gone.has(t.taskId)); }, [messages, dismissed]);
  // ticket 1399: every program this chat started on its own: the running ones, and the ones that ended (they read Finished or Ended).
  const ownAll = useChatAgents(sessionId);
  const now = useNow(count.running > 0 ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  const ref = useRef<HTMLElement>(null);
  const shownNow = count.running > 0;
  // The header chip shows the count only while this list is scrolled out of view (one place on screen at a time).
  useEffect(() => {
    const el = ref.current;
    if (!shownNow || !el) { setFootInView(sessionId, null); return; }
    if (typeof IntersectionObserver === 'undefined') { setFootInView(sessionId, true); return () => setFootInView(sessionId, null); }
    const io = new IntersectionObserver((entries) => { const e = entries[entries.length - 1]; if (e) setFootInView(sessionId, e.isIntersecting); });
    io.observe(el);
    return () => { io.disconnect(); setFootInView(sessionId, null); };
  }, [sessionId, shownNow]);
  // Open while something runs or failed; a block that only says what finished or holds notes stays one line until opened.
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? (count.running > 0 || failed.length > 0);
  const calm = useBgCalm((s) => s.mode);
  if (count.running + count.finished + failed.length + notes.length === 0 && ownAll.length === 0) return null;
  // ticket 1552 (design options, not shipped): one line, never a list; the list is in Details.
  if (calm !== 'off') return <CalmLine sectionRef={ref} sessionId={sessionId} mode={calm} count={count} failed={failed.length} messages={messages} now={now} />;
  return (
    <section ref={ref} data-testid="background-work" aria-label={BACKGROUND_WORK.title} className="transcript-card min-w-0 shrink-0 border-border bg-card text-xs">
      <Button variant="quiet" size="sm" data-bg-header data-bg-toggle aria-expanded={open} onClick={() => setToggled(!open)} className="w-full min-w-0 justify-start gap-2 font-normal">
        {/* ticket 630: one slow spinner per chat, in its header; lists are static. */}
        <Layers aria-hidden className="size-icon-sm shrink-0" />
        <span data-bg-summary data-bg-running={count.running} className="min-w-0 truncate font-normal">{BACKGROUND_WORK.head(count.running, count.finished, notes.length)}</span>
        {failed.length > 0 ? <span data-bg-failed-count className="shrink-0 font-normal tabular-nums text-danger-text">{BACKGROUND_WORK.failedCount(failed.length)}</span> : null}
        {count.oldestStart !== null ? <span data-bg-oldest className="ml-auto shrink-0 tabular-nums text-muted-foreground">{BACKGROUND_WORK.oldest(formatDuration(Math.max(0, now - count.oldestStart)))}</span> : null}
      </Button>
      {open ? (
        <ul>
          {failed.map((t) => <FailedJob key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}
          {jobs.map((t) => <Job key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}
          {ownAll.length > 0 ? <li data-bg-own className="px-2 py-0.5"><ChatAgentRows list={ownAll} now={now} /></li> : null}
          {count.finished > 0 ? (
            <li data-bg-finished={count.finished} className="flex min-w-0 px-2 py-1.5 text-muted-foreground">
              <Truncate text={BACKGROUND_WORK.finishedNames(count.finishedNames)} full={count.finishedNames.join('\n')} />
            </li>
          ) : null}
          {notes.length > 0 ? (
            <li data-bg-notes={notes.length} className="px-2 pb-1">
              <Fold id={`bg-notes:${sessionId}`} defaultOpen={false} title={BACKGROUND_WORK.notesHelp} headerClassName="text-xs text-muted-foreground" label={BACKGROUND_WORK.notesFold(notes.length)}>
                {notes.map((n) => <NoticeRow key={n.id} id={n.id} part={n.part} group={n.group} repeat={n.repeat} sessionId={sessionId} />)}
              </Fold>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * ticket 1552 (design options, not shipped): the thread's one line. "N running · N finished · oldest 30m", the one or two workers named (not their
 * jobs), failures counted. Click opens Details, where the list is; nothing expands here. Option B adds a thin strip: one segment per running item.
 */
function CalmLine({ sectionRef, sessionId, mode, count, failed, messages, now }: { sectionRef: React.RefObject<HTMLElement | null>; sessionId: string; mode: 'A' | 'B'; count: ReturnType<typeof useBackgroundCount>; failed: number; messages: readonly Message[]; now: number }) {
  const actions = useActions();
  const workers = [
    ...count.jobs.filter((t) => t.taskType === 'local_agent').map((t) => plainJobName(jobTitle(t, messages))),
    ...count.ownRunning.filter((p) => p.kind === 'agent').map((p) => p.name),
  ];
  const named = workers.slice(0, BACKGROUND_CALM.namedWorkers);
  const more = workers.length - named.length;
  const oldest = count.oldestStart !== null ? formatDuration(Math.max(0, now - count.oldestStart)) : null;
  const line = BACKGROUND_CALM.line(count.running, count.finished, oldest);
  // A running item with a real percentage fills its segment; one without shows a half-tone segment (never an invented percentage).
  const segments = [
    ...count.jobs.map((t) => jobBarPercent(t, messages, t.summary ? [t.summary] : [])),
    ...count.ownRunning.map(() => null),
  ];
  const known = segments.filter((v) => v !== null).length;
  return (
    <section ref={sectionRef} data-testid="background-work" data-bg-calm={mode} aria-label={BACKGROUND_WORK.title} className="transcript-card min-w-0 shrink-0 border-border bg-card text-xs">
      <Button variant="quiet" size="sm" data-bg-header data-bg-open aria-label={BACKGROUND_CALM.lineLabel(line)} onClick={() => actions.openPanel('info')} className="w-full min-w-0 justify-start gap-2 font-normal">
        <Layers aria-hidden className="size-icon-sm shrink-0" />
        <span data-bg-summary data-bg-running={count.running} className="shrink-0 font-normal tabular-nums">{line}</span>
        {failed > 0 ? <span data-bg-failed-count className="shrink-0 font-normal tabular-nums text-danger-text">{BACKGROUND_WORK.failedCount(failed)}</span> : null}
        {named.length > 0 ? <Truncate text={`· ${named.join(', ')}${more > 0 ? ` ${BACKGROUND_CALM.more(more)}` : ''}`} data-bg-workers className="min-w-0 flex-1 text-left font-normal text-muted-foreground" /> : <span className="flex-1" />}
        <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
      </Button>
      {mode === 'B' && segments.length > 0 ? (
        <div role="img" aria-label={BACKGROUND_CALM.strip(segments.length, known)} data-bg-strip className="flex h-1 gap-0.5 px-2.5 pb-2.5 pt-0.5 box-content">
          {segments.map((v, i) => (
            <span key={i} data-bg-seg={v === null ? 'unknown' : String(v)} className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-overlay-hover">
              <span className={cn('block h-full rounded-full', v === null ? 'w-full bg-foreground/30' : 'bg-foreground')} style={v === null ? undefined : { width: `${v}%` }} />
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}
