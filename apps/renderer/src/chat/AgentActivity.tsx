import { AGENT_ACTIVITY, HOOK_BLOCK, LIMIT_REACHED, QUIET_WORK, RENDERER, REWIND } from '#config';
import { Bot, Check, CircleAlert, CircleCheck, CircleStop, Gauge, Info, type LucideIcon, Minimize2, RotateCw, Rewind, Square, Webhook, Copy } from 'lucide-react';
import { memo, useState } from 'react';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens, plural } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { Button, Fold, FOLD_HEADER, FoldChevron, StatusGlyph, type GlyphKind, useFold } from '../ui';
import type { NoticePart, TaskPart, TimelineItem } from './timeline';
import { Entry } from './WorkRow';
import { useFoldDefault } from './detailLevel';
import { LimitResume, LimitStoppedRow } from '../accounts/LimitStopped';
import { isLimitText, nameFromText } from '../accounts/limit';
import { blockOfNotice, isHookBlockNotice, parseHookDenial, type HookBlock } from './hookBlock';

type AgentItem = Extract<TimelineItem, { kind: 'agent' }>;

/** ticket 62: working / done / failed / stopped, from the task (or, before the CLI reports one, from the tool call). */
export function taskState(task: TaskPart | null, live: boolean, isError = false, blocked = false): { glyph: GlyphKind; label: string } {
  // ticket 313: a hook of the user's refused the call: "Blocked", a calm grey dot, not a failure.
  if (blocked && !live) return { glyph: 'idle', label: HOOK_BLOCK.copy.blocked };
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
  const fold = useFold(item.id, useFoldDefault('agent'));
  const reportDefault = useFoldDefault('report');
  const open = fold.open;
  const actions = useActions();
  const canStop = useIdx((s) => s.sessions[sessionId]?.status === 'working') || item.task?.background === true;
  const { task, call } = item;
  const type = task?.subagentType ?? field(call.input, 'subagent_type') ?? 'Subagent';
  const description = task?.description || field(call.input, 'description') || '';
  // ticket 313: the sub-agent never started because a hook said no: Blocked, with the hook named in plain words.
  const denial = call.isError ? parseHookDenial(call.output) ?? parseHookDenial(task?.error) : null;
  // ticket 314: work that died on a plan limit is "Stopped: weekly limit" with a manual Resume, not a failure.
  const failedText = task?.status === 'failed' ? task.error ?? call.output : call.isError ? call.output : null;
  const limitStop = denial === null && !item.live && isLimitText(failedText) ? nameFromText(failedText ?? '') : null;
  const state = limitStop ? { glyph: 'idle' as const, label: 'Stopped' } : taskState(task, item.live, call.isError, denial !== null);
  const running = state.glyph === 'working';
  const stats = [
    task ? <Elapsed key="t" task={task} /> : null,
    task?.tokens !== undefined ? `${formatTokens(task.tokens)} tokens` : null,
    task?.toolUses !== undefined ? plural(task.toolUses, 'tool') : null,
  ].filter((x) => x !== null);
  // While it works, its newest step; once it ends, nothing (the report is one click away).
  const liveLine = running ? (task?.summary ?? (task?.lastTool ? `Using ${task.lastTool}` : null)) : null;
  return (
    <div data-subagent data-status={task?.status ?? (item.live ? 'running' : 'completed')} className="rounded-lg border border-border/80">
      <div className="flex min-w-0 items-center gap-1 pr-1">
        <button {...fold.buttonProps}
          className={cn(FOLD_HEADER, 'h-control-sm w-auto flex-1 gap-2 rounded-lg px-2 text-foreground/85 hover:text-foreground')}>
          <FoldChevron open={open} />
          <Bot aria-hidden className="size-icon shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">{type}</span>
          {description ? <span className="min-w-0 truncate text-muted-foreground">{description}</span> : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            <StatusGlyph kind={state.glyph} label={state.label} />
            <span>{state.label}</span>
            {stats.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span aria-hidden>·</span>{s}</span>)}
          </span>
        </button>
        {running && task && canStop ? (
          <Button size="xs" variant="ghost-muted" aria-label={`Stop ${type}`} onClick={() => void actions.stopTask(sessionId, task.taskId)}>
            <Square />Stop
          </Button>
        ) : null}
      </div>
      {/* ticket 248: a failed subagent says so on its closed header, not only inside. */}
      {limitStop && !open ? <p data-testid="subagent-limit" className="flex flex-wrap items-center gap-2 px-2 pb-1.5 pl-8 text-xs text-muted-foreground">{LIMIT_REACHED.copy.stopped(limitStop)} <LimitResume sessionId={sessionId} /></p> : null}
      {denial && !open ? <p data-testid="subagent-blocked" className="truncate px-2 pb-1.5 pl-8 text-xs text-muted-foreground">{HOOK_BLOCK.copy.source(denial.event, denial.tool ?? 'Agent', denial.file)}</p> : null}
      {state.glyph === 'error' && !open && !limitStop ? <p data-testid="subagent-error" className="truncate px-2 pb-1.5 pl-8 text-xs text-error-foreground">{task?.error ?? call.output?.split('\n')[0] ?? 'Failed'}</p> : null}
      {liveLine && !open ? <p data-testid="subagent-live" className="truncate px-2 pb-1.5 pl-8 text-xs text-muted-foreground">{liveLine}</p> : null}
      {open ? (
        <div {...fold.panelProps} className="border-t border-border/60 px-2 pb-2 pl-8 pt-1">
          {item.steps.length > 0 ? item.steps.map((e, i) => <Entry key={i} entry={e} live={item.live} foldId={`${item.id}:thinking:${i}`} />) : (
            <p className="py-1 text-xs text-muted-foreground">{running ? 'Starting…' : 'No steps recorded.'}</p>
          )}
          {!denial && !limitStop && task?.status === 'failed' && task.error ? <p className="py-1 text-xs text-error-foreground">{task.error}</p> : null}
          {call.output ? (
            <Fold id={`${item.id}:report`} defaultOpen={reportDefault} label={<span className="text-xs">Report</span>} className="mt-1" headerClassName="min-h-control-xs text-xs"
              panelClassName="ml-6">
              <pre className="max-h-composer-max overflow-auto rounded-md border border-well-border bg-well p-2 font-mono text-code-inline whitespace-pre-wrap text-well-foreground">{call.output}</pre>
            </Fold>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
export const SubagentCard = memo(SubagentCardImpl);

const noticeIcon: Record<NoticePart['kind'], LucideIcon> = {
  task_done: CircleCheck, compact: Minimize2, hook: Webhook, limit: Gauge, info: Info, stopped: CircleStop, rewind: Rewind,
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

/** ticket 146: a hook's title as a calm line: markdown heading marks off ("# claude-mem status" → "claude-mem status"). */
export const hookTitle = (title: string): string => title.replace(/^#{1,6}\s+/, '').trim();
/** ticket 146: "SessionStart" from a hook notice's detail ("SessionStart:compact\n…"), when it says. */
const hookEvent = (p: NoticePart): string | null => /^([A-Za-z]+)(?::|\n|$)/.exec(p.detail ?? '')?.[1] ?? null;
/** ticket 222: a hook notice's own name ("SessionStart:resume", the first line of its detail) and its message (the rest). */
export const hookName = (p: NoticePart): string | null => {
  const first = (p.detail ?? '').split('\n')[0]?.trim() ?? '';
  return /^[A-Za-z]+(?::[\w-]+)?$/.test(first) ? first : null;
};
export const hookMessage = (p: NoticePart): string => {
  const lines = (p.detail ?? '').split('\n');
  return (hookName(p) !== null ? lines.slice(1) : lines).join('\n').trim();
};
/** What a notice opens to (a hook's own message, or the detail text); undefined = nothing to open. */
export const noticeDetail = (p: NoticePart): string | undefined => (isHookProblem(p) ? hookMessage(p) || p.detail : p.detail)?.trim() || undefined;
/** A hook that failed reads as "SessionStart:resume reported a problem": the hook's name, calm words. */
const isHookProblem = (p: NoticePart) => p.kind === 'hook' && p.tone === 'error';
const titleOf = (p: NoticePart) => (isHookProblem(p) ? `${hookName(p) ?? 'A hook'} ${QUIET_WORK.hookProblem}` : p.kind === 'hook' ? hookTitle(p.title) : p.title);

/**
 * ticket 146: a run of hook lines as one quiet row: "SessionStart hooks · 3 messages · 1 error", expandable to each one
 * (title and its output). Hook errors are muted here (a hook failing is not the chat failing); a block stays loud.
 */
function HookGroup({ parts, id }: { parts: NoticePart[]; id: string }) {
  const fold = useFold(id, useFoldDefault('notice'));
  const open = fold.open;
  const events = new Set(parts.map(hookEvent));
  const event = events.size === 1 ? [...events][0] : null;
  const problems = parts.filter(isHookProblem);
  const errors = problems.length;
  const names = [...new Set(problems.map((p) => hookName(p)).filter((n): n is string => n !== null))];
  const messages = parts.length - errors;
  const label = `${event ? `${event} hooks` : 'Hooks'}${messages > 0 ? ` · ${plural(messages, 'message', 'messages')}` : ''}${errors ? ` · ${names.length === 1 && errors === 1 ? `${names[0]} ${QUIET_WORK.hookProblem}` : `${plural(errors, 'hook', 'hooks')} ${QUIET_WORK.hookProblem}`}` : ''}`;
  return (
    <div data-notice="hook" data-hook-group={parts.length} className="text-xs text-muted-foreground">
      <button {...fold.buttonProps}
        className={cn(FOLD_HEADER, 'min-h-control-xs text-xs hover:text-foreground')}>
        <FoldChevron open={open} />
        <Webhook aria-hidden className="size-icon-sm shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
      </button>
      {open ? <div {...fold.panelProps} className="ml-6 flex flex-col gap-0.5">{parts.map((p, i) => <NoticeRowImpl key={i} id={`${id}:${i}`} part={p} />)}</div> : null}
    </div>
  );
}

/** ticket 227: the record of a rewind: what it went back to and when, with the other branch one click away. */
function RewindNotice({ part }: { part: NoticePart }) {
  const actions = useActions();
  const other = useIdx((s) => (part.linkSessionId ? s.sessions[part.linkSessionId] : undefined));
  return (
    <div data-notice="rewind" role="separator" aria-label={part.title} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <Rewind aria-hidden className="size-icon-sm shrink-0" />
      <span className="min-w-0 truncate font-medium text-foreground" title={part.title}>{part.title}</span>
      {part.detail ? <span className="shrink-0">· {part.detail}</span> : null}
      {other ? (
        <Button size="xs" variant="ghost-muted" title={part.linkLabel} onClick={() => void actions.openChat(other.projectId, other.id)}>{REWIND.copy.openOther} “{other.title}”</Button>
      ) : null}
    </div>
  );
}

/**
 * ticket 313: a hook of the user's said no. Calm, not an alarm: "Blocked by your hook · 3 times · <message>". Open: who blocked it
 * in plain words, the hook's message once (full text), and a one-click Copy.
 */
function HookBlockNotice({ part, id, repeat }: { part: NoticePart; id: string | undefined; repeat: number }) {
  const block: HookBlock = blockOfNotice(part);
  const fold = useFold(id ?? null, useFoldDefault('notice'));
  const open = fold.open;
  const [copied, setCopied] = useState(false);
  const text = block.message || part.detail || '';
  const copy = () => { void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false)); };
  const first = text.split('\n')[0] ?? '';
  return (
    <div data-notice="hook" data-hook-block data-repeat={repeat > 1 ? repeat : undefined} className="text-xs text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1">
        <button {...fold.buttonProps} className={cn(FOLD_HEADER, 'min-h-control-xs w-auto flex-1 text-xs hover:text-foreground')}>
          <FoldChevron open={open} />
          <Webhook aria-hidden className="size-icon-sm shrink-0" />
          <span className="shrink-0">{HOOK_BLOCK.copy.title}{repeat > 1 ? ` \u00b7 ${HOOK_BLOCK.copy.times(repeat)}` : ''}</span>
          {!open && first ? <span className="min-w-0 truncate opacity-80">{`\u00b7 ${first}`}</span> : null}
        </button>
        {text ? (
          <Button size="xs" variant="ghost-muted" aria-label={HOOK_BLOCK.copy.copy} onClick={copy} onBlur={() => setCopied(false)}>
            {copied ? <Check /> : <Copy />}{copied ? HOOK_BLOCK.copy.copied : HOOK_BLOCK.copy.copy}
          </Button>
        ) : null}
      </div>
      {open ? (
        <div {...fold.panelProps} className="mb-1 ml-6 flex flex-col gap-1">
          <p data-hook-source>{HOOK_BLOCK.copy.source(block.event, block.tool, block.file)}. {HOOK_BLOCK.copy.sourceNote}</p>
          {text ? <pre aria-label={HOOK_BLOCK.copy.messageLabel} className="max-h-composer-max overflow-auto whitespace-pre-wrap rounded-md border border-well-border bg-well p-2 font-mono text-code-inline text-well-foreground">{text}</pre> : null}
        </div>
      ) : null}
    </div>
  );
}

function NoticeRowImpl({ part, group, id, repeat = 1, sessionId }: { part: NoticePart; group?: NoticePart[] | undefined; id?: string | undefined; repeat?: number | undefined; sessionId?: string | undefined }) {
  const detail = noticeDetail(part);
  const fold = useFold(id ?? null, useFoldDefault('notice'), { disabled: !detail });
  const open = fold.open;
  if (group && group.length > 1) return <HookGroup parts={group} id={id ?? `hooks-${group.length}`} />;
  if (part.kind === 'rewind') return <RewindNotice part={part} />;
  if (part.kind === 'limit' && part.limitStatus === 'rejected') return <LimitStoppedRow part={part} sessionId={sessionId} />;
  if (isHookBlockNotice(part)) return <HookBlockNotice part={part} id={id} repeat={repeat} />;
  // ticket 146: a hook that errored is a muted line (details on click); only a hook that blocked is toned.
  const quietHook = part.kind === 'hook' && part.tone === 'error';
  const toned = !quietHook && (part.tone === 'error' || part.tone === 'warning');
  const Icon = toned ? CircleAlert : noticeIcon[part.kind];
  const suffix = noticeSuffix(part);
  // ticket 222: a hook's problem opens to the hook's own message, and says the hook is the user's (their Claude settings).
  const problem = isHookProblem(part);
  return (
    <div data-notice={part.kind} className="text-xs text-muted-foreground">
      <button {...fold.buttonProps} aria-expanded={detail ? open : undefined} disabled={!detail}
        className={cn(FOLD_HEADER, 'min-h-control-xs text-xs enabled:hover:text-foreground')}>
        {detail ? <FoldChevron open={open} /> : <span aria-hidden className="size-icon shrink-0" />}
        <Icon aria-hidden className={cn('size-icon-sm shrink-0', toned && part.tone === 'error' && 'text-error-foreground', toned && part.tone === 'warning' && 'text-warning-foreground')} />
        <span className="min-w-0 truncate">{titleOf(part)}</span>
        {suffix ? <span className="shrink-0">· {suffix}</span> : null}
        {part.kind === 'task_done' && detail && !open ? <span className="min-w-0 truncate opacity-80">· {detail}</span> : null}
      </button>
      {open && problem ? <p data-hook-source className="mb-1 ml-6 text-xs text-muted-foreground">{QUIET_WORK.hookSource}</p> : null}
      {open && detail ? (
        <pre {...fold.panelProps} className="mb-1 ml-6 max-h-composer-max overflow-auto whitespace-pre-wrap rounded-md border border-well-border bg-well p-2 font-mono text-code-inline text-well-foreground">{detail}</pre>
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
