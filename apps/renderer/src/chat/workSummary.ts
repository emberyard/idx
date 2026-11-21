import { FOLDS, PERMISSION_ANSWER, WORK_ROW } from '#config';
import type { ToolCall, WorkEntry } from './timeline';
import { isHookDenied } from './hookBlock';
import { diffCounts } from '../panel/diff';
import { editLines } from './ToolStep';
import { EDIT_TOOLS, SEARCH_TOOLS, stepStatus, str, toolUseError } from './toolSteps';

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

/** What a turn did, by verb, for the closed work line: files read, commands run, files edited, searches, pages, agents, the rest. */
export interface WorkVerbs { read: number; ran: number; edited: number; searched: number; web: number; agents: number; other: number; /** Files the turn changed by other means too (the CLI's own count); said instead of `edited` when larger. */ changed?: number }

const READ_TOOLS: readonly string[] = ['Read', 'NotebookRead', 'LS'];
const RUN_TOOLS: readonly string[] = ['Bash', 'BashOutput'];
const WEB_TOOLS: readonly string[] = ['WebFetch', 'WebSearch'];
const AGENT_TOOLS: readonly string[] = ['Agent', 'Task'];

export function workVerbs(entries: readonly WorkEntry[]): WorkVerbs {
  const read = new Set<string>(); const edited = new Set<string>();
  const v: WorkVerbs = { read: 0, ran: 0, edited: 0, searched: 0, web: 0, agents: 0, other: 0 };
  for (const e of entries) {
    if (e.kind !== 'tool') continue;
    const { name, input } = e.call;
    const path = str(input, 'file_path') ?? str(input, 'notebook_path') ?? str(input, 'path');
    if (READ_TOOLS.includes(name)) read.add(path ?? e.call.id);
    else if (EDIT_TOOLS.includes(name)) edited.add(path ?? e.call.id);
    else if (RUN_TOOLS.includes(name)) v.ran += 1;
    else if (SEARCH_TOOLS.includes(name)) v.searched += 1;
    else if (WEB_TOOLS.includes(name)) v.web += 1;
    else if (AGENT_TOOLS.includes(name)) v.agents += 1;
    else v.other += 1;
  }
  v.read = read.size; v.edited = edited.size;
  return v;
}

/** "Read 3 files · ran 2 commands · edited 2 files": the verbs that happened, in a fixed order, the first word capitalised. */
export function workVerbLine(v: WorkVerbs): string {
  const W = WORK_ROW.verbs;
  const parts = [
    v.read ? W.read(v.read) : '', v.ran ? W.ran(v.ran) : '', (v.changed ?? 0) > v.edited ? W.changed(v.changed!) : v.edited ? W.edited(v.edited) : '', v.searched ? W.searched(v.searched) : '',
    v.web ? W.web(v.web) : '', v.agents ? W.agents(v.agents) : '', v.other ? (v.read + v.ran + v.edited + v.searched + v.web + v.agents > 0 ? W.other(v.other) : W.steps(v.other)) : '',
  ].filter(Boolean);
  const line = parts.join(' · ');
  return line ? line[0]!.toUpperCase() + line.slice(1) : '';
}

/** Lines the turn's edits added and removed (the same per-edit diff as each step's +N −M); null when an edit is too large to count. */
export function editedLines(entries: readonly WorkEntry[]): { add: number; del: number } | null {
  let add = 0; let del = 0;
  for (const e of entries) {
    if (e.kind !== 'tool' || !EDIT_TOOLS.includes(e.call.name) || e.call.isError) continue;
    const rows = editLines(e.call.name, e.call.input);
    if (!rows) return null;
    const c = diffCounts(rows);
    add += c.add; del += c.del;
  }
  return { add, del };
}
