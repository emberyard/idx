import { AGENT_ACTIVITY, BACKGROUND_WORK, RENDERER, STOP_CONFIRM } from '#config';
import { FileText, Square, SquareTerminal, Eye, Layers, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import type { Message } from '../host/rpc';
import { formatDuration } from '../lib/format';
import { useEditor } from '../lib/editor';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { IconButton, StatusGlyph, StopConfirm, useStopConfirm } from '../ui';
import { outputFileOf } from './ChatStatus';
import { backgroundJobs, jobPercent, jobTitle } from './jobs';
import type { TaskPart } from './timeline';

const jobIcon = (t: TaskPart): LucideIcon => (t.taskType === 'local_bash' ? SquareTerminal : t.taskType.includes('monitor') ? Eye : Layers);

function Job({ task, sessionId, messages, now }: { task: TaskPart; sessionId: string; messages: readonly Message[]; now: number }) {
  const actions = useActions();
  const editor = useEditor();
  const Icon = jobIcon(task);
  const title = jobTitle(task, messages);
  const file = outputFileOf(task, messages);
  const percent = jobPercent(task.summary);
  const stop = useStopConfirm();
  return (
    <li data-bg-job={task.taskId} className="flex min-w-0 items-start gap-2 px-2 py-1.5">
      <Icon aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-foreground/90" title={task.description}>{title}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{formatDuration(Math.max(0, now - task.startedAt))}</span>
        </span>
        {/* The job's own last reported line (the SDK's progress), only when it has reported one (ticket 632: no empty-output line); never a made-up bar. */}
        {task.summary ? <span data-bg-line className="min-w-0 truncate text-muted-foreground" title={task.summary}>{task.summary}</span> : null}
        {percent !== null ? (
          <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 overflow-hidden rounded-full bg-hover">
            <div className="h-full rounded-full bg-status-working" style={{ width: `${percent}%` }} />
          </div>
        ) : null}
        {stop.asking ? <StopConfirm question={STOP_CONFIRM.job} onConfirm={() => { stop.close(); void actions.stopTask(sessionId, task.taskId); }} onCancel={stop.close} /> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {file ? <IconButton label={`${BACKGROUND_WORK.openOutput}: ${title}`} size="xs" variant="ghost-muted" onClick={() => editor.open(file)}><FileText /></IconButton> : null}
        <IconButton ref={stop.trigger} label={`${BACKGROUND_WORK.stop} ${title}`} size="xs" variant="ghost-muted" aria-expanded={stop.asking} onClick={stop.ask}><Square /></IconButton>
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
  const jobs = useMemo(() => backgroundJobs(messages, working), [messages, working]);
  const now = useNow(jobs.length > 0 ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  if (jobs.length === 0) return null;
  const shown = jobs.slice(0, BACKGROUND_WORK.maxRows);
  return (
    <section data-testid="background-work" aria-label={BACKGROUND_WORK.title} className="min-w-0 rounded-md border border-border/60 text-xs">
      <h3 data-bg-header className="flex items-center gap-2 px-2 pt-1.5 font-medium text-muted-foreground">
        <StatusGlyph kind="working" label={BACKGROUND_WORK.title} />
        <span>{BACKGROUND_WORK.title}</span>
        <span className="font-normal tabular-nums">{BACKGROUND_WORK.count(jobs.length)}</span>
      </h3>
      <ul>{shown.map((t) => <Job key={t.taskId} task={t} sessionId={sessionId} messages={messages} now={now} />)}</ul>
      {jobs.length > shown.length ? <p className="px-2 pb-1.5 text-muted-foreground">{BACKGROUND_WORK.more(jobs.length - shown.length)}</p> : null}
    </section>
  );
}
