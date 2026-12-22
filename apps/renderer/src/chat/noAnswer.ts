import { NO_ANSWER } from '#config';
import type { Message } from '../host/rpc';
import { runningWork } from './jobs';

export type NoAnswer = { promptId: string; kind: 'ended' | 'silent'; since: number };

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();

/**
 * Ticket 1797: work that is going on although nothing new was written: a background job, sub-agent or helper still running (any task row
 * whose newest state is running), or a tool call of the open turn that has not returned yet (a long shell command). The live line already
 * says these run; a silent line beside it would be false.
 */
export function workGoingOn(messages: readonly Message[]): boolean {
  if (runningWork(messages, false).length > 0) return true;
  let turnStart = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'system' && m.parts.some((p) => p.type === 'worked' || p.type === 'usage')) { turnStart = i + 1; break; }
  }
  const open = new Set<string>();
  for (let i = turnStart; i < messages.length; i++) {
    for (const p of messages[i]!.parts) {
      if (p.type === 'tool_use') open.add(p.id);
      else if (p.type === 'tool_result' && p.streaming !== true) open.delete(p.id); // a streamed partial keeps the step open
    }
  }
  return open.size > 0;
}

/**
 * ticket 1642: the last message the person sent has no CLI output after it. Output = any assistant or tool row, or a helper (task) line.
 * Not silence: a slash command, a stop or restart marker after the message.
 * Ticket 1797: a message still waiting in the queue is not "the last message": the agent has not read it yet, so the clock starts at the
 * last message it did get. And a working chat with work going on (`workGoingOn`, or `busy` = programs the chat started, or the chat saying it is compacting or retrying) is never silent.
 * `status` is the chat's own status; `now` is the window clock. Pure: tested without a window.
 */
export function noAnswerOf(messages: readonly Message[], status: string, now: number, busy = false): NoAnswer | null {
  let at = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.parentToolUseId && m.queued !== true) { at = i; break; }
  }
  if (at < 0) return null;
  const prompt = messages[at]!;
  const text = textOf(prompt);
  if (text.startsWith('/') || text.startsWith('<local-command') || text.startsWith('[Request interrupted')) return null;
  if (text === '' && !prompt.parts.some((p) => p.type === 'image')) return null;
  for (let i = at + 1; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === 'assistant' || m.role === 'tool' || m.parentToolUseId) return null;
    for (const p of m.parts) {
      if (p.type === 'task') return null;
      if (p.type === 'notice' && (p.kind === 'stopped' || p.kind === 'limit' || (p.kind as string) === 'restarted')) return null;
      if (p.type === 'synced') return null;
    }
  }
  const since = now - prompt.ts;
  if (status === 'working') {
    if (busy || workGoingOn(messages)) return null;
    return since >= NO_ANSWER.silentMs ? { promptId: prompt.id, kind: 'silent', since } : null;
  }
  if (status !== 'idle' && status !== 'done') return null; // waiting on the person or stopped with an error: those have their own cards
  return since >= NO_ANSWER.endedGraceMs ? { promptId: prompt.id, kind: 'ended', since } : null;
}
