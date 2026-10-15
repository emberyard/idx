import { FOLDS } from '#config';
import type { ToolCall, WorkEntry } from './timeline';
import { EDIT_TOOLS, stepStatus, str, toolUseError } from './toolSteps';

/** What a closed work row says is inside: tool steps, the ones that failed, the files it edited. */
export interface WorkCounts { steps: number; failed: number; files: number }

/** A call that ran and failed (a call that never ran, the CLI's tool_use_error, is a quiet retry, not a failure). */
export const isFailedCall = (call: ToolCall, live: boolean): boolean => stepStatus(call, live) === 'error' && toolUseError(call.output) === null;

export function workCounts(entries: readonly WorkEntry[], live: boolean): WorkCounts {
  let steps = 0; let failed = 0;
  const files = new Set<string>();
  for (const e of entries) {
    if (e.kind !== 'tool') continue;
    steps += 1;
    if (isFailedCall(e.call, live)) failed += 1;
    if (EDIT_TOOLS.includes(e.call.name)) {
      const path = str(e.call.input, 'file_path') ?? str(e.call.input, 'notebook_path');
      if (path) files.add(path);
    }
  }
  return { steps, failed, files: files.size };
}

/** "3 notes": a thought's paragraphs (blank-line separated), so a closed Thinking row says how long it is. */
export function thinkingNotes(text: string): number {
  return Math.max(1, text.split(/\n\s*\n/).filter((p) => p.trim() !== '').length);
}
export const thinkingLabel = (text: string): string => `Thinking \u00b7 ${FOLDS.copy.notes(thinkingNotes(text))}`;
