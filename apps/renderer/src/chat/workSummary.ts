import { FOLDS, PERMISSION_ANSWER } from '#config';
import type { ToolCall, WorkEntry } from './timeline';
import { isHookDenied } from './hookBlock';
import { EDIT_TOOLS, stepStatus, str, toolUseError } from './toolSteps';

/** What a closed work row says is inside: tool steps, the ones that failed, the files it edited. */
export interface WorkCounts { steps: number; /** failures nothing later fixed */ failed: number; /** failures a later identical step then passed */ fixed: number; files: number }

/** A call that ran and failed (a call that never ran, the CLI's tool_use_error, is a quiet retry, not a failure). */
/** A step the user stopped, or a permission they denied, is their own act, not a failure; so is a call their own hook blocked (ticket 313). */
const byUser = (output: string | null): boolean => output !== null && (output.trim().startsWith('[Request interrupted') || output.trim() === PERMISSION_ANSWER.denyDefault || output.includes(PERMISSION_ANSWER.denyReasonPrefix));
export const isFailedCall = (call: ToolCall, live: boolean): boolean => stepStatus(call, live) === 'error' && toolUseError(call.output) === null && !byUser(call.output) && !isHookDenied(call);

/** The step's identity for "fixed": the same tool on the same command / file. */
export const callKey = (c: ToolCall): string => `${c.name}|${str(c.input, 'command') ?? str(c.input, 'file_path') ?? str(c.input, 'path') ?? JSON.stringify(c.input ?? null)}`;

export function workCounts(entries: readonly WorkEntry[], live: boolean): WorkCounts {
  let steps = 0; let failed = 0; let fixed = 0;
  const files = new Set<string>();
  const calls = entries.flatMap((e) => (e.kind === 'tool' ? [e.call] : []));
  calls.forEach((call, i) => {
    steps += 1;
    if (isFailedCall(call, live)) {
      const key = callKey(call);
      // Claude then fixed it: a later run of the same step passed.
      if (calls.slice(i + 1).some((c) => callKey(c) === key && c.output !== null && !c.isError)) fixed += 1;
      else failed += 1;
    }
    if (EDIT_TOOLS.includes(call.name)) {
      const path = str(call.input, 'file_path') ?? str(call.input, 'notebook_path');
      if (path) files.add(path);
    }
  });
  return { steps, failed, fixed, files: files.size };
}

/** "3 notes": a thought's paragraphs (blank-line separated), so a closed Thinking row says how long it is. */
export function thinkingNotes(text: string): number {
  return Math.max(1, text.split(/\n\s*\n/).filter((p) => p.trim() !== '').length);
}
export const thinkingLabel = (text: string): string => `Thinking \u00b7 ${FOLDS.copy.notes(thinkingNotes(text))}`;
