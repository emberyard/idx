import { mainRows, taskLabel } from './thread.ts';
import { BACKGROUND_JOBS } from '@idx/protocol/config';
import type { Message, TaskStatus } from '@idx/protocol/schemas';

/** Ticket 2013: what is inside one chat, read from the messages the phone already holds. No call to the Mac. */

export interface FoundMessage { id: string; ts: number; mine: boolean; text: string }

/** Characters of a found message shown, and how far before the hit it starts. */
const SHOWN = 160;
const BEFORE = 40;

/**
 * The messages that hold these words, newest first. With no words: the person's own messages, newest first, so an earlier request is one tap
 * away. A helper's words and a message still waiting to be read are not rows of the chat, so they are not found.
 */
export function findInChat(messages: readonly Message[], query: string, max: number): FoundMessage[] {
  const q = query.trim().toLocaleLowerCase();
  const out: FoundMessage[] = [];
  const rows = mainRows(messages);
  for (let i = rows.length - 1; i >= 0 && out.length < max; i -= 1) {
    const m = rows[i]!;
    const mine = m.role === 'user';
    if ((!mine && (q === '' || m.role !== 'assistant')) || (m.queued && !m.paused)) continue;
    const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const at = q === '' ? 0 : text.toLocaleLowerCase().indexOf(q);
    if (at < 0) continue;
    const from = Math.max(0, at - BEFORE);
    out.push({ id: m.id, ts: m.ts, mine, text: `${from > 0 ? '\u2026' : ''}${text.slice(from, from + SHOWN)}` });
  }
  return out;
}

export interface ChatTask { id: string; name: string; /** A command left running, not an agent. */ command: boolean; /** `ended`: a detached command is gone and its exit code is not known. */ status: TaskStatus | 'ended'; startedAt: number; ms: number | undefined }

/** The helpers and background tasks this chat started, running first, then newest first. The newest row of a task wins. */
export function tasksOf(messages: readonly Message[]): ChatTask[] {
  const out = new Map<string, ChatTask>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== 'task') continue;
      out.set(p.taskId, { id: p.taskId, name: taskLabel(p), command: p.taskType === 'local_bash' || p.taskType === 'monitor' || p.taskType === BACKGROUND_JOBS.taskType, status: p.status === 'completed' && p.exitUnknown ? 'ended' : p.status, startedAt: p.startedAt, ms: p.durationMs ?? (p.endedAt !== undefined ? p.endedAt - p.startedAt : undefined) });
    }
  }
  return [...out.values()].sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || b.startedAt - a.startedAt);
}
