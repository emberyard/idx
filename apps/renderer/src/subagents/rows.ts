import { AGENT_ACTIVITY, DETAILS, SUBAGENT_BOARD } from '#config';
import { agentDurationMs, agentIdentity, agentResultLine, agentState, isLaunchAck } from '../details/agentFacts';
import { agentItemsOf, agentRef } from '../details/useChatItems';
import type { ItemRef } from '../details/itemRef';
import type { Message } from '../host/rpc';
import { buildTimeline } from '../chat/timeline';
import { failedJobs, jobTitle, runningWork } from '../chat/jobs';

export type RowState = keyof typeof SUBAGENT_BOARD.copy.states;
export type RowKind = keyof typeof SUBAGENT_BOARD.copy.kinds;

/** ticket 704: one line of the tree or the board. A snapshot: plain data, no timers. `ref` opens the sub-agent in Details. */
export interface SubagentRow {
  key: string;
  kind: RowKind;
  name: string;
  /** What it was asked, in a few words (empty when the CLI did not say). */
  role: string;
  state: RowState;
  startedAt: number | null;
  /** Set once it ended; a running row's elapsed time is `now - startedAt`. */
  elapsedMs: number | null;
  /** When it ended (null while it runs or when the CLI gave no time). */
  endedAt: number | null;
  lastLine: string | null;
  ref: ItemRef | null;
}

const clip = (s: string): string => (s.length > SUBAGENT_BOARD.lastLineMaxChars ? `${s.slice(0, SUBAGENT_BOARD.lastLineMaxChars - 1).trimEnd()}…` : s);

function stateOf(glyph: ReturnType<typeof agentState>['state']['glyph'], label: string): RowState {
  if (glyph === 'working') return 'running';
  if (glyph === 'error') return 'failed';
  if (glyph === 'idle' && label !== 'Done') return 'stopped';
  return 'done';
}

/**
 * ticket 704: what a chat's CLI reported as sub-agents and background jobs, from the transcript the chat already holds (no model call, no
 * extra read). Sub-agents come from the Agent calls and task events the adapters map (Claude `task_*`, Gemini `invoke_agent`); jobs are the
 * chat's running shells, monitors and workflows and the ones that failed. Running first, then the newest. A CLI that reports none gives [].
 */
export function subagentRows(messages: readonly Message[], working: boolean, now: number): SubagentRow[] {
  const rows: SubagentRow[] = [];
  for (const item of agentItemsOf(buildTimeline(messages, working))) {
    const { type, description } = agentIdentity(item);
    const { state } = agentState(item);
    const s = stateOf(state.glyph, state.label);
    const task = item.task;
    const ms = agentDurationMs(item, now);
    // A failed run says why: its own error, else the CLI's closing line, else the generic result line.
    const failedWhy = s === 'failed' && task && !task.error && task.summary && !isLaunchAck(task.summary) ? task.summary : null;
    const line = failedWhy ?? agentResultLine(item);
    // ticket 1495: a general agent is named by what it does ("Side panel PR 1362 review"), never by the bare word "Agent".
    const generic = type === DETAILS.copy.agentName && description.trim() !== '';
    rows.push({
      key: `agent:${item.call.id}`, kind: 'agent', name: generic ? description : type, role: generic ? '' : description, state: s,
      startedAt: task?.startedAt ?? null, elapsedMs: s === 'running' ? null : ms, endedAt: s === 'running' ? null : task?.endedAt ?? null, lastLine: line ? clip(line) : null, ref: agentRef(item),
    });
  }
  const seen = new Set(rows.map((r) => r.key));
  const agentCalls = new Set(rows.map((r) => r.key.slice('agent:'.length)));
  for (const t of runningWork(messages, working)) {
    if (t.taskType === 'local_agent') {
      // ticket 1495: a running sub-agent with no Agent call in the chat (one resumed after a restart, or whose call is on an older page) is
      // still a sub-agent: listed, so the tree's rows agree with its running count.
      if (t.toolUseId && agentCalls.has(t.toolUseId)) continue;
      const key = `agent:task:${t.taskId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const line = t.summary ?? null;
      rows.push({ key, kind: 'agent', name: (t.purpose ?? t.description).split('\n')[0]!.trim() || DETAILS.copy.agentName, role: '', state: 'running', startedAt: t.startedAt, elapsedMs: null, endedAt: null, lastLine: line ? clip(line) : null, ref: null });
      continue;
    }
    const key = `job:${t.taskId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const line = t.summary ?? t.lastTool ?? null;
    rows.push({ key, kind: 'job', name: jobTitle(t, messages), role: '', state: 'running', startedAt: t.startedAt, elapsedMs: null, endedAt: null, lastLine: line ? clip(line) : null, ref: null });
  }
  for (const t of failedJobs(messages)) {
    const key = `job:${t.taskId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const line = t.error ?? t.summary ?? null;
    rows.push({ key, kind: 'job', name: jobTitle(t, messages), role: '', state: 'failed', startedAt: t.startedAt, elapsedMs: t.durationMs ?? Math.max(0, (t.endedAt ?? t.startedAt) - t.startedAt), endedAt: t.endedAt ?? null, lastLine: line ? clip(line.split('\n').find((l) => l.trim() !== '') ?? line) : null, ref: null });
  }
  const rank = (r: SubagentRow) => (r.state === 'running' ? 0 : r.state === 'failed' ? 1 : 2);
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || b.i - a.i).map((x) => x.r);
}


/** The part of a row that changes the picture at once (never held back by the once-a-minute refresh): which rows exist and in what state. */
export const stateSignature = (rows: readonly SubagentRow[]): string => rows.map((r) => `${r.key}=${r.state}`).join('|');

/** Elapsed time to show: a running row counts up from its start, an ended one keeps its own figure; null when the CLI gave no start. */
export function rowElapsedMs(r: SubagentRow, now: number): number | null {
  if (r.state === 'running') return r.startedAt === null ? null : Math.max(0, now - r.startedAt);
  return r.elapsedMs;
}

/** A cheap look (no timeline build): does the transcript hold any task event or Agent call at all? A chat that never used one costs nothing. */
export function hasSubagentWork(messages: readonly Message[]): boolean {
  const tools: readonly string[] = AGENT_ACTIVITY.subagentTools;
  for (const m of messages) for (const p of m.parts) if (p.type === 'task' || (p.type === 'tool_use' && tools.includes(p.name))) return true;
  return false;
}

/** Running rows, and rows that ended within `recentMs`. A row whose end time nobody reported is old (it is in the transcript, not on the board). */
export function liveRows(rows: readonly SubagentRow[], now: number): SubagentRow[] {
  return rows.filter((r) => r.state === 'running' || (r.endedAt !== null && now - r.endedAt <= SUBAGENT_BOARD.recentMs));
}
