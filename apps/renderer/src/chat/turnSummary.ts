import { END_OF_TURN, type EndOfTurnLimits } from '#config';
import { jobTitleFrom } from './jobs';
import type { ChangedFile, TaskPart, ToolCall, WorkEntry } from './timeline';
import { bashTitle, failureReason, firstLine, toolSummary, toolTitle } from './toolSteps';
import { callKey, isFailedCall } from './workSummary';

/** One step that failed: what it was in words, and why (the output's own error line; null when it printed none). */
export interface ProblemStep { id: string; label: string; reason: string | null }
export interface RunningJob { id: string; title: string }

/**
 * ticket 402: what a finished turn leaves, from data the CLI already reported and nothing else: the changed-files report (every line is a
 * file the CLI named, with its own +/-), tool steps that failed (and whether the same step later passed), tasks the SDK says still run.
 * A part with nothing to say is null / empty, and the card leaves it out. No model call and no guess ("next steps" are not here:
 * no CLI reports them without an extra model call; see docs/adapters/usage.md).
 */
export interface TurnSummary {
  files: { count: number; add: number; del: number; shown: ChangedFile[]; messageId: string; diff: boolean } | null;
  /** Failed, then the same step passed on a retry. */
  fixed: ProblemStep[];
  /** Failed and nothing later ran the same step again. */
  failed: ProblemStep[];
  running: RunningJob[];
  /** How busy the turn was, for the threshold. */
  steps: number;
  durationMs: number | null;
}

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** A step in words: a Bash call's description or first line, else "Edit src/a.ts" / "Read x" from the tool's own input. */
export function stepLabel(call: ToolCall): string {
  if (call.name === 'Bash') return clip(bashTitle(call.input).title, END_OF_TURN.labelMaxChars);
  const detail = firstLine(toolSummary(call.name, call.input));
  return clip(detail ? `${toolTitle(call.name, call.input)} ${detail}` : toolTitle(call.name, call.input), END_OF_TURN.labelMaxChars);
}

export interface SummaryInput {
  entries: readonly WorkEntry[];
  /** The turn's own `files_changed` report, if its CLI sent one. */
  files: { messageId: string; files: ChangedFile[]; diff: boolean } | null;
  /** The tasks the SDK linked to this turn's tool calls (any status). */
  tasks: readonly TaskPart[];
  durationMs: number | null;
}

export function summariseTurn({ entries, files, tasks, durationMs }: SummaryInput): TurnSummary | null {
  const calls = entries.flatMap((e) => (e.kind === 'tool' ? [e.call] : []));
  const fixed: ProblemStep[] = []; const failed: ProblemStep[] = [];
  const seenFixed = new Set<string>(); const seenFailed = new Set<string>();
  calls.forEach((call, i) => {
    if (!isFailedCall(call, false)) return;
    const key = callKey(call);
    const step: ProblemStep = { id: call.id, label: stepLabel(call), reason: failureReason(call.output) };
    const retriedOk = calls.slice(i + 1).some((c) => callKey(c) === key && c.output !== null && !c.isError);
    // The same step failing twice is one line, not two.
    if (retriedOk) { if (!seenFixed.has(key)) { seenFixed.add(key); fixed.push(step); } }
    else if (!seenFailed.has(key)) { seenFailed.add(key); failed.push(step); }
  });
  const inputOf = (id: string): unknown => calls.find((c) => c.id === id)?.input;
  const running = tasks.filter((t) => t.status === 'running').map((t) => ({ id: t.taskId, title: jobTitleFrom(t, inputOf) }));
  const fileSummary = files && files.files.length > 0
    ? { count: files.files.length, add: files.files.reduce((n, f) => n + f.add, 0), del: files.files.reduce((n, f) => n + f.del, 0), shown: files.files.slice(0, END_OF_TURN.maxFiles), messageId: files.messageId, diff: files.diff }
    : null;
  if (!fileSummary && fixed.length === 0 && failed.length === 0 && running.length === 0) return null;
  return { files: fileSummary, fixed, failed, running, steps: calls.length, durationMs };
}

/** The card shows for a turn that ran long enough or took enough steps (Settings ▸ General ▸ End-of-turn summary). */
export const summaryDue = (s: TurnSummary, limits: EndOfTurnLimits): boolean =>
  (s.durationMs !== null && s.durationMs >= limits.minDurationMs) || s.steps >= limits.minSteps;
