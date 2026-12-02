import { BACKGROUND_WORK, STUCK_JOBS } from '#config';
import { detectStuck, endlessJob, isFragmentName, parseProgress, plainCommand, progressBarPercent, readableJobName, shortJobName, type StuckVerdict } from '@idx/protocol/jobs';
import type { Message } from '../host/rpc';
import { chatTasks, type TaskPart } from './timeline';
import { isRunningWork } from './runningWork';

export { isRunningWork };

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
    if (isRunningWork(t, working)) out.push(t);
  }
  return out.sort((a, b) => a.startedAt - b.startedAt);
}

/** ticket 755: THE running count of a chat. The header chip, the Background work list, the sidebar fold, the live line and Details all say this number. */
export const runningWorkCount = (messages: readonly Message[], working = false): number => runningWork(messages, working).length;

/**
 * ticket 644: background jobs (shells, monitors, workflows; sub-agents have their own chips) that FAILED, so the chat that started them keeps
 * a trace in its Background work card with the job's last lines. Oldest end first.
 */
export function failedJobs(messages: readonly Message[]): TaskPart[] {
  const seen = new Set<string>();
  const out: TaskPart[] = [];
  for (const t of chatTasks(messages)) {
    if (seen.has(t.taskId)) continue;
    seen.add(t.taskId);
    if (t.status === 'failed' && t.background && t.taskType !== 'local_agent') out.push(t);
  }
  return out.sort((a, b) => (a.endedAt ?? a.startedAt) - (b.endedAt ?? b.startedAt));
}

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const firstLine = (s: string): string => s.split('\n').find((l) => l.trim() !== '')?.trim() ?? '';

/** ticket 632 / ticket 398: a job with no description is named from its main command, without wrappers or redirections ("python3 pull2.py"). */
export { plainCommand };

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
    const input = inputOf(task.toolUseId) as { description?: unknown; command?: unknown } | null | undefined;
    const d = input?.description;
    const cmd = typeof input?.command === 'string' ? input.command : undefined;
    if (typeof d === 'string' && d.trim() !== '') return clip(shortJobName(d, cmd), BACKGROUND_WORK.titleMaxChars);
    // ticket 1404: the starting call is not loaded (only the newest page is): the sentence kept on the task names it.
    if (input === undefined && task.purpose) return clip(shortJobName(task.purpose, task.description), BACKGROUND_WORK.titleMaxChars);
    // ticket 884: no sentence from the agent: a server or watcher still reads as what it is.
    const e = endlessJob(cmd ?? task.description);
    if (e) return e.name;
  } else if (task.purpose) {
    return clip(shortJobName(task.purpose, task.description), BACKGROUND_WORK.titleMaxChars);
  } else {
    const e = endlessJob(task.description);
    if (e) return e.name;
  }
  const name = readableJobName(firstLine(task.description));
  return clip(name && !isFragmentName(name) ? name : BACKGROUND_WORK.untitled, BACKGROUND_WORK.titleMaxChars);
}

/** ticket 884: the sentence the agent wrote for a job, when the row shows a shorter name instead (it goes in the hover); else null. */
export function jobSentence(task: TaskPart, messages: readonly Message[]): string | null {
  const kept = task.purpose && task.purpose !== jobTitle(task, messages) ? task.purpose : null;
  if (!task.toolUseId) return kept;
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const p of messages[i]!.parts) {
      if (p.type === 'tool_use' && p.id === task.toolUseId) {
        const d = (p.input as { description?: unknown } | null | undefined)?.description;
        return typeof d === 'string' && d.trim() !== '' && d.trim() !== jobTitle(task, messages) ? d.trim() : null;
      }
    }
  }
  return kept;
}

/** ticket 884: a job that never finishes on its own (dev server, watcher): its row shows no progress bar. */
export const isEndlessJob = (task: TaskPart, messages: readonly Message[]): boolean => endlessJob(jobCommand(task, messages)) !== null;

/** ticket 884: the row's bar (0 to 100), or null when there is no real progress to show. */
export const jobBarPercent = (task: TaskPart, messages: readonly Message[], lines: readonly string[]): number | null => progressBarPercent(lines, jobCommand(task, messages));

/** A percentage the job's last reported line carries ("15%", "Transferred 1.2 GiB / 8 GiB, 15%, ETA 3m"), 0 to 100; null when it has none. */
export function jobPercent(line: string | undefined): number | null {
  if (!line) return null;
  const m = /(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s?%/.exec(line);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 100 ? Math.round(n) : null;
}

export { parseProgress };

/** ticket 687: the shell command a job runs: the starting call's `command` input, else the task description. */
export function jobCommand(task: TaskPart, messages: readonly Message[]): string {
  if (task.toolUseId) {
    for (let i = messages.length - 1; i >= 0; i--) {
      for (const p of messages[i]!.parts) {
        if (p.type === 'tool_use' && p.id === task.toolUseId) {
          const c = (p.input as { command?: unknown } | null | undefined)?.command;
          if (typeof c === 'string' && c !== '') return c;
        }
      }
    }
  }
  return task.description;
}

/**
 * ticket 687 / 758: "Possibly stuck" for a running job (never for a sub-agent): a polling loop waiting on its own command line, or no output
 * change for `capMinutes` while the host's processor sample has stayed near zero for the same stretch. No sample, or a job still
 * using the processor, stays quiet. `outputChangedAt` is the last time this window saw the job's output change.
 */
export function stuckVerdict(task: TaskPart, messages: readonly Message[], now: number, outputChangedAt: number | undefined, capMinutes: number = STUCK_JOBS.capMinutes, cpu?: { pct: number; quietMs: number } | null): StuckVerdict | null {
  if (task.status !== 'running' || task.taskType === 'local_agent') return null;
  return detectStuck({
    command: jobCommand(task, messages), startedAt: task.startedAt, now, outputChangedAt, capMinutes,
    cpuQuietMin: capMinutes, ...(cpu ? { cpuPct: cpu.pct, cpuQuietMs: cpu.quietMs } : {}),
  });
}
