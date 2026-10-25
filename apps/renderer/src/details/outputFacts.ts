import { DETAILS, RENDERER } from '#config';
import { bashExit, bashOutput, collapseRepeats, str } from '../chat/toolSteps';
import type { ToolCall } from '../chat/timeline';

/**
 * ticket 261: what the thread chip and the output viewer know about a tool result. Pure functions over the stored text; nothing here
 * calls a model or reads a file.
 */

/** A line that says something failed. Plain words first, then the usual runner marks. */
const FAILING = /\b\w*(Error|Exception)\b|\b(error|errors|failed|failure|failing|exception|panic|fatal|traceback|assertion|denied|refused|cannot|can't|not found|timed out|timeout)\b|^\s*(FAIL|ERR!?|E)\b|✗|✘|\bnot ok\b|\bexit (code|status) [1-9]/i;
/** A stack-frame line from the usual runtimes (Node, Python, Java, Rust, Go, Swift). */
const FRAME = /^\s+at\s+\S|^\s+File ".*", line \d+|^\s+\d+:\s+0x[0-9a-f]+|^\s+\d+:\s+\S+\s*$|^\s+\S+\.go:\d+|^\s+(in|from)\s+\S+.*:\d+|^\s*#\d+\s+0x[0-9a-f]+|^\s+\S+\(\S*\.swift:\d+\)/;

export const isFailingLine = (line: string): boolean => FAILING.test(line) && !isStackFrame(line);
export const isStackFrame = (line: string): boolean => FRAME.test(line);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const SKIP = DETAILS.failingLineSkip.map((src) => new RegExp(src, 'i'));
const restatesExit = (line: string): boolean => SKIP.some((re) => re.test(line));

/**
 * The first line that says why something failed, trimmed and cut for a chip; null when none does. ticket 405: a bare "Exit code 1", an npm
 * wrapper line or a runner banner/tally never wins over a real error line; one of them is returned only when nothing else says why.
 */
export function firstFailingLine(text: string | null | undefined): string | null {
  let fallback: string | null = null;
  for (const raw of (text ?? '').split('\n')) {
    if (!isFailingLine(raw)) continue;
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (!restatesExit(line)) return clip(line, DETAILS.failingLineMaxChars);
    fallback ??= clip(line, DETAILS.failingLineMaxChars);
  }
  return fallback;
}

export interface OutputFacts { lines: number; chars: number; exit: number | null; failing: string | null; failed: boolean }

/** The text a tool step shows as its output (Bash without the exit-code line). */
export function outputText(call: ToolCall): string {
  if (call.output === null) return call.partial ?? ''; // ticket 357: a `!` command still running shows what it has printed
  return call.name === 'Bash' ? bashOutput(call.output) : call.output;
}

export function outputFacts(call: ToolCall): OutputFacts {
  const text = outputText(call);
  const failed = call.isError || (call.name === 'Bash' && (bashExit(call.output, call.isError) ?? 0) !== 0);
  return {
    lines: text === '' ? 0 : text.replace(/\n$/, '').split('\n').length,
    chars: text.length,
    exit: call.name === 'Bash' ? bashExit(call.output, call.isError) : null,
    failing: failed ? firstFailingLine(text) ?? firstFailingLine(call.output) : null,
    failed,
  };
}

/** Does this result earn a chip: past the inline preview, or failed with something to read. */
export function isLongOutput(call: ToolCall): boolean {
  const text = outputText(call);
  if (text.trim() === '') return false;
  return text.split('\n').length > RENDERER.toolOutputPreviewLines || text.length > RENDERER.toolOutputPreviewChars;
}

export interface OutLine { no: number; text: string }
export type OutRow = { kind: 'line'; line: OutLine } | { kind: 'frames'; lines: OutLine[] };

/** Numbered lines of an output (repeats of one line fold into "× N", the same as the thread), capped at the viewer's size. */
export function numberLines(raw: string): { lines: OutLine[]; omittedChars: number } {
  const collapsed = collapseRepeats(raw);
  const cut = collapsed.length > DETAILS.outputMaxChars;
  const text = cut ? collapsed.slice(0, DETAILS.outputMaxChars) : collapsed;
  const parts = text.replace(/\n$/, '').split('\n');
  return { lines: parts.map((t, i) => ({ no: i + 1, text: t })), omittedChars: cut ? collapsed.length - DETAILS.outputMaxChars : 0 };
}

/** Lines the viewer shows for the current controls. Errors only keeps failing lines and the frames right after them. */
export function selectLines(lines: readonly OutLine[], query: string, errorsOnly: boolean): OutLine[] {
  const q = query.trim().toLowerCase();
  if (!q && !errorsOnly) return lines as OutLine[];
  const out: OutLine[] = [];
  let after = false;
  for (const l of lines) {
    const bad = isFailingLine(l.text);
    const keepErr = errorsOnly && (bad || (after && isStackFrame(l.text)));
    after = bad || (after && isStackFrame(l.text));
    if (errorsOnly && !keepErr) continue;
    if (q && !l.text.toLowerCase().includes(q)) continue;
    out.push(l);
  }
  return out;
}

/** Fold runs of stack frames (at least `DETAILS.outputFrameFoldMin`) into one row. Used only when nothing filters the text. */
export function foldFrames(lines: readonly OutLine[]): OutRow[] {
  const rows: OutRow[] = [];
  let run: OutLine[] = [];
  const flush = () => {
    if (run.length >= DETAILS.outputFrameFoldMin) rows.push({ kind: 'frames', lines: run });
    else for (const l of run) rows.push({ kind: 'line', line: l });
    run = [];
  };
  for (const l of lines) {
    if (isStackFrame(l.text)) run.push(l);
    else { flush(); rows.push({ kind: 'line', line: l }); }
  }
  flush();
  return rows;
}

/** A short file name for "Save a copy": the tool and what it worked on. */
export function saveName(call: ToolCall): string {
  const what = str(call.input, 'command') ?? str(call.input, 'pattern') ?? str(call.input, 'file_path') ?? str(call.input, 'url') ?? call.name;
  const slug = what.split('\n')[0]!.replace(/[^A-Za-z0-9._]+/g, '-').replace(/^-+|-+$/g, '').slice(0, DETAILS.saveNameMaxChars) || 'output';
  return `${call.name.toLowerCase()}-${slug}.txt`;
}
