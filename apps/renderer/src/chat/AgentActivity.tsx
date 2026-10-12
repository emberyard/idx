import { AGENT_ACTIVITY, RENDERER } from '#config';
import { Bot, ChevronRight, CircleAlert, CircleCheck, Gauge, Info, type LucideIcon, Minimize2, RotateCw, Square, Webhook } from 'lucide-react';
import { memo, useState } from 'react';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { Button, StatusGlyph, type GlyphKind } from '../ui';
import type { NoticePart, TaskPart, TimelineItem } from './timeline';
import { Entry } from './WorkRow';

type AgentItem = Extract<TimelineItem, { kind: 'agent' }>;

/** ticket 62: working / done / failed / stopped, from the task (or, before the CLI reports one, from the tool call). */
export function taskState(task: TaskPart | null, live: boolean, isError = false): { glyph: GlyphKind; label: string } {
  const status = task?.status ?? (live ? 'running' : isError ? 'failed' : 'completed');
  switch (status) {
    case 'running': return { glyph: 'working', label: 'Working' };
    case 'completed': return { glyph: 'done', label: 'Done' };
    case 'failed': return { glyph: 'error', label: 'Failed' };
    case 'stopped': return { glyph: 'idle', label: 'Stopped' };
  }
}

/** Elapsed time of a task: live while it runs, its own duration once it ended. */
export function taskElapsed(task: TaskPart, now: number): number {
  if (task.status === 'running') return Math.max(0, now - task.startedAt);
  if (task.durationMs !== undefined) return task.durationMs;
  return Math.max(0, (task.endedAt ?? task.startedAt) - task.startedAt);
}

const field = (input: unknown, key: string): string | undefined =>
  input && typeof input === 'object' && typeof (input as Record<string, unknown>)[key] === 'string' ? String((input as Record<string, unknown>)[key]) : undefined;

/** Ticks only while the subagent runs; a settled card never re-renders on the clock. */
function Elapsed({ task }: { task: TaskPart }) {
  const now = useNow(task.status === 'running' ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  return <>{formatDuration(taskElapsed(task, now))}</>;
}

function SubagentCardImpl({ item, sessionId }: { item: AgentItem; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const actions = useActions();
  const canStop = useIdx((s) => s.sessions[sessionId]?.status === 'working') || item.task?.background === true;
  const { task, call } = item;
  const type = task?.subagentType ?? field(call.input, 'subagent_type') ?? 'Subagent';
  const description = task?.description || field(call.input, 'description') || '';
  const state = taskState(task, item.live, call.isError);
  const running = state.glyph === 'working';
  const stats = [
    task ? <Elapsed key="t" task={task} /> : null,
    task?.tokens !== undefined ? `${formatTokens(task.tokens)} tokens` : null,
    task?.toolUses !== undefined ? `${task.toolUses} ${task.toolUses === 1 ? 'tool' : 'tools'}` : null,
  ].filter((x) => x !== null);
  // While it works, its newest step; once it ends, nothing (the report is one click away).
  const liveLine = running ? (task?.summary ?? (task?.lastTool ? `Using ${task.lastTool}` : null)) : null;
  return (
    <div data-subagent data-status={task?.status ?? (item.live ? 'running' : 'completed')} className="rounded-lg border border-border/80">
      <div className="flex min-w-0 items-center gap-1 pr-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex h-control-sm min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm text-foreground/85 transition-quick hover:text-foreground">
          <Bot aria-hidden className="size-icon shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">{type}</span>
          {description ? <span className="min-w-0 truncate text-muted-foreground">{description}</span> : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            <StatusGlyph kind={state.glyph} label={state.label} />
            <span>{state.label}</span>
            {stats.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span aria-hidden>·</span>{s}</span>)}
          </span>
          <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 text-muted-foreground transition-quick', open && 'rotate-90')} />
        </button>
        {running && task && canStop ? (
          <Button size="xs" variant="ghost-muted" aria-label={`Stop ${type}`} onClick={() => void actions.stopTask(sessionId, task.taskId)}>
            <Square />Stop
          </Button>
        ) : null}
      </div>
      {liveLine && !open ? <p data-testid="subagent-live" className="truncate px-2 pb-1.5 pl-8 text-xs text-muted-foreground">{liveLine}</p> : null}
      {open ? (
        <div className="border-t border-border/60 px-2 pb-2 pl-8 pt-1">
          {item.steps.length > 0 ? item.steps.map((e, i) => <Entry key={i} entry={e} live={item.live} />) : (
            <p className="py-1 text-xs text-muted-foreground">{running ? 'Starting…' : 'No steps recorded.'}</p>
          )}
          {task?.status === 'failed' && task.error ? <p className="py-1 text-xs text-error-foreground">{task.error}</p> : null}
          {call.output ? (
            <details className="group mt-1 text-sm">
              <summary className="flex cursor-default list-none items-center gap-1 py-1 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden className="size-3 transition-quick group-open:rotate-90" />Report
              </summary>
              <pre className="max-h-composer-max overflow-auto rounded-md border border-well-border bg-well p-2 font-mono text-code-inline whitespace-pre-wrap text-well-foreground">{call.output}</pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
export const SubagentCard = memo(SubagentCardImpl);

const noticeIcon: Record<NoticePart['kind'], LucideIcon> = {
  task_done: CircleCheck, compact: Minimize2, hook: Webhook, limit: Gauge, info: Info,
};

/** "79k tokens freed" / "was 91k tokens" for a compaction; "resets 15:45" for a limit. */
export function noticeSuffix(p: NoticePart): string | null {
  if (p.kind === 'compact' && p.preTokens !== undefined) {
    return p.postTokens !== undefined ? `${formatTokens(Math.max(0, p.preTokens - p.postTokens))} tokens freed` : `was ${formatTokens(p.preTokens)} tokens`;
  }
  if (p.kind === 'limit' && p.resetsAt !== undefined) return `resets ${resetLabel(p.resetsAt)}`;
  return null;
}

/** 15:45 today, or "Tue 15:45" further out. */
export function resetLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

function NoticeRowImpl({ part }: { part: NoticePart }) {
  const [open, setOpen] = useState(false);
  const Icon = part.tone === 'error' || part.tone === 'warning' ? CircleAlert : noticeIcon[part.kind];
  const suffix = noticeSuffix(part);
  const detail = part.detail?.trim();
  return (
    <div data-notice={part.kind} className="text-xs text-muted-foreground">
      <button type="button" aria-expanded={detail ? open : undefined} disabled={!detail} onClick={() => setOpen(!open)}
        className="flex min-h-control-xs w-full min-w-0 items-center gap-1.5 text-left transition-quick enabled:hover:text-foreground disabled:cursor-default">
        <Icon aria-hidden className={cn('size-icon-sm shrink-0', part.tone === 'error' && 'text-error-foreground', part.tone === 'warning' && 'text-warning-foreground')} />
        <span className="min-w-0 truncate">{part.title}</span>
        {suffix ? <span className="shrink-0">· {suffix}</span> : null}
        {part.kind === 'task_done' && detail && !open ? <span className="min-w-0 truncate opacity-80">· {detail}</span> : null}
        {detail ? <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 transition-quick', open && 'rotate-90')} /> : null}
      </button>
      {open && detail ? (
        <pre className="mb-1 ml-5 max-h-composer-max overflow-auto whitespace-pre-wrap rounded-md border border-well-border bg-well p-2 font-mono text-code-inline text-well-foreground">{detail}</pre>
      ) : null}
    </div>
  );
}
export const NoticeRow = memo(NoticeRowImpl);

/** ticket 62: the quiet "Retrying… (2/10)" / "Compacting conversation…" line under a working turn. */
export function ActivityLine({ sessionId }: { sessionId: string }) {
  const activity = useIdx((s) => s.activity[sessionId]);
  if (!activity || activity.kind === 'none') return null;
  const text = activity.kind === 'retry'
    ? `Retrying…${activity.maxRetries > 0 ? ` (${activity.attempt}/${activity.maxRetries})` : ''}${activity.error ? ` · ${activity.error.replaceAll('_', ' ')}` : ''}`
    : 'Compacting conversation…';
  const Icon = activity.kind === 'retry' ? RotateCw : Minimize2;
  return (
    <p role="status" data-testid="chat-activity" className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Icon aria-hidden className="size-icon-sm shrink-0 animate-pulse-status" />
      <span>{text}</span>
    </p>
  );
}
