import { BACKGROUND_WORK } from '#config';
import type { Message } from '../host/rpc';
import { chatTasks, type TaskPart } from './timeline';

/**
 * ticket 393: the jobs a chat has running in the background that a person would want to see: background shells, monitors and
 * workflows (sub-agents have their own chips). Fed by the SDK's task events (the TaskPart the host keeps per task), newest start last.
 */
export function backgroundJobs(messages: readonly Message[], working = false): TaskPart[] {
  const seen = new Set<string>();
  const out: TaskPart[] = [];
  for (const t of chatTasks(messages)) {
    if (seen.has(t.taskId)) continue;
    seen.add(t.taskId);
    // While the turn works, a task it is WAITING on (not backgrounded) is the live line's step, not background work.
    if (t.status === 'running' && t.taskType !== 'local_agent' && (t.background || !working)) out.push(t);
  }
  return out.sort((a, b) => a.startedAt - b.startedAt);
}

/**
 * ticket 632 (H2): the ONE answer to "what is running in this chat": background shells, monitors, workflows AND sub-agents left running
 * (a task the turn is waiting on is the live line's step while the turn works). The header chip and the Background work list both
 * count this list, so the pane never shows two different numbers. Oldest start first.
 */
export function runningWork(messages: readonly Message[], working = false): TaskPart[] {
  const seen = new Set<string>();
  const out: TaskPart[] = [];
  for (const t of chatTasks(messages)) {
    if (seen.has(t.taskId)) continue;
    seen.add(t.taskId);
    if (t.status === 'running' && (t.background || !working)) out.push(t);
  }
  return out.sort((a, b) => a.startedAt - b.startedAt);
}

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const firstLine = (s: string): string => s.split('\n').find((l) => l.trim() !== '')?.trim() ?? '';

/** A path token cut to its base name (`/a/b/pull2.py` -> `pull2.py`, `~/x/` -> `x`); anything else is left alone. */
const baseName = (tok: string): string => {
  const m = /^(["']?)((?:\/|~\/|\.{1,2}\/)[^"']*)\1$/.exec(tok);
  if (!m) return tok;
  const parts = m[2]!.split('/').filter((x) => x !== '');
  return parts.length > 0 ? parts[parts.length - 1]! : tok;
};

/** Split a shell line on `&&`, `||` and `;` that are outside quotes. */
function chainParts(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ';' || ((c === '&' || c === '|') && line[i + 1] === c)) { out.push(cur); cur = ''; if (c !== ';') i++; continue; }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter((x) => x !== '');
}

/** ticket 632: a job with no description is named from the LAST command of its chain, paths cut to base names ("python3 pull2.py"). */
export function plainCommand(line: string): string {
  const last = chainParts(line).at(-1) ?? line;
  return last.split(/\s+/).map(baseName).join(' ');
}

/**
 * The job's name in words: the plain description Claude wrote on the Bash call that started it, else the task's own description cut to its
 * first line (the SDK often reports the whole command there).
 */
export function jobTitle(task: TaskPart, messages: readonly Message[]): string {
  return jobTitleFrom(task, (toolUseId) => {
    for (let i = messages.length - 1; i >= 0; i--) {
      for (const p of messages[i]!.parts) if (p.type === 'tool_use' && p.id === toolUseId) return p.input;
    }
    return undefined;
  });
}

/** `jobTitle` for a caller that already holds the starting call's input (the end-of-turn card reads it from the turn's own steps). */
export function jobTitleFrom(task: TaskPart, inputOf: (toolUseId: string) => unknown): string {
  if (task.toolUseId) {
    const d = (inputOf(task.toolUseId) as { description?: unknown } | null | undefined)?.description;
    if (typeof d === 'string' && d.trim() !== '') return clip(d.trim(), BACKGROUND_WORK.titleMaxChars);
  }
  return clip(plainCommand(firstLine(task.description)) || BACKGROUND_WORK.untitled, BACKGROUND_WORK.titleMaxChars);
}

/** A percentage the job's last reported line carries ("15%", "Transferred 1.2 GiB / 8 GiB, 15%, ETA 3m"), 0 to 100; null when it has none. */
export function jobPercent(line: string | undefined): number | null {
  if (!line) return null;
  const m = /(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s?%/.exec(line);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 100 ? Math.round(n) : null;
}
