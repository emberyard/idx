import { BACKGROUND_WORK } from '#config';
import { useMemo } from 'react';
import type { ChatAgentProc, Message } from '../host/rpc';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { runningChatAgents, useChatAgents } from './chatAgents';
import { jobTitle, runningWork } from './jobs';
import { chatTasks, type NoticePart, type TaskPart, type TimelineItem } from './timeline';

/**
 * THE count of what runs behind a chat: background shells, monitors, workflows and sub-agents it left running, plus the programs it started on
 * its own (the host's chat-agents scan). Every surface that says how much work is behind a chat reads this one function, so none says a
 * different number. `finished` is what ended since the person last wrote (sub-agents, and the chat's own programs counted once per name).
 */
export interface BackgroundCount {
  running: number;
  finished: number;
  /** Running rows in this chat's order (oldest first). */
  jobs: TaskPart[];
  ownRunning: ChatAgentProc[];
  runningNames: string[];
  finishedNames: string[];
  /** When the oldest running row started (null when nothing runs). */
  oldestStart: number | null;
}

export const lastUserAt = (messages: readonly Message[]): number => {
  for (let i = messages.length - 1; i >= 0; i--) { const m = messages[i]!; if (m.role === 'user' && !m.queued) return m.ts; }
  return 0;
};

export function backgroundCount(messages: readonly Message[], working: boolean, own: readonly ChatAgentProc[]): BackgroundCount {
  const jobs = runningWork(messages, working);
  const ownRunning = runningChatAgents(own);
  const since = lastUserAt(messages);
  const seen = new Set<string>();
  const finishedNames: string[] = [];
  for (const t of chatTasks(messages)) {
    if (seen.has(t.taskId)) continue;
    seen.add(t.taskId);
    if (t.taskType !== 'local_agent' || t.status === 'running' || t.status === 'failed') continue;
    if ((t.endedAt ?? t.startedAt) < since) continue;
    finishedNames.push(t.description || t.subagentType || BACKGROUND_WORK.untitled);
  }
  for (const name of new Set(own.filter((p) => !p.alive && (p.endedAt ?? p.startedAt) >= since).map((p) => p.name))) finishedNames.push(name);
  const starts = [...jobs.map((t) => t.startedAt), ...ownRunning.map((p) => p.startedAt)];
  return {
    running: jobs.length + ownRunning.length,
    finished: finishedNames.length,
    jobs,
    ownRunning,
    runningNames: [...jobs.map((t) => jobTitle(t, messages)), ...ownRunning.map((p) => p.name)],
    finishedNames,
    oldestStart: starts.length > 0 ? Math.min(...starts) : null,
  };
}

/** The one count for one chat, from the store. A chat whose messages are not loaded counts only the programs it started. */
export function useBackgroundCount(sessionId: string): BackgroundCount {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const own = useChatAgents(sessionId);
  return useMemo(() => backgroundCount(messages, working, own), [messages, working, own]);
}

/** A note about work behind the chat, not about anything the person did: a command a helper ran on its own, or a job or helper that ended. */
export const isBackgroundNote = (p: NoticePart): boolean => p.bypassRan !== undefined || p.kind === 'task_done';

export type NoteItem = Extract<TimelineItem, { kind: 'notice' }>;

/**
 * The notes under the last answer that belong to Background work (they move into its block). None while the chat works: a note during a turn
 * belongs to that turn.
 */
export function tailNotes(items: readonly TimelineItem[], working: boolean): NoteItem[] {
  if (working) return [];
  let last = -1;
  for (let i = items.length - 1; i >= 0; i--) { const it = items[i]!; if (it.kind === 'text' && it.answer) { last = i; break; } }
  const out: NoteItem[] = [];
  for (let i = last + 1; i < items.length; i++) { const it = items[i]!; if (it.kind === 'notice' && isBackgroundNote(it.part)) out.push(it); }
  return out;
}

/** A row named by a raw command line ("mdfind -onlyin ~ 'kMDItem…'") reads as its program ("mdfind command"); the caller keeps the line for the hover. */
export function plainJobName(title: string): string {
  if (title.length <= BACKGROUND_WORK.commandNameAfter || !/[|'"=*]/.test(title)) return title;
  const program = title.trim().split(/\s+/)[0]!.split('/').pop() ?? '';
  return program ? BACKGROUND_WORK.commandName(program) : title;
}
