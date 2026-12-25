import { CLI_BRIDGE, PLAIN_TOOLS, QUIET_WORK, RECALL, RENDERER, UNITS, isRecallTool } from '#config';
import { plainMcpStep } from '@idx/protocol/job-failure';
import { formatDuration, plural } from '../lib/format';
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
  // ticket 920: a chat looking up past chats reads as one plain line, not as a server and a tool id.
  if (isPastChatTool(name)) return RECALL.copy.stepTitle;
  const mcp = mcpName(name);
  // the app's own tools read in plain words (never `idx · idx_chat_wait`).
  if (mcp) return mcp.server === PLAIN_TOOLS.ownServer ? (plainMcpStep(name) ?? `${mcp.server} · ${mcp.tool}`) : `${mcp.server} · ${mcp.tool}`;
  if (name === 'Agent' || name === 'Task') {
    const type = str(input, 'subagent_type');
    return type ? `${name} · ${type}` : name;
  }
  if (name === 'ExitPlanMode') return 'Plan';
  // ticket 243: the checklist tools read as plain words, not tool ids.
  if (name === 'TaskCreate') return 'Add to checklist';
  if (name === 'TaskUpdate') return 'Update checklist';
  if (name === 'TaskList' || name === 'TaskGet') return 'Checklist';
  if (name === 'TodoWrite' || name === 'write_todos') return 'Checklist';
  if (name === 'AskUserQuestion') return 'Question';
  return name;
}

const questions = (input: unknown): Obj[] => {
  const q = obj(input).questions;
  return Array.isArray(q) ? q.map(obj) : [];
};

/** One line after the title. Paths are shown relative to `root` when inside it. */
export function toolSummary(name: string, input: unknown, rel: (p: string) => string = (p) => p): string {
  if (isPastChatTool(name)) return pastChatLine(name, input, null);
  // the app's own tools say it all in their title; their arguments are chat ids and seconds.
  if (mcpName(name)?.server === PLAIN_TOOLS.ownServer) return '';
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
    case 'TaskCreate': return str(input, 'subject') ?? '';
    case 'TaskUpdate': {
      const st = str(input, 'status');
      return [str(input, 'subject'), st ? (st === 'in_progress' ? 'started' : st === 'completed' ? 'done' : st) : null].filter(Boolean).join(' · ') || `#${str(input, 'taskId') ?? ''}`;
    }
    case 'TaskList': return 'all items';
    case 'TaskGet': return `#${str(input, 'taskId') ?? ''}`;
    case 'TodoWrite': {
      const todos = obj(input).todos;
      return Array.isArray(todos) ? plural(todos.length, 'item') : '';
    }
    case 'Skill': return str(input, 'skill') ?? str(input, 'command') ?? '';
    case 'ToolSearch': return str(input, 'query') ?? '';
    default: return argsSummary(input);
  }
}

/** Arguments that say what an MCP / unknown call is about, in the order they are preferred for its header. */
const TELLING_KEYS = ['query', 'jql', 'cql', 'command', 'prompt', 'description', 'title', 'subject', 'name', 'url', 'path', 'file_path', 'pattern', 'text', 'message', 'question'];
/** Ids, keys and hashes: true but not telling. */
const looksLikeId = (v: string): boolean => /^[\w.:-]+$/.test(v) && (/\d/.test(v) && /[a-z]/i.test(v) || /^\d+$/.test(v)) && !/\s/.test(v);

/**
 * An MCP / unknown tool's header: the most telling argument (a query, a title, a URL…) as itself, else up to three
 * `name value` pairs (arrays as `name ×N`). Never raw JSON.
 */
export function argsSummary(input: unknown): string {
  const o = obj(input);
  for (const k of TELLING_KEYS) {
    const v = o[k];
    if (typeof v === 'string' && v.trim() !== '' && !v.includes('\n')) return v.slice(0, RENDERER.toolSummaryMaxChars);
  }
  // A free-text value (words or a path) reads on its own; single words and ids read better with their names.
  const free = Object.entries(o).find(([, v]) => typeof v === 'string' && /[\s/]/.test(v.trim()) && !v.includes('\n') && !looksLikeId(v));
  if (free) return String(free[1]).slice(0, RENDERER.toolSummaryMaxChars);
  const pairs = Object.entries(o).flatMap(([k, v]) => {
    if (typeof v === 'string' && v.trim() !== '' && !v.includes('\n')) return [`${k} ${v}`];
    if (typeof v === 'number' || typeof v === 'boolean') return [`${k} ${String(v)}`];
    if (Array.isArray(v)) return [`${k} ×${v.length}`];
    return [];
  });
  return pairs.slice(0, RENDERER.toolSummaryPairs).join(' · ').slice(0, RENDERER.toolSummaryMaxChars);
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

/**
 * Grep / Glob: how many matches the result reports. The CLI's shapes (Claude Code 2.1.x tool results):
 * files mode "Found N files\n…", content mode one `path:line:text` row per hit (context rows use `-`, groups are split
 * by `--`), count mode `path:N` rows plus "Found N total occurrences across M files.", "No files found",
 * "No matches found", "No entries at this offset", and a trailing "[Showing results with pagination …]" note.
 */
export function matchCount(name: string, output: string | null, input?: unknown): string | null {
  if (output === null) return null;
  const lines = output.split('\n').map((l) => l.trimEnd()).filter((l) => l !== '' && !/^\[Showing results with pagination/.test(l) && !/^\(Results are truncated/.test(l));
  const unit = name === 'Glob' ? 'file' : 'match';
  const text = lines.join('\n');
  if (lines.length === 0 || /^No (files|matches|entries)\b/i.test(text)) return plural(0, unit);
  const total = /Found (\d+) total occurrences?/i.exec(text);
  if (total) return plural(Number(total[1]), 'match');
  const files = /^Found (\d+) files?\b/i.exec(text);
  if (files) return plural(Number(files[1]), 'file');
  const found = /^Found (\d+) (lines?|matches)\b/i.exec(text);
  if (found) return plural(Number(found[1]), 'match');
  if (name === 'Glob') return plural(lines.length, 'file');
  const mode = str(input, 'output_mode');
  if (mode === 'count') return plural(lines.reduce((n, l) => n + Number(/:(\d+)$/.exec(l)?.[1] ?? 0), 0), 'match');
  if (mode === 'content') {
    // Hits are `path:line:text` (or `line:text` for one file); context rows are `path-line-text`; `--` splits groups.
    const hits = lines.filter((l) => l !== '--' && /^(?:.*?:)?\d+:/.test(l));
    return plural(hits.length > 0 ? hits.length : lines.filter((l) => l !== '--').length, 'match');
  }
  return plural(lines.length, 'file'); // files_with_matches (the default) lists one path per line
}

/** "1 file" · "3 files" · "1 match" · "2 matches" (the shared helper, re-exported for tool steps). */
export { plural };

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

/**
 * ticket 222: a Bash step's header line. The first meaningful line of the script (blank lines, `#!` and comments skipped),
 * with a mark when more follows; never the whole script. The plain-language description (when Claude wrote one) is the
 * detail's first line, not the header's, so two steps that say "Run tests" stay tellable apart by their command.
 */
export function bashHeadline(input: unknown): string {
  const lines = (str(input, 'command') ?? '').split('\n').map((l) => l.trim());
  const meaningful = lines.filter((l) => l !== '' && !l.startsWith('#') && !/^set\s+-/.test(l));
  const first = meaningful[0] ?? lines.find((l) => l !== '') ?? '';
  const more = meaningful.length > 1 || (meaningful.length === 0 && lines.filter((l) => l !== '').length > 1);
  return `${first}${more ? QUIET_WORK.moreLinesMark : ''}`;
}

/**
 * ticket 392: a Bash step's title. The plain-language description Claude wrote when there is one (a person reads "Encode 720p proxies",
 * not a shell script), else the script's first meaningful line. `command` says the header is NOT the whole command, so the detail
 * keeps a Command section; a one-line command with no description is its own header and is never printed a second time.
 */
export function bashTitle(input: unknown): { title: string; described: boolean; showCommand: boolean } {
  const description = (str(input, 'description') ?? '').trim();
  const command = (str(input, 'command') ?? '').trim();
  // The header is a plain summary. The raw command is one click further in, even when the summary is the command itself.
  if (description) return { title: description, described: true, showCommand: command !== '' };
  const head = bashHeadline(input);
  return { title: head, described: false, showCommand: command !== '' };
}

/** ticket 392: started with run_in_background (the result is "started", not a finished run). */
/** ticket 1247: what an open Bash step's well holds: the description ("# ..."), the command ("$ ..."), then what it printed. */
export function bashWellText(input: unknown, output: string | null): string {
  const t = bashTitle(input);
  return [t.described ? `# ${t.title}` : '', `$ ${str(input, 'command') ?? ''}`, bashOutput(output).trimEnd()].filter((x) => x.trim() !== '').join('\n');
}

/**
 * ticket 1499: does the first part of a well (what shows before "Show more") already hold this failure reason? A long script fills the
 * cut with its own lines, and then the reason line must stay under the open step header, or the error is not on screen at all.
 */
export function reasonInWellHead(well: string, reason: string, maxLines: number, maxChars: number): boolean {
  const { head } = previewText(collapseRepeats(well), maxLines, maxChars);
  return head.includes(reason.endsWith('…') ? reason.slice(0, -1) : reason);
}

/** ticket 1895: do the newest lines an open step shows already hold this failure reason? Then the line under its header would only repeat it. */
export function reasonInLastLines(output: string, reason: string, maxLines: number, maxChars: number): boolean {
  const tail = collapseRepeats(output.trimEnd()).split('\n').slice(-maxLines).join('\n').slice(-maxChars);
  return tail.includes(reason.endsWith('…') ? reason.slice(0, -1) : reason);
}

export const isBackgroundBash = (input: unknown): boolean => obj(input).run_in_background === true;

const clipReason = (s: string): string => (s.length > QUIET_WORK.reasonMaxChars ? `${s.slice(0, QUIET_WORK.reasonMaxChars - 1)}…` : s);

/**
 * ticket 392: why a failed step failed, in one line. The last line that names an error (error, failed, invalid, not found, denied, no such,
 * cannot, fatal, traceback…) of the output, else its last non-empty line. Null when there is no output to read.
 */
export function failureReason(output: string | null): string | null {
  const raw = bashOutput(output).split('\n').filter((l) => l.trim() !== '');
  if (raw.length === 0) return null;
  // ticket 1895: a Python traceback ends with the one line that says what went wrong ("KeyError: 'body'"): the first line after its header that is not indented.
  const trace = raw.findLastIndex((l) => TRACEBACK.test(l));
  const raised = trace < 0 ? undefined : raw.slice(trace + 1).find((l) => /^\S/.test(l));
  if (raised) return clipReason(raised.trim());
  const lines = raw.map((l) => l.trim());
  const telling = lines.filter((l) => !TRACEBACK.test(l) && !STACK_FRAME.test(l) && !WRAPPER_LINE.test(l));
  const named = telling.findLast((l) => NAMES_AN_ERROR.test(l));
  return clipReason(named ?? telling.at(-1) ?? lines.at(-1)!);
}

const TRACEBACK = /^Traceback \(most recent call last\):/;
/** A stack frame, never a reason: "at run (file.js:3:9)", "Node.js v22". */
const STACK_FRAME = /^(?:at\s.+|Node\.js v\d.*)$/;
/** A runner repeating that the command it ran failed: said only when nothing better was printed. */
const WRAPPER_LINE = /ELIFECYCLE|command failed with exit code|exited with (?:exit )?(?:code|status)|a complete log of this run/i;
/** "KeyError", "TypeError" and "SQLException" name an error as much as the word "error" does. */
const NAMES_AN_ERROR = /\b(?:\w*error|\w*exception|failed|failure|invalid|not found|denied|no such|cannot|can't|fatal|refused|timed out|unable)\b/i;

/** ticket 392: a call that never ran: the tool's own sentence, minus the "<Tool> failed due to the following issue:" lead-in, in one line. */
export function retryReason(wrapped: string | null): string {
  const text = toolUseError(wrapped) ?? '';
  const stripped = text.replace(/^[A-Za-z]*(?:Validation)?Error:\s*/, '').replace(/^[\w ]+ failed due to the following issues?:\s*/i, '');
  return clipReason(firstLine(stripped).replace(/[.]$/, ''));
}

/** ticket 222: the text inside the CLI's `<tool_use_error>…</tool_use_error>` wrapper (a call that never ran), else null. */
export function toolUseError(output: string | null): string | null {
  if (output === null) return null;
  const m = new RegExp(`^\\s*<${QUIET_WORK.toolErrorTag}>([\\s\\S]*?)</${QUIET_WORK.toolErrorTag}>\\s*$`).exec(output);
  return m ? m[1]!.trim() : null;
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

/**
 * ticket 944: how a tool's result reads. Bash output, file contents (Read) and file lists (Grep, Glob) are text in a code well. A web page
 * (WebFetch), search text (WebSearch), an MCP tool's text and a helper's (Agent / Task) reply are written as markdown, so they render as
 * markdown (a table is a table, bold is bold) unless the text is JSON or has no markdown in it.
 */
const CODE_RESULT_TOOLS: readonly string[] = ['Bash', 'BashOutput', 'Read', 'NotebookRead', 'LS', ...SEARCH_TOOLS, ...EDIT_TOOLS];
const MARKDOWN_RESULT_TOOLS: readonly string[] = ['WebFetch', 'WebSearch', 'Agent', 'Task'];
const MARKDOWN_MARKS = /^\s{0,3}#{1,6}\s|^\s*\|.*\|\s*$|\*\*[^*\n]+\*\*|^\s*[-*+]\s+\S|^\s*\d+[.)]\s+\S|\[[^\]\n]+\]\([^)\s]+\)|^\s*(```|~~~)/m;
export const looksLikeMarkdown = (text: string): boolean => MARKDOWN_MARKS.test(text);
const looksLikeJson = (text: string): boolean => /^\s*[[{]/.test(text);
export function resultFormat(name: string, output: string): 'markdown' | 'text' {
  if (CODE_RESULT_TOOLS.includes(name)) return 'text';
  if (!MARKDOWN_RESULT_TOOLS.includes(name) && mcpName(name) === null) return 'text';
  return !looksLikeJson(output) && looksLikeMarkdown(output) ? 'markdown' : 'text';
}
/** ticket 944: a preview cut inside a fenced block gets its fence closed, so the rest of the step is not read as code. */
export function closeOpenFence(markdown: string): string {
  let open: string | null = null;
  for (const line of markdown.split('\n')) {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!m) continue;
    const marker = m[1]!;
    const rest = m[2] ?? '';
    if (open === null) open = marker;
    else if (marker[0] === open[0] && marker.length >= open.length && rest.trim() === '') open = null;
  }
  return open === null ? markdown : `${markdown}\n${open}`;
}

export interface KeyValue { key: string; value: string; long: boolean }
/** Tool input as key/value rows: strings as-is, everything else as pretty JSON. */
export function keyValues(input: unknown): KeyValue[] {
  return Object.entries(obj(input)).map(([key, v]) => {
    const value = typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? String(v);
    return { key, value, long: value.includes('\n') || value.length > RENDERER.toolSummaryMaxChars };
  });
}

/** WebSearch: the pages the result's fields list (ticket 1886); a chat stored before that has the CLI's "Links: [...]" text. */
export function searchLinks(output: string | null, data?: unknown): { title: string; url: string }[] {
  const kept = obj(data).links;
  if (Array.isArray(kept)) return kept.flatMap((l) => (typeof obj(l).url === 'string' ? [{ title: str(l, 'title') ?? String(obj(l).url), url: String(obj(l).url) }] : []));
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

export interface Question { question: string; header: string; multiSelect: boolean; options: { label: string; description: string; /** The SDK's optional per-option preview (plain text: a mockup, a snippet, a draft). */ preview?: string; /** ticket 1582: the request itself marks this option as the one it recommends. */ recommended?: boolean }[] }
/** AskUserQuestion input → questions (SDK: 1–4 questions, 2–4 options each; "Other" is added by the UI). */
export function parseQuestions(input: unknown): Question[] {
  return questions(input).map((q) => ({
    question: str(q, 'question') ?? '',
    header: str(q, 'header') ?? '',
    multiSelect: q.multiSelect === true,
    options: (Array.isArray(q.options) ? q.options : []).map((o) => { const preview = str(o, 'preview'); return { label: str(o, 'label') ?? '', description: str(o, 'description') ?? '', ...(preview ? { preview } : {}), ...((o as { recommended?: unknown } | null)?.recommended === true ? { recommended: true } : {}) }; }),
  }));
}

/**
 * ticket 327: identical lines that follow each other (a retry loop printing the same failure three times) read as the line once with
 * "×3" after it. Blank lines are left alone. Only the view changes; the stored output is untouched.
 */
export function collapseRepeats(text: string): string {
  if (!text.includes('\n')) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    while (j < lines.length && lines[j] === lines[i] && lines[i]!.trim() !== '') j++;
    out.push(j - i > 1 ? `${lines[i]}  ×${j - i}` : lines[i]!);
    i = j;
  }
  return out.join('\n');
}

/** ticket 920: one of the two past-chat tools (built in, or on the CLI server). */
export const isPastChatTool = (name: string): boolean => isRecallTool(name, CLI_BRIDGE.serverName);

/** ticket 920: the one visible line of a past-chat step: what was searched for, or which chat was read and where it came from (from the answer). */
export function pastChatLine(name: string, input: unknown, output: string | null): string {
  const read = /read/.test(mcpName(name)?.tool ?? name);
  if (!read) return RECALL.copy.stepSearched(str(input, 'query') ?? '');
  let title = '';
  let source = '';
  try { const j = obj(output ? JSON.parse(output) : null); title = typeof j.title === 'string' ? j.title : ''; source = typeof j.source === 'string' ? j.source : ''; } catch { /* still running, or an error text */ }
  return title ? [RECALL.copy.stepRead(title), source].filter(Boolean).join(' · ') : RECALL.copy.stepRead(str(input, 'id') ?? '');
}

/** ticket 920: how many past chats a search returned ("3 chats"), from its answer. */
export function pastChatCount(output: string | null): string | null {
  if (output === null) return null;
  try { const r = obj(JSON.parse(output)).results; return Array.isArray(r) ? plural(r.length, 'chat') : null; } catch { return null; }
}

/** The words of a call's input that the opened step draws (see `ToolDetail`); a path or address its row already names is left out. */
function inputWords(name: string, input: unknown): string[] {
  const i = obj(input);
  if (name === 'Bash') return [str(input, 'command')?.trim() ?? ''];
  if (name === 'Read' || name === 'WebSearch' || SEARCH_TOOLS.includes(name)) return [];
  if (name === 'WebFetch') return [str(input, 'prompt') ?? ''];
  if (name === 'ExitPlanMode') return [str(input, 'plan') ?? ''];
  if (name === 'TodoWrite') return todos(input).map((t) => t.content);
  if (EDIT_TOOLS.includes(name)) {
    const edits = Array.isArray(i.edits) ? i.edits.map(obj) : [i];
    return [...edits.flatMap((e) => [str(e, 'old_string') ?? '', str(e, 'new_string') ?? '']), str(input, 'content') ?? '', str(input, 'new_source') ?? ''];
  }
  const all = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(all) : []);
  return all(input);
}

/**
 * ticket 1962: the words of a step that Find counts while the step is closed: what it was given (a command, the lines of an edit, other
 * arguments; not what its row already shows) and what it printed. A thing the person knows ran is found even though it is not on screen.
 */
export function foundText(call: { name: string; input: unknown; output: string | null }, shownIn?: Element | null): string {
  const shown = shownIn?.textContent ?? '';
  const given = inputWords(call.name, call.input).filter((w) => w !== '' && !shown.includes(w));
  return [...given, call.output ?? ''].filter(Boolean).join('\n');
}
