/**
 * IDX-1627: who must act when a background job fails. One pure decision, read by the host (what raises Needs you) and by every test;
 * no surface decides this on its own.
 *
 * Needs you means the person must act. A failed job asks for the person ONLY when nobody else will handle it: the owning chat is idle
 * (no turn running, no helper running) AND the agent did not pick the result up. Otherwise the job row carries a quiet "Failed" mark.
 * A job the app's own restart ended is "Stopped by restart": quiet, never Failed.
 *
 * How each CLI learns that a background job ended (the facts `agentTookIt` stands for):
 *  - Claude Code, `run_in_background` shells and monitors: the CLI queues a `<task-notification>` for the model itself. Mid-turn it is read at
 *    the next tool boundary; on an idle chat the CLI wakes the agent with a turn of its own. So the result is taken when a turn is running or
 *    a turn of the agent's own starts after the end (the host waits `JOB_FAILURE.deliveryWaitMs` for that turn).
 *  - A command the agent detached with `&` / `nohup` (any CLI): IDX watches the pid; the agent is never told and the exit code is never
 *    known, so it reads "Ended", never "Failed", and never asks for the person.
 *  - Gemini, Grok, Cursor, Antigravity: no task events are mapped, so they only ever have detached jobs (above).
 */
import { mcpWords } from './approvals.js';
import { JOB_FAILURE, PLAIN_TOOLS } from './config.js';

export type JobFailureVerdict = 'needs_you' | 'quiet' | 'stopped_by_restart';

export interface JobFailureFacts {
  /** The job ended because the app or the host restarted or was killed (its chat's CLI went down with it). */
  endedByRestart: boolean;
  /** A turn of the owning chat is running (the agent reads the result at its next tool boundary). */
  chatWorking: boolean;
  /** A helper (sub-agent or worker) of the owning chat is running. A job a helper started belongs to that chat for this rule. */
  helperRunning: boolean;
  /** The agent's own turn started after the job ended (its CLI woke it with the result). */
  agentTookIt: boolean;
  /** The job's failure is a known exit: false for a detached job (exit code never known). */
  exitKnown: boolean;
}

export function judgeJobFailure(f: JobFailureFacts): JobFailureVerdict {
  if (f.endedByRestart) return 'stopped_by_restart';
  if (!f.exitKnown) return 'quiet';
  if (f.chatWorking || f.helperRunning || f.agentTookIt) return 'quiet';
  return 'needs_you';
}

/** The words the SDK or the host write on a task a restart ended. */
export function endedByRestartText(error: string | undefined, restartWords: readonly string[]): boolean {
  if (!error) return false;
  return restartWords.some((w) => error.includes(w));
}

/**
 * A tool step in plain words for a row (never `mcp__server__tool`, never its arguments). The app's own tools use `PLAIN_TOOLS.idx`;
 * another server's tool reads "Using <server> tool". Returns null for a tool that is not an MCP tool (its own title applies).
 */
export function plainMcpStep(name: string): string | null {
  const m = /^mcp__(.+?)__(.*)$/.exec(name.trim()) ?? /^mcp_([a-z0-9-]+?)_(.+)$/i.exec(name.trim());
  if (!m) return null;
  const server = m[1]!;
  const tool = m[2]!;
  if (server === PLAIN_TOOLS.ownServer) return PLAIN_TOOLS.idx[tool] ?? PLAIN_TOOLS.idx[tool.replace(/^idx_/, '')] ?? PLAIN_TOOLS.other(server);
  return server ? PLAIN_TOOLS.other(server.replace(/[_-]+/g, ' ')) : PLAIN_TOOLS.unknownServer;
}

/**
 * ticket 2006: the same words for a record of what was allowed, where the action must show: another server's tool also says which action
 * ("Using github tool: delete repo"), so two different requests never read the same. Null for a tool that is not an MCP tool.
 */
export function plainMcpRecord(name: string): string | null {
  const step = plainMcpStep(name);
  const m = /^mcp__(.+?)__(.*)$/.exec(name.trim()) ?? /^mcp_([a-z0-9-]+?)_(.+)$/i.exec(name.trim());
  if (step === null || !m) return step;
  const own = m[1] === PLAIN_TOOLS.ownServer && step !== PLAIN_TOOLS.other(PLAIN_TOOLS.ownServer);
  const action = mcpWords(m[2]!).join(' ');
  return own || !action ? step : `${step}: ${action}`;
}

export const jobFailureLine = (name: string): string => JOB_FAILURE.line(name);
