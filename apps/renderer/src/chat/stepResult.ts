import { STEP_ROWS } from '#config';
import { meaningfulSteps } from './commandTitle';

/**
 * ticket 1599: the true result of a command step or a background job, in one place. Three answers, never a tick for "not known".
 *   1. An exit code is known: 0 = passed, anything else = failed.
 *   2. No exit code: an explicit failure marker the app can already see in the captured last lines ("EXIT 1", "exit code 2",
 *      "Command failed", "FAILED") = failed.
 *   3. Otherwise = unknown.
 */
export type StepResult = 'passed' | 'failed' | 'unknown';

export function stepResult(input: { exitCode?: number | null | undefined; text?: string | null | undefined }): StepResult {
  const code = input.exitCode;
  if (code !== null && code !== undefined) return code === 0 ? 'passed' : 'failed';
  const text = input.text ?? '';
  return STEP_ROWS.failureMarkers.some((m) => m.test(text)) ? 'failed' : 'unknown';
}

/** The exit code a failure marker in the text names, when there is one (for "Failed · exit code 1"). */
export function markedExitCode(text: string): number | null {
  const m = /^\s*EXIT\s+(\d+)\s*$/im.exec(text) ?? /\bexit code\s+(\d+)\b/i.exec(text);
  const n = m ? Number(m[1]) : null;
  return n !== null && n !== 0 ? n : null;
}

/** The newest `count` non-empty lines of an output. */
export function lastLines(text: string, count: number = STEP_ROWS.lastLinesCount): string {
  const lines = text.split('\n');
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  return lines.slice(-count).join('\n');
}

/**
 * The first words of a command, as quiet secondary text. A shell variable, a redirect, a flag list or a path-only line is left out: the hint
 * must never be the title and never be long. Empty when nothing plain can be said.
 */
export function commandHint(command: string): string {
  // ticket 1656: setup in front (`cd X &&`, `export`, `sudo`, variable assignments) is not the command: the hint names the first step that does something.
  const first = meaningfulSteps(command)[0] ?? [];
  const words: string[] = [];
  for (const w of first) {
    if (w === '' || w.includes('$') || w.startsWith('-') || /^[|&;<>]/.test(w) || w.includes('=')) { if (words.length > 0) break; else continue; }
    words.push(w);
    if (words.length === 2) break;
  }
  const hint = words.join(' ');
  return hint.length > STEP_ROWS.commandHintMax ? `${hint.slice(0, STEP_ROWS.commandHintMax - 1)}…` : hint;
}

const LAST_OUTPUT = 'Last output: ';

/**
 * ticket 1599: the captured last lines inside a job-end notice's text. The host writes "<its note> Last output: a / b / c"; the CLI's own note
 * for a finished command ("Background command "x" completed (exit code 0)") carries no output. The boilerplate note is never a "last line".
 */
export function jobTail(detail: string, boilerplate: string): string {
  const at = detail.indexOf(LAST_OUTPUT);
  if (at >= 0) return detail.slice(at + LAST_OUTPUT.length).split(' / ').join('\n');
  const rest = detail.replace(boilerplate, '').trim();
  if (rest === '' || (!rest.includes('\n') && /^Background (?:command|task|shell|agent|workflow) "/.test(rest) && rest.length < 200)) return '';
  return rest;
}
