import { AGENT_ACTIVITY, DETAILS, RENDERER } from '#config';
import { formatTokens, plural } from '../lib/format';
import { taskState } from '../chat/AgentActivity';
import { isLimitText, nameFromText } from '../accounts/limit';
import { parseHookDenial } from '../chat/hookBlock';
import { workCounts } from '../chat/workSummary';
import type { TaskPart, TimelineItem, WorkEntry } from '../chat/timeline';

export type AgentItem = Extract<TimelineItem, { kind: 'agent' }>;

const field = (input: unknown, key: string): string | undefined =>
  input && typeof input === 'object' && typeof (input as Record<string, unknown>)[key] === 'string' ? String((input as Record<string, unknown>)[key]) : undefined;

/** ticket 632: the CLI's built-in type id is not a name; a real custom agent's name stays. */
const GENERIC_TYPES: ReadonlySet<string> = new Set(['general-purpose']);
/** ticket 632: the tool result a background launch returns ("Async agent launched successfully. agentId: …"): an acknowledgement, never a result. */
export const isLaunchAck = (text: string | null | undefined): boolean => /\bagentId\s*:|^\s*async agent launched/i.test(text ?? '');

/** The sub-agent's name (its type), what it was asked in a few words, and the prompt it was given. */
export function agentIdentity(item: AgentItem): { type: string; description: string; prompt: string } {
  const { task, call } = item;
  const type = task?.subagentType ?? field(call.input, 'subagent_type') ?? 'Subagent';
  return {
    type: GENERIC_TYPES.has(type.trim().toLowerCase()) ? DETAILS.copy.agentName : type,
    description: task?.description || field(call.input, 'description') || '',
    prompt: field(call.input, 'prompt') ?? '',
  };
}

const tools = (steps: readonly WorkEntry[]) => steps.filter((e) => e.kind === 'tool').length;

/** Steps the run took: the CLI's count while it reports one, else the tool steps we hold (a run read back from the CLI's record has no task). */
export const agentStepCount = (item: AgentItem): number => item.task?.toolUses ?? tools(item.steps);

/** How long it ran: the task's own figure, else first step start to last step end (read-back runs). */
export function agentDurationMs(item: AgentItem, now: number): number | null {
  const t: TaskPart | null = item.task;
  if (t) return t.status === 'running' ? Math.max(0, now - t.startedAt) : t.durationMs ?? Math.max(0, (t.endedAt ?? t.startedAt) - t.startedAt);
  const calls = item.steps.flatMap((e) => (e.kind === 'tool' ? [e.call] : []));
  const start = Math.min(...calls.flatMap((c) => (c.startedAt === undefined ? [] : [c.startedAt])));
  const end = Math.max(...calls.flatMap((c) => (c.endedAt === undefined ? [] : [c.endedAt])));
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}

/** ticket 518: steps of the worker that failed and nothing later fixed (shown on its chip while it still runs). */
export const agentFailedCount = (item: AgentItem): number => workCounts(item.steps, item.live).failed;

export function agentTokens(item: AgentItem): string | null {
  return item.task?.tokens !== undefined ? `${formatTokens(item.task.tokens)} tokens` : null;
}

const clip = (s: string) => (s.length > DETAILS.resultLineMaxChars ? `${s.slice(0, DETAILS.resultLineMaxChars - 1).trimEnd()}…` : s);
/** The first line of a report that says something (markdown marks and table bars off). */
export function firstLine(text: string | null | undefined): string | null {
  for (const raw of (text ?? '').split('\n')) {
    const line = raw.replace(/^[\s>#*\-|]+/, '').replace(/[*_`|]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (line && !/^[-: ]+$/.test(line)) return clip(line);
  }
  return null;
}

/**
 * The one-line result under a chip, from text the chat already holds (no model call): a failed run says why; a running one says what it is
 * doing now; a finished one gives the first line of its report.
 */
export function agentResultLine(item: AgentItem): string | null {
  const { task, call } = item;
  if (task?.status === 'failed') return firstLine(task.error) ?? firstLine(isLaunchAck(call.output) ? null : call.output) ?? 'Failed';
  if (task?.status === 'running' || (!task && item.live)) {
    if (task?.summary && !isLaunchAck(task.summary)) return clip(task.summary);
    const last = [...item.steps].reverse().find((e) => e.kind === 'tool');
    if (last?.kind === 'tool') return `Using ${last.call.name}`;
    if (task?.lastTool) return `Using ${task.lastTool}`;
    return task?.background === true ? DETAILS.copy.workerRunningBackground : null;
  }
  if (call.isError) return firstLine(call.output) ?? 'Failed';
  return firstLine(isLaunchAck(call.output) ? null : call.output) ?? firstLine(isLaunchAck(task?.summary) ? null : task?.summary) ?? null;
}

/**
 * ticket 639: the agent's full result for the Details panel. A background launch's tool result is only the acknowledgement ("Async agent
 * launched successfully. agentId: …"): then the result is the task's final summary once it finished, else nothing.
 */
export function agentResultText(item: AgentItem): string | null {
  const { task, call } = item;
  if (call.output && !isLaunchAck(call.output)) return call.output;
  if (task && task.status !== 'running' && task.summary && !isLaunchAck(task.summary)) return task.summary;
  return null;
}

/** "14 steps · 1m 27s · 48.2k tokens" pieces for a chip or a header (each only when known). */
export const agentStepsLabel = (n: number): string => plural(n, 'step');

/**
 * Working / Done / Failed / Stopped, or Blocked when a hook of the user's refused the call (ticket 313); work that died on a plan
 * limit is "Stopped" with a manual Resume, not a failure (ticket 314). The denial or the limit name come with it.
 */
export function agentState(item: AgentItem): { state: ReturnType<typeof taskState>; denial: ReturnType<typeof parseHookDenial>; limitStop: string | null } {
  const { task, call } = item;
  const denial = call.isError ? parseHookDenial(call.output) ?? parseHookDenial(task?.error) : null;
  const failedText = task?.status === 'failed' ? task.error ?? call.output : call.isError ? call.output : null;
  const limitStop = denial === null && !item.live && isLimitText(failedText) ? nameFromText(failedText ?? '') : null;
  const state = limitStop ? { glyph: 'idle' as const, label: 'Stopped' } : taskState(task, item.live, call.isError, denial !== null);
  return { state, denial, limitStop };
}

/** How often a header ticks: each second while the run works, slowly once it is over. */
export const agentTickMs = (running: boolean): number => (running ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
