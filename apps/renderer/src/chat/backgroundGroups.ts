import { BACKGROUND_CALM, BACKGROUND_WORK } from '#config';
import type { ChatAgentProc } from '../host/rpc';
import type { NoticePart, TaskPart } from './timeline';

/*
 * ticket 1552: pure rules for the calm Background work. No model, no network; everything derives from the rows the
 * chat already holds. Words are `BACKGROUND_CALM`.
 */

const base = (w: string): string => w.split('/').filter(Boolean).pop() ?? w;
const isEnvAssign = (w: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);
const isFlag = (w: string): boolean => w.startsWith('-');
const isNumberish = (w: string): boolean => /^\d+(\.\d+)?[smhd]?$/.test(w);

/** The words of the command's first real step: a leading `cd X &&`, env assignments and wrappers (`nohup`, `gtimeout -k 30 1200`) are dropped. */
function meaningfulWords(command: string): string[] {
  const steps = command.split(/&&|;|\|\|/).map((s) => s.trim()).filter(Boolean);
  const step = steps.find((s) => !/^cd\s/.test(s)) ?? steps[0] ?? '';
  const words = step.split('|')[0]!.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  for (;;) {
    const w = words[i];
    if (w === undefined) break;
    if (isEnvAssign(w)) { i++; continue; }
    const name = base(w);
    if ((BACKGROUND_CALM.timeouts as readonly string[]).includes(name)) {
      i++;
      while (words[i] !== undefined && (isFlag(words[i]!) || isNumberish(words[i]!))) i++;
      continue;
    }
    if ((BACKGROUND_CALM.wrappers as readonly string[]).includes(name)) { i++; while (words[i] !== undefined && isFlag(words[i]!)) i++; continue; }
    break;
  }
  return words.slice(i);
}

/**
 * A job's plain name from its raw command, by rules. `live-lock.sh <label> pnpm … live:<suite>` (or any `live:<suite>` script) reads "Live check: <suite>";
 * a package-manager script reads "pnpm <script>"; a script run by an interpreter reads the script's file name; else the program. Never longer than
 * `BACKGROUND_WORK.shortNameMax`. The caller keeps the whole command for the hover and Copy.
 */
export function calmJobName(command: string): string {
  const words = meaningfulWords(command);
  if (words.length === 0) return BACKGROUND_WORK.untitled;
  const live = words.map((w) => /^live:([\w-]+)$/.exec(w)).find((m) => m !== null && m !== undefined);
  if (live) return BACKGROUND_CALM.liveCheck(live[1]!);
  const first = base(words[0]!);
  let name = first;
  if ((BACKGROUND_CALM.packageRunners as readonly string[]).includes(first)) {
    // `pnpm --dir X <script>`: skip flags and their one value.
    let i = 1;
    while (words[i] !== undefined && isFlag(words[i]!)) i += words[i] === '--dir' || words[i] === '--filter' || words[i] === '-C' ? 2 : 1;
    if (words[i] === 'run' || words[i] === 'exec') i++;
    name = words[i] ? `${first} ${words[i]}` : first;
  } else if ((BACKGROUND_CALM.interpreters as readonly string[]).includes(first)) {
    const script = words.slice(1).find((w) => !isFlag(w) && !isNumberish(w));
    name = script ? base(script) : first;
  }
  return name.length > BACKGROUND_WORK.shortNameMax ? `${name.slice(0, BACKGROUND_WORK.shortNameMax - 1)}…` : name;
}

/** One running or ended thing in the Details list. A worker is a sub-agent task or an agent CLI the chat started; a job is a shell job. */
export interface WorkItem {
  id: string;
  kind: 'worker' | 'job';
  /** What the row says. */
  name: string;
  /** The full command or program, for the hover and Copy (jobs). */
  command?: string | undefined;
  running: boolean;
  startedAt: number;
  endedAt?: number | undefined;
  /** The line a worker last reported. */
  line?: string | undefined;
  /** How to stop it, when it can be stopped from here. */
  stop?: { kind: 'task'; taskId: string } | { kind: 'proc'; pid: number } | undefined;
  /** A real parent (a task's `parentTaskId`), when the host reported one. */
  parentId?: string | undefined;
  /** The chat's own task row, when the item is one (its row reads the output tail, stuck note and log). */
  task?: TaskPart | undefined;
  /** The program the chat started on its own, when the item is one (its row has Open log and Stop). */
  proc?: ChatAgentProc | undefined;
}

export interface WorkGroup { worker: WorkItem; jobs: WorkItem[]; running: number }
export interface WorkModel {
  /** Running workers, newest first, each with the running jobs started during its time (newest first). */
  groups: WorkGroup[];
  /** Running jobs no running worker owns. */
  other: WorkItem[];
  /** Everything that ended, newest first, one list. */
  finished: WorkItem[];
}

const isAgentTask = (t: TaskPart): boolean => t.taskType === 'local_agent';

/**
 * Splits the chat's work into workers first and the jobs under them. A task keeps its own `parentTaskId`; a program the chat started on its own has
 * no parent in the data, so it belongs to the newest running worker that had started by the time the program did (derived, and said so in the
 * report). Jobs with no such worker are "other". Ended items of every kind fold into one list.
 */
export function workModel(tasks: readonly TaskPart[], procs: readonly ChatAgentProc[], titleOf: (t: TaskPart) => string, since: number): WorkModel {
  const items: WorkItem[] = [];
  const seen = new Set<string>();
  for (const t of tasks) {
    if (seen.has(t.taskId)) continue;
    seen.add(t.taskId);
    if (t.status === 'failed') continue;
    const running = t.status === 'running';
    // What ended counts only for workers, as `backgroundCount` does: a finished shell task is not a number anywhere.
    if (!running && (!isAgentTask(t) || (t.endedAt ?? t.startedAt) < since)) continue;
    items.push({
      id: t.taskId, kind: isAgentTask(t) ? 'worker' : 'job', name: titleOf(t), command: isAgentTask(t) ? undefined : t.description, running, startedAt: t.startedAt, endedAt: t.endedAt,
      line: t.summary && running ? t.summary : undefined, stop: running ? { kind: 'task', taskId: t.taskId } : undefined, parentId: t.parentTaskId, task: t,
    });
  }
  const names = new Set<string>();
  for (const p of procs) {
    if (!p.alive) {
      if ((p.endedAt ?? p.startedAt) < since || names.has(p.name)) continue;
      names.add(p.name);
    }
    items.push({
      id: `proc:${p.pid}:${p.startedAt}`, kind: p.kind === 'agent' ? 'worker' : 'job', name: p.kind === 'agent' || (p.name && p.name !== p.program) ? p.name : calmJobName(p.program || p.name), command: p.program || p.name,
      running: p.alive, startedAt: p.startedAt, endedAt: p.endedAt, line: p.alive ? p.statusLine : undefined, stop: p.alive ? { kind: 'proc', pid: p.pid } : undefined, proc: p,
    });
  }
  const workers = items.filter((i) => i.kind === 'worker' && i.running).sort((a, b) => a.startedAt - b.startedAt);
  const groups: WorkGroup[] = workers.map((worker) => ({ worker, jobs: [], running: 0 }));
  const other: WorkItem[] = [];
  for (const j of items.filter((i) => i.kind === 'job' && i.running).sort((a, b) => a.startedAt - b.startedAt)) {
    const byParent = j.parentId ? groups.find((g) => g.worker.id === j.parentId) : undefined;
    const owner = byParent ?? [...groups].reverse().find((g) => g.worker.startedAt <= j.startedAt);
    if (owner) { owner.jobs.push(j); owner.running++; } else other.push(j);
  }
  // Newest first everywhere (the oldest-first order above is only for finding a job's worker).
  groups.reverse();
  for (const g of groups) g.jobs.reverse();
  other.reverse();
  const finished = items.filter((i) => !i.running).sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));
  return { groups, other, finished };
}

const NOTE_TOOL = /\b(rm|rmdir|unlink|trash|shred)\b/;

/** The folder a path sits in: its immediate parent's name. */
function whereOf(path: string): string {
  const parts = path.replace(/\/+$/, '').split('/').filter(Boolean);
  parts.pop();
  return parts.at(-1) ?? '/';
}

/**
 * A held-category note in plain words. "Ran in Run without asking: Delete outside the project" becomes `Deleted "out" in REDFIX30`, and its opened text
 * gives the whole path: what was deleted and where, read from the command the note already holds. Anything else, or a command with no readable
 * target, returns null and the note keeps its own words.
 */
export function plainNote(part: NoticePart): { title: string; detail: string } | null {
  const kinds = part.bypassRan?.kinds ?? [];
  const command = part.approval?.command;
  if (!command || !kinds.some((k) => k === 'delete-outside' || /delete/i.test(k))) return null;
  const step = command.split(/&&|;|\|\|/).map((s) => s.trim()).find((s) => NOTE_TOOL.test(s));
  if (!step) return null;
  const targets = step.split(/\s+/).slice(1).filter((w) => !w.startsWith('-') && !isEnvAssign(w)).map((w) => w.replace(/^['"]|['"]$/g, '')).filter((w) => w.includes('/') || w.startsWith('~'));
  if (targets.length === 0) return null;
  const first = targets[0]!;
  const where = whereOf(first);
  const title = targets.length > 1 ? BACKGROUND_CALM.deletedMany(targets.length, where) : BACKGROUND_CALM.deletedIn(first.replace(/\/+$/, '').split('/').pop() || first, where);
  return { title, detail: BACKGROUND_CALM.deletedDetail(targets) };
}

export interface Folded { key: string; name: string; items: WorkItem[] }

/**
 * Identical jobs (the same plain name) fold into one entry with a count once there are `foldIdenticalFrom` of them; the order of first appearance is
 * kept, so "newest first" stays true. Fewer than that stay single rows.
 */
export function foldIdentical(items: readonly WorkItem[]): Folded[] {
  const byName = new Map<string, WorkItem[]>();
  for (const i of items) byName.set(i.name, [...(byName.get(i.name) ?? []), i]);
  const out: Folded[] = [];
  const done = new Set<string>();
  for (const i of items) {
    const same = byName.get(i.name)!;
    if (same.length >= BACKGROUND_CALM.foldIdenticalFrom) {
      if (done.has(i.name)) continue;
      done.add(i.name);
      out.push({ key: `fold:${i.name}`, name: i.name, items: same });
    } else out.push({ key: i.id, name: i.name, items: [i] });
  }
  return out;
}
