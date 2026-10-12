import { RENDERER, UNITS } from '#config';
import { formatDuration } from '../lib/format';
import type { ToolCall } from './timeline';

/*
 * ticket 64 (parity gap 8): what a tool step says about itself, as pure functions so every tool's wording is unit
 * tested. Input shapes follow Agent SDK 0.3.296 sdk-tools.d.ts; result text is the CLI's tool_result text.
 */

export type StepStatus = 'running' | 'done' | 'error';
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
export const str = (input: unknown, key: string): string | null => {
  const v = obj(input)[key];
  return typeof v === 'string' ? v : null;
};
const num = (input: unknown, key: string): number | null => {
  const v = obj(input)[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

export const EDIT_TOOLS: readonly string[] = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'];
export const SEARCH_TOOLS: readonly string[] = ['Grep', 'Glob'];

/** `mcp__<server>__<tool>` → its parts; null for built-in tools. */
export function mcpName(name: string): { server: string; tool: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? { server: m[1]!, tool: m[2]! } : null;
}

/** The step's heading: the tool name, `server · tool` for MCP, `Agent · Explore` for a subagent. */
export function toolTitle(name: string, input?: unknown): string {
  const mcp = mcpName(name);
  if (mcp) return `${mcp.server} · ${mcp.tool}`;
  if (name === 'Agent' || name === 'Task') {
    const type = str(input, 'subagent_type');
    return type ? `${name} · ${type}` : name;
  }
  if (name === 'ExitPlanMode') return 'Plan';
  if (name === 'AskUserQuestion') return 'Question';
  return name;
}

const questions = (input: unknown): Obj[] => {
  const q = obj(input).questions;
  return Array.isArray(q) ? q.map(obj) : [];
};

/** One line after the title. Paths are shown relative to `root` when inside it. */
export function toolSummary(name: string, input: unknown, rel: (p: string) => string = (p) => p): string {
  const path = str(input, 'file_path') ?? str(input, 'notebook_path');
  switch (name) {
    case 'Bash': return str(input, 'command') ?? '';
    case 'Read': case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return path ? rel(path) : '';
    case 'Grep': case 'Glob': {
      const pattern = str(input, 'pattern') ?? '';
      const where = str(input, 'path');
      const glob = name === 'Grep' ? str(input, 'glob') ?? str(input, 'type') : null;
      return [pattern, glob ? `in ${glob}` : null, where ? `in ${rel(where)}` : null].filter(Boolean).join(' ');
    }
    case 'WebFetch': return str(input, 'url') ?? '';
    case 'WebSearch': return str(input, 'query') ?? '';
    case 'Agent': case 'Task': return str(input, 'description') ?? '';
    case 'ExitPlanMode': return firstLine(str(input, 'plan') ?? '').replace(/^#+\s*/, '');
    case 'AskUserQuestion': return str(questions(input)[0], 'question') ?? '';
    case 'TodoWrite': {
      const todos = obj(input).todos;
      return Array.isArray(todos) ? `${todos.length} ${todos.length === 1 ? 'item' : 'items'}` : '';
    }
    case 'Skill': return str(input, 'skill') ?? str(input, 'command') ?? '';
    case 'ToolSearch': return str(input, 'query') ?? '';
    default: {
      // MCP and unknown tools: the first short string argument, else compact JSON.
      const first = Object.values(obj(input)).find((v): v is string => typeof v === 'string' && v.length > 0 && !v.includes('\n'));
      return first ?? JSON.stringify(input ?? {}).slice(0, RENDERER.toolSummaryMaxChars);
    }
  }
}

export const firstLine = (s: string): string => s.split('\n').find((l) => l.trim() !== '')?.trim() ?? '';

/** Read: "lines 10–49" from offset/limit, else from the cat -n numbers in the result. */
export function readRange(input: unknown, output: string | null): string | null {
  const offset = num(input, 'offset');
  const limit = num(input, 'limit');
  if (offset !== null || limit !== null) {
    const from = offset ?? 1;
    return limit !== null ? `lines ${from}–${from + limit - 1}` : `from line ${from}`;
  }
  if (!output) return null;
  const nums = output.split('\n').flatMap((l) => { const m = /^\s*(\d+)[\t→]/.exec(l); return m ? [Number(m[1])] : []; });
  if (nums.length === 0) return null;
  const lo = nums[0]!;
  const hi = nums.at(-1)!;
  return lo === hi ? `line ${lo}` : `lines ${lo}–${hi}`;
}

const SINGULAR: Record<string, string> = { files: 'file', lines: 'line', matches: 'match', occurrences: 'occurrence' };

/** Grep/Glob: how many matches the result reports ("Found 3 files", a list, "No files found"). */
export function matchCount(name: string, output: string | null): string | null {
  if (output === null) return null;
  const text = output.trim();
  if (text === '' || /^No (files|matches) found/i.test(text)) return plural(0, name === 'Glob' ? 'file' : 'match');
  const found = /^Found (\d+) (total )?(files?|lines?|matches|occurrences?)/i.exec(text);
  if (found) {
    const n = Number(found[1]);
    const unit = SINGULAR[found[3]!.toLowerCase()] ?? found[3]!.toLowerCase();
    return plural(n, unit);
  }
  const lines = text.split('\n').filter((l) => l.trim() !== '' && !/^\(Results are truncated/.test(l));
  return plural(lines.length, name === 'Glob' ? 'file' : 'match');
}

/** "1 file" · "3 files" · "1 match" · "2 matches". */
export const plural = (n: number, unit: string): string => `${n} ${n === 1 ? unit : /(ch|sh|s|x)$/.test(unit) ? `${unit}es` : `${unit}s`}`;

/** Bash: the exit code. A failed command's result starts "Exit code N"; a successful one exits 0. */
export function bashExit(output: string | null, isError: boolean): number | null {
  if (output === null) return null;
  const m = /^Exit code (\d+)/.exec(output);
  if (m) return Number(m[1]);
  return isError ? null : 0;
}

/** Bash output without the "Exit code N" line (shown as a badge instead) and the CLI's no-output placeholder. */
export function bashOutput(output: string | null): string {
  if (!output) return '';
  return output.replace(/^Exit code \d+\n?/, '').replace(/^\(Bash completed with no output\)$/, '');
}

export function stepStatus(call: ToolCall, live: boolean): StepStatus {
  if (call.output === null) return live ? 'running' : 'done';
  return call.isError ? 'error' : 'done';
}

/** "2.3s" under RENDERER.toolElapsedDecimalBelowMs, else "1m 5s". */
export function formatElapsed(ms: number): string {
  if (ms < RENDERER.toolElapsedDecimalBelowMs) return `${(Math.max(0, ms) / UNITS.secondMs).toFixed(1)}s`;
  return formatDuration(ms);
}

/** Elapsed ms for a step, or null when it is unknown or (still running) too short to be worth showing. */
export function stepElapsed(call: ToolCall, status: StepStatus, now: number): number | null {
  if (call.startedAt === undefined) return null;
  if (status === 'running') {
    const ms = now - call.startedAt;
    return now > 0 && ms >= RENDERER.toolElapsedShownAfterMs ? ms : null;
  }
  return call.endedAt !== undefined ? Math.max(0, call.endedAt - call.startedAt) : null;
}

/** The head of a long text: at most `maxLines` lines and `maxChars` characters, and how much was left out. */
export function previewText(text: string, maxLines: number, maxChars: number): { head: string; hiddenLines: number; cut: boolean } {
  const lines = text.split('\n');
  let head = lines.slice(0, maxLines).join('\n');
  let cut = lines.length > maxLines;
  if (head.length > maxChars) { head = head.slice(0, maxChars); cut = true; }
  const shownLines = head.split('\n').length;
  return { head, hiddenLines: Math.max(0, lines.length - shownLines), cut };
}

export interface KeyValue { key: string; value: string; long: boolean }
/** Tool input as key/value rows: strings as-is, everything else as pretty JSON. */
export function keyValues(input: unknown): KeyValue[] {
  return Object.entries(obj(input)).map(([key, v]) => {
    const value = typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? String(v);
    return { key, value, long: value.includes('\n') || value.length > RENDERER.toolSummaryMaxChars };
  });
}

/** WebSearch: the result's "Links: [{title,url}]" list, if the CLI's text carries one. */
export function searchLinks(output: string | null): { title: string; url: string }[] {
  if (!output) return [];
  const m = /Links:\s*(\[[\s\S]*?\])\s*(\n|$)/.exec(output);
  if (!m) return [];
  try {
    const parsed: unknown = JSON.parse(m[1]!);
    return Array.isArray(parsed)
      ? parsed.flatMap((l) => (typeof obj(l).url === 'string' ? [{ title: str(l, 'title') ?? String(obj(l).url), url: String(obj(l).url) }] : []))
      : [];
  } catch {
    return [];
  }
}

/** The edits an Edit / MultiEdit / Write call makes, as before/after text pairs. */
export function editPairs(name: string, input: unknown): { before: string; after: string }[] {
  if (name === 'Write') return [{ before: '', after: str(input, 'content') ?? '' }];
  if (name === 'Edit') return [{ before: str(input, 'old_string') ?? '', after: str(input, 'new_string') ?? '' }];
  if (name === 'MultiEdit') {
    const edits = obj(input).edits;
    return Array.isArray(edits) ? edits.map((e) => ({ before: str(e, 'old_string') ?? '', after: str(e, 'new_string') ?? '' })) : [];
  }
  if (name === 'NotebookEdit') return [{ before: '', after: str(input, 'new_source') ?? '' }];
  return [];
}

export interface TodoItem { content: string; status: string }
export function todos(input: unknown): TodoItem[] {
  const t = obj(input).todos;
  return Array.isArray(t) ? t.map((x) => ({ content: str(x, 'content') ?? str(x, 'subject') ?? '', status: str(x, 'status') ?? 'pending' })) : [];
}

export interface Question { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }
/** AskUserQuestion input → questions (SDK: 1–4 questions, 2–4 options each; "Other" is added by the UI). */
export function parseQuestions(input: unknown): Question[] {
  return questions(input).map((q) => ({
    question: str(q, 'question') ?? '',
    header: str(q, 'header') ?? '',
    multiSelect: q.multiSelect === true,
    options: (Array.isArray(q.options) ? q.options : []).map((o) => ({ label: str(o, 'label') ?? '', description: str(o, 'description') ?? '' })),
  }));
}
