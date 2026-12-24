import type { Message, Part } from '../host/rpc';

/** The one place two lists of the same length differ, else -1. References only: a message is replaced when it changes, never edited. */
export function onlyChange(a: readonly Message[], b: readonly Message[]): number {
  if (a.length !== b.length) return -1;
  let at = -1;
  for (let i = b.length - 1; i >= 0; i--) {
    if (a[i] === b[i]) continue;
    if (at >= 0) return -1;
    at = i;
  }
  return at;
}

export type Words = Extract<Part, { type: 'text' | 'thinking' }>;
/** The words that changed when a streamed token is all that changed in the agent's own message (its last part, nothing else), else null. */
export function grownWords(a: Message, b: Message): { was: Words; now: Words } | null {
  if (a.role !== 'assistant' || b.role !== 'assistant' || a.id !== b.id || a.ts !== b.ts || a.parts.length !== b.parts.length) return null;
  if (a.queued || b.queued || a.paused || b.paused || a.parentToolUseId || b.parentToolUseId) return null;
  const end = b.parts.length - 1;
  for (let i = 0; i < end; i++) if (a.parts[i] !== b.parts[i]) return null;
  const was = a.parts[end];
  const now = b.parts[end];
  if (was?.type === 'text' && now?.type === 'text') return { was, now };
  if (was?.type === 'thinking' && now?.type === 'thinking') return { was, now };
  return null;
}

/** The newest list seen of a chat (by its first message) and the list its fact readers were given. */
const byHead = new WeakMap<Message, { latest: readonly Message[]; facts: readonly Message[] }>();
const factsOf = new WeakMap<readonly Message[], readonly Message[]>();

/**
 * ticket 1901: the chat's messages for a reader that never reads the agent's words: tasks, steps, counts, prompts, readings. While a reply
 * streams it is the SAME list from one token to the next, so such a reader is not drawn again on every one; anything else that changes
 * (a row, a step, a result, a prompt, a queue mark) gives the new list. The agent's running text in it can be behind: never show it.
 */
export function messageFacts(messages: readonly Message[]): readonly Message[] {
  const head = messages[0];
  if (!head) return messages;
  const known = factsOf.get(messages);
  if (known) return known;
  const was = byHead.get(head);
  const at = was ? onlyChange(was.latest, messages) : -1;
  const facts = was && at >= 0 && grownWords(was.latest[at]!, messages[at]!) ? was.facts : messages;
  byHead.set(head, { latest: messages, facts });
  factsOf.set(messages, facts);
  return facts;
}
