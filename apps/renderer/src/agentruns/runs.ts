import { AGENT_RUNS, LIMIT_REACHED } from '#config';
import type { Permission } from '../host/rpc';
import type { TimelineItem } from '../chat/timeline';
import { firstLine, type AgentItem, agentDurationMs, agentIdentity, agentResultLine, agentResultText, agentState, agentStepCount } from '../details/agentFacts';
import { agentRef } from '../details/useChatItems';
import type { ItemRef } from '../details/itemRef';
import { isHookDenied, type HookBlock } from '../chat/hookBlock';
import { replySummary } from '../chat/replySummary';

/** The states a person tells apart. A failed run counts as stopped (red); only the word differs. ticket 1643: a run the person's own rule blocked is `paused`: a quiet note, never red, never an error. */
export type RunState = 'working' | 'needs' | 'stopped' | 'paused' | 'done';

/** Why a run did not finish, from what the chat already holds. */
export type RunReason =
  | { kind: 'rule'; block: HookBlock }
  | { kind: 'limit'; name: string }
  | { kind: 'failed'; text: string | null }
  | { kind: 'stopped' }
  | { kind: 'asks'; what: string };

export interface AgentRun {
  id: string;
  ref: ItemRef;
  item: AgentItem;
  /** What it was asked, in a few words; the agent's type when it had no description. */
  title: string;
  state: RunState;
  /** The state word in the row's own words ("Paused by your own rule", "Failed", "Working"). */
  word: string;
  reason: RunReason | null;
  /** One line: what it does now, why it stopped, or what it asks. */
  line: string | null;
  ms: number | null;
  tokens: number | null;
  steps: number;
}

export interface RunCounts { total: number; working: number; needs: number; stopped: number; paused: number; done: number }

/** The pending request, if any, that one of this run's own steps is waiting on. */
function askOf(item: AgentItem, asks: readonly Permission[]): Permission | null {
  if (asks.length === 0) return null;
  const ids = new Set<string>([item.call.id]);
  for (const e of item.steps) if (e.kind === 'tool') ids.add(e.call.id);
  return asks.find((p) => p.resolvedAs === undefined && p.toolUseId !== undefined && ids.has(p.toolUseId)) ?? null;
}

const askText = (p: Permission): string => p.title ?? p.description ?? p.displayName ?? p.tool;

export function runOf(item: AgentItem, now: number, asks: readonly Permission[] = []): AgentRun {
  const { type, description } = agentIdentity(item);
  const { state, denial, limitStop } = agentState(item);
  const ask = state.glyph === 'working' ? askOf(item, asks) : null;
  const ended = !item.live && item.task?.status !== 'running';
  let runState: RunState;
  let reason: RunReason | null = null;
  let word: string;
  let line: string | null;
  if (ask) {
    runState = 'needs'; word = AGENT_RUNS.states.needs; reason = { kind: 'asks', what: askText(ask) }; line = AGENT_RUNS.asks(askText(ask));
  } else if (!item.live && item.task?.status === 'stopped' && item.task.error === AGENT_RUNS.restartReason) {
    // ticket 1605: cut by an app restart: never Done. A resumed helper is a new running row (the roster drops this one).
    runState = 'stopped'; word = AGENT_RUNS.stoppedByRestart; reason = { kind: 'stopped' }; line = agentResultLine(item);
  } else if (state.glyph === 'working') {
    runState = 'working'; word = AGENT_RUNS.states.working; line = agentResultLine(item) ?? AGENT_RUNS.startingLine;
  } else if (denial || (item.call.isError && isHookDenied(item.call))) {
    runState = 'paused'; word = AGENT_RUNS.pausedByRule;
    const block = denial ?? { event: 'hook', tool: null, file: null, message: '' };
    reason = { kind: 'rule', block };
    const msg = firstLine(block.message);
    line = msg ? AGENT_RUNS.ruleLine(msg) : AGENT_RUNS.pausedByRule;
  } else if (limitStop) {
    runState = 'stopped'; word = AGENT_RUNS.states.stopped; reason = { kind: 'limit', name: limitStop }; line = LIMIT_REACHED.copy.stopped(limitStop);
  } else if (state.glyph === 'error') {
    runState = 'stopped'; word = AGENT_RUNS.states.failed;
    const text = firstLine(item.task?.error) ?? firstLine(item.call.isError ? item.call.output : null);
    reason = { kind: 'failed', text }; line = text ?? agentResultLine(item);
  } else if (state.label === 'Stopped' && ended) {
    runState = 'stopped'; word = AGENT_RUNS.states.stopped; reason = { kind: 'stopped' }; line = agentResultLine(item);
  } else {
    // A background helper's finished reply lives on its row: its first sentence is the line, the whole of it is the result.
    const reply = item.reply?.detail?.trim();
    runState = 'done'; word = AGENT_RUNS.states.done; line = reply ? replySummary(reply) : agentResultLine(item);
  }
  return {
    id: item.call.id, ref: agentRef(item), item, title: description || type, state: runState, word, reason, line,
    ms: agentDurationMs(item, now), tokens: item.task?.tokens ?? null, steps: agentStepCount(item),
  };
}

export const runsOf = (items: readonly AgentItem[], now: number, asks: readonly Permission[] = []): AgentRun[] => items.map((i) => runOf(i, now, asks));

export function runCounts(runs: readonly AgentRun[]): RunCounts {
  const c: RunCounts = { total: runs.length, working: 0, needs: 0, stopped: 0, paused: 0, done: 0 };
  for (const r of runs) c[r.state] += 1;
  return c;
}

/** The text of a finished run (its report), when there is one. */
export const runResult = (r: AgentRun): string | null => (r.state !== 'done' ? null : agentResultText(r.item) ?? (r.item.reply?.detail?.trim() || null));

export const agentItemsIn = (items: readonly TimelineItem[]): AgentItem[] => items.filter((i): i is AgentItem => i.kind === 'agent');

export type RunFilter = 'all' | 'needs' | 'stopped' | 'paused' | 'working' | 'done';
export const RUN_FILTERS: readonly RunFilter[] = ['all', 'needs', 'stopped', 'paused', 'working', 'done'];
export const filterRuns = (runs: readonly AgentRun[], f: RunFilter): AgentRun[] => (f === 'all' ? [...runs] : runs.filter((r) => r.state === f));
