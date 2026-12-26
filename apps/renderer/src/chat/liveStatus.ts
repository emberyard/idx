import { AGENT_ACTIVITY, LIVE_STATUS, type DetailLevelId } from '#config';
import type { Activity, LiveUsage, Message, Permission, SessionStatus } from '../host/rpc';
import { formatDuration, formatTokens } from '../lib/format';
import { plainMcpStep } from '@idx/protocol/job-failure';
import { toolSummary } from './tools';
import { bashHeadline } from './toolSteps';
import { agentFailedCount, agentResultLine } from '../details/agentFacts';
import { runningWorkCount } from './jobs';
import { chatTasks, type TaskPart, type TimelineItem, type ToolCall } from './timeline';

/**
 * ticket 347: what the chat is doing RIGHT NOW, in one line, from the chat's own state (the status, the timeline the person is reading,
 * the tasks, the connection). Null means nothing is happening: the line is simply not there. It never keeps a clock of its own that
 * could outlive the work: when the state says idle, there is no status.
 */
/** ticket 660: a tool approval, as opposed to a question, a plan or a form. */
export const isToolApproval = (p: Pick<Permission, 'tool' | 'isQuestion' | 'elicitation'>): boolean =>
  p.elicitation === undefined && p.isQuestion !== true && p.tool !== 'AskUserQuestion' && p.tool !== 'ExitPlanMode';

export type LiveKind =
  | 'sent' | 'thinking' | 'tool' | 'writing' | 'agents' | 'working' | 'waiting-you' | 'retrying' | 'compacting' | 'background' | 'reconnecting' | 'stopped';

export interface LiveStatusInput {
  status: SessionStatus;
  /** The host connection ('open' = the app is talking to its host). */
  connection: 'connecting' | 'open' | 'closed';
  items: readonly TimelineItem[];
  messages: readonly Message[];
  activity: Activity | undefined;
  /** ticket 404: tokens the CLI has reported so far for this turn (absent = it reported none). */
  usage?: LiveUsage | undefined;
  /** Cards waiting for the person (approvals, questions). */
  pending: number;
  /** ticket 755: the chat waits on you by the Needs you rule (store/needsYou.ts). Left out (tests) = read from the status. */
  waiting?: boolean | undefined;
  /** ticket 660: one of them is a tool approval (not a question, plan or form). The thread line does not say so; the header word does. */
  approval?: boolean | undefined;
  /** Sends in flight (the message has left the box, the host has not confirmed it). */
  sending: number;
  /** When the host last said anything about this chat (undefined = not since this window opened). */
  lastSignalAt: number | undefined;
  now: number;
}

export interface LiveStatus {
  kind: LiveKind;
  /** "Working", "Waiting for 3 agents", "Sent · waiting for the model". */
  label: string;
  /** The named step: "Bash npm test" (tool name and its one-line summary). */
  step?: string | undefined;
  /** ticket 394: the step is already a sentence (Claude's description of a command): the line says it alone, without the leading "Working". */
  sentence?: boolean | undefined;
  /** The step's name without its summary (Detail level Summary). */
  stepShort?: string | undefined;
  /** ticket 2047: the shell command that runs: its name (the agent's words, else its first line) and the whole text. */
  command?: { name: string; described: boolean; text: string } | undefined;
  /** When this step began; the line shows the time since. */
  since: number | null;
  /** Kept off the status line. Context, when shown, is the meter's own sentence. */
  usage?: string | undefined;
  /** "2 messages queued" and other quiet extras. */
  extra: string[];
  /** The agent is working (Stop makes sense); false for a wait on the person and for background tasks. */
  stoppable: boolean;
  /** Ms since the host last said anything; null when unknown. */
  quietMs: number | null;
  /** ticket 839: what the CLI itself said about this quiet turn ("Still waiting on Gemini. It retries quietly…"), until its next output. */
  note?: string | undefined;
}

const isAgentName = (name: string): boolean => (AGENT_ACTIVITY.subagentTools as readonly string[]).includes(name);

/** The running steps of the live turn: tool calls that have started and not returned. */
function runningCalls(items: readonly TimelineItem[]): ToolCall[] {
  const out: ToolCall[] = [];
  for (const it of items) {
    if (it.kind !== 'work' || !it.live) continue;
    for (const e of it.entries) if (e.kind === 'tool' && e.call.output === null && !isAgentName(e.call.name)) out.push(e.call);
  }
  return out;
}

const liveAgents = (items: readonly TimelineItem[]) => items.filter((i): i is Extract<TimelineItem, { kind: 'agent' }> => i.kind === 'agent' && i.live);

/** Is the last thing in the thread the person's own message (nothing from the agent after it yet)? */
function lastIsPrompt(items: readonly TimelineItem[]): boolean {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === 'user') return it.queued !== true;
    if (it.kind === 'synced' || (it.kind === 'work' && it.entries.length === 0)) continue;
    return false;
  }
  return false;
}

const lastPromptAt = (messages: readonly Message[]): number | null => {
  for (let i = messages.length - 1; i >= 0; i--) { const m = messages[i]!; if (m.role === 'user' && !m.queued && !m.parts.some((p) => p.type === 'tool_result')) return m.ts; }
  return null;
};

export function runningTasks(messages: readonly Message[]): TaskPart[] {
  const seen = new Set<string>();
  const out: TaskPart[] = [];
  for (const t of chatTasks(messages)) {
    if (seen.has(t.taskId)) continue;
    seen.add(t.taskId);
    if (t.status === 'running') out.push(t);
  }
  return out;
}

/** ticket 404: the CLI's own running figures as words; undefined when it reported nothing (no 0, no guess). */
export function liveUsageText(u: LiveUsage | undefined): string | undefined {
  if (!u) return undefined;
  const parts = [
    u.inputTokens !== undefined && u.inputTokens > 0 ? LIVE_STATUS.copy.liveIn(formatTokens(u.inputTokens)) : undefined,
    u.outputTokens !== undefined && u.outputTokens > 0 ? LIVE_STATUS.copy.liveOut(formatTokens(u.outputTokens)) : undefined,
  ].filter((p): p is string => p !== undefined);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function liveStatus(i: LiveStatusInput): LiveStatus | null {
  const s = liveStatusBase(i);
  // Token counts stay off this line. Context, when shown, is the meter's own words.
  // ticket 1656: with a tool open, "has not reported a step; it may still be thinking" would be wrong: the command is running. The note is for a silent agent only.
  const note = s !== null && s.stoppable && s.kind !== 'tool' && i.activity?.kind === 'note' ? i.activity.text : undefined;
  return s === null ? s : { ...s, ...(note === undefined ? {} : { note }) };
}

function liveStatusBase(i: LiveStatusInput): LiveStatus | null {
  const working = i.status === 'working';
  // ticket 839: queued messages are not counted here: each sits right above this line with its own state ("Queued · …"), so a count repeated it.
  const extra: string[] = [];
  const quietMs = i.lastSignalAt !== undefined ? Math.max(0, i.now - i.lastSignalAt) : null;
  // ticket 394: with the turn waiting on one step, say how many jobs it left running behind it.
  const behind = i.status === 'working' ? runningWorkCount(i.messages, true) : 0;
  if (behind > 0) extra.push(LIVE_STATUS.copy.alsoRunning(behind));
  const base = { extra, quietMs, since: null as number | null, stoppable: true };

  const waits = i.waiting ?? i.status === 'needs_you';
  if ((working || waits) && i.connection === 'closed') {
    return { ...base, kind: 'reconnecting', label: LIVE_STATUS.copy.reconnecting, step: LIVE_STATUS.copy.reconnectingDetail, stoppable: false, quietMs: null };
  }
  if (waits || (i.pending > 0 && working)) {
    return { ...base, kind: 'waiting-you', label: LIVE_STATUS.copy.waitingYou, stoppable: false, quietMs: null, since: i.lastSignalAt ?? null };
  }
  if (i.status === 'error') {
    const tasks = runningTasks(i.messages);
    // A failed run is not working. A task that is still running keeps the working line.
    if (tasks.length > 0) return { ...base, kind: 'working', label: LIVE_STATUS.copy.stillWorking, stoppable: false, quietMs: null };
    return { ...base, kind: 'stopped', label: LIVE_STATUS.copy.stoppedWaiting, stoppable: false, quietMs: null };
  }
  if (working) {
    if (i.activity?.kind === 'retry') return { ...base, kind: 'retrying', label: LIVE_STATUS.copy.retrying(i.activity.attempt, i.activity.maxRetries), step: i.activity.error ? i.activity.error.replaceAll('_', ' ') : undefined, since: i.lastSignalAt ?? lastPromptAt(i.messages) };
    if (i.activity?.kind === 'compacting') return { ...base, kind: 'compacting', label: LIVE_STATUS.copy.compacting, since: i.lastSignalAt ?? lastPromptAt(i.messages) };
    const calls = runningCalls(i.items);
    if (calls.length > 0) {
      const call = [...calls].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)).at(-1)!;
      // ticket 394: a command Claude described reads as that sentence ("Encoding proxies"), not as the shell line.
      const description = call.name === 'Bash' && typeof (call.input as { description?: unknown } | null)?.description === 'string' ? ((call.input as { description: string }).description).trim() : '';
      const short = call.name === 'Bash' ? (call.input as { short?: unknown } | null)?.short : undefined;
      const named = description || (typeof short === 'string' ? short : '');
      const text = call.name === 'Bash' && typeof (call.input as { command?: unknown } | null)?.command === 'string' ? (call.input as { command: string }).command : '';
      const command = text === '' ? undefined : { name: named || bashHeadline(call.input), described: named !== '', text };
      if (description) return { ...base, command, kind: 'tool', label: LIVE_STATUS.copy.working, step: description, stepShort: description, sentence: true, since: call.startedAt ?? null };
      // ticket 1656: a running shell command is named by its own row above, so the line says only that a command runs, and for how long. The raw command is never printed a second time.
      // ticket 1906: an agent whose commands often carry no description (OpenCode) hands over a short form: with the steps folded nothing else says what runs.
      if (call.name === 'Bash') return { ...base, command, kind: 'tool', label: typeof short === 'string' && short !== '' ? LIVE_STATUS.copy.runningNamed(short) : LIVE_STATUS.copy.runningCommand, since: call.startedAt ?? null };
      const detail = toolSummary(call.name, call.input).trim();
      return { ...base, kind: 'tool', label: LIVE_STATUS.copy.working, step: plainMcpStep(call.name) ?? (detail ? `${call.name} ${detail}` : call.name), stepShort: plainMcpStep(call.name) ?? call.name, since: call.startedAt ?? null };
    }
    const agents = liveAgents(i.items);
    if (agents.length > 0) {
      const started = agents.map((a) => a.call.startedAt ?? a.task?.startedAt).filter((x): x is number => x !== undefined);
      // ticket 518: one worker says what it is doing now; several say how many steps failed. Nothing needs opening.
      const failedSteps = agents.reduce((n, a) => n + agentFailedCount(a), 0);
      const step = agents.length === 1 ? agentResultLine(agents[0]!) ?? undefined : undefined;
      const more = failedSteps > 0 ? [LIVE_STATUS.copy.workersFailed(failedSteps)] : [];
      return { ...base, extra: [...extra, ...more], kind: 'agents', label: LIVE_STATUS.copy.working, ...(step ? { step } : {}), since: started.length > 0 ? Math.min(...started) : null };
    }
    if (i.sending > 0 || lastIsPrompt(i.items)) return { ...base, kind: 'sent', label: LIVE_STATUS.copy.sent, since: lastPromptAt(i.messages) };
    const work = i.items.findLast((x) => x.kind === 'work' && x.live);
    // A queued follow-up is appended after the live reply, so it is not the row that says whether the reply is still being written.
    const last = i.items.findLast((x) => !(x.kind === 'user' && x.queued));
    if (last?.kind === 'text' && last.streaming) return { ...base, kind: 'writing', label: LIVE_STATUS.copy.writing, since: i.lastSignalAt ?? lastPromptAt(i.messages) };
    if (work?.kind === 'work' && work.entries.at(-1)?.kind === 'thinking') return { ...base, kind: 'thinking', label: LIVE_STATUS.copy.thinking, since: work.startedAt ?? i.lastSignalAt ?? null };
    // ticket 1605: a live turn ALWAYS has a clock: the work row's start, else when the person's message went in, else the last word from the host.
    return { ...base, kind: 'working', label: LIVE_STATUS.copy.working, since: work?.kind === 'work' ? work.startedAt : lastPromptAt(i.messages) ?? i.lastSignalAt ?? null };
  }
  // Not working: a send in flight is still "sent"; otherwise only background tasks keep the line.
  if (i.sending > 0) return { ...base, kind: 'sent', label: LIVE_STATUS.copy.sent, since: lastPromptAt(i.messages) };
  const tasks = runningTasks(i.messages);
  if (tasks.length > 0) {
    return { ...base, kind: 'background', label: LIVE_STATUS.copy.background(tasks.length), step: tasks.length === 1 ? (tasks[0]!.purpose ?? tasks[0]!.description) : undefined, since: Math.min(...tasks.map((t) => t.startedAt)), stoppable: false, quietMs: null };
  }
  return null;
}

/** "Working · Bash npm test · 42 s" as one plain string (the screen-reader text leaves the clock out). */
export function liveStatusText(s: LiveStatus, level: DetailLevelId, now: number, withClock = true): string {
  const step = level === 'summary' ? s.stepShort ?? s.step : s.step;
  const parts: string[] = s.sentence && step ? [] : [s.label];
  if (step) parts.push(step);
  if (withClock && s.since !== null) parts.push(formatDuration(Math.max(0, now - s.since)));
  parts.push(...s.extra);
  return parts.join(' · ');
}

/** Where the line sits on the quiet scale: nothing to say, "last output Ns ago", or the plain no-output hint. */
export function quietLevel(s: LiveStatus): 'none' | 'age' | 'quiet' {
  // ticket 1656: an open tool is running work, not a silent agent: the line keeps its running words and clock, never "No activity for ...".
  if (!s.stoppable || s.quietMs === null || s.kind === 'tool') return 'none';
  if (s.quietMs >= LIVE_STATUS.quietHintMs) return 'quiet';
  return s.quietMs >= LIVE_STATUS.signalAfterMs ? 'age' : 'none';
}

/**
 * ticket 689: what a message queued with Send is waiting for, from the same live step list the status line reads. Claude reads such a message
 * only when the running tool calls finish, so a long shell command or a sub-agent in the foreground holds it. `step` is null when nothing
 * like that runs (Claude is thinking or writing: the message is read within moments).
 */
export interface QueueWait {
  /** The running step that holds the message: Claude's description of a command, or "Bash npm test", or "Waiting for 2 agents". */
  step: string | null;
  /** When that step began. */
  since: number | null;
  /** Sub-agents of this turn still working, and background jobs running beside it. */
  agents: number;
  background: number;
  /** Steps the live turn has run so far, and when the turn began. */
  steps: number;
  turnSince: number | null;
}

export function queueWait(items: readonly TimelineItem[], messages: readonly Message[]): QueueWait {
  const work = items.filter((x): x is Extract<TimelineItem, { kind: 'work' }> => x.kind === 'work' && x.live);
  const steps = work.reduce((n, w) => n + w.entries.filter((e) => e.kind === 'tool').length, 0);
  const turnSince = work.length > 0 ? Math.min(...work.map((w) => w.startedAt)) : null;
  const agents = liveAgents(items).length;
  const background = runningTasks(messages).filter((t) => t.background && t.taskType !== 'local_agent').length; // sub-agents are counted above
  const base = { agents, background, steps, turnSince };
  const calls = runningCalls(items);
  if (calls.length > 0) {
    const call = [...calls].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)).at(-1)!;
    const description = call.name === 'Bash' && typeof (call.input as { description?: unknown } | null)?.description === 'string' ? ((call.input as { description: string }).description).trim() : '';
    const detail = call.name === 'Bash' ? bashHeadline(call.input) : toolSummary(call.name, call.input).trim();
    return { ...base, step: description || plainMcpStep(call.name) || (detail ? `${call.name} ${detail}` : call.name), since: call.startedAt ?? null };
  }
  const fg = liveAgents(items).filter((a) => a.call.output === null);
  if (fg.length > 0) {
    const started = fg.map((a) => a.call.startedAt ?? a.task?.startedAt).filter((x): x is number => x !== undefined);
    return { ...base, step: LIVE_STATUS.copy.agents(fg.length), since: started.length > 0 ? Math.min(...started) : null };
  }
  return { ...base, step: null, since: null };
}

/** ticket 689: a queued message that only asks how it is going ("status and eta??", "progress?", "where is your time being spent?"). */
export function isStatusQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.length === 0 || t.length > LIVE_STATUS.statusQuestion.maxChars) return false;
  return LIVE_STATUS.statusQuestion.patterns.some((p) => p.test(t));
}
