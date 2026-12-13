import { NO_ANSWER } from '#config';
import type { Message } from '../host/rpc';

export type NoAnswer = { promptId: string; kind: 'ended' | 'silent'; since: number };

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();

/**
 * ticket 1642: the last message the person sent has no CLI output after it. Output = any assistant or tool row, or a helper (task) line.
 * Not silence: a slash command, a stop or restart marker after the message, a message still held in a queue (it is answered later).
 * `status` is the chat's own status; `now` is the window clock. Pure: tested without a window.
 */
export function noAnswerOf(messages: readonly Message[], status: string, now: number): NoAnswer | null {
  let at = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.parentToolUseId) { at = i; break; }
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
  if (status === 'working') return since >= NO_ANSWER.silentMs ? { promptId: prompt.id, kind: 'silent', since } : null;
  if (status !== 'idle' && status !== 'done') return null; // waiting on the person or stopped with an error: those have their own cards
  return since >= NO_ANSWER.endedGraceMs ? { promptId: prompt.id, kind: 'ended', since } : null;
}
