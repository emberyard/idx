import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { Message } from '../host/rpc';

const C = TRY_N_WAYS.copy;
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The port line the app adds for the agent, for any port. Built from the same sentence the host sends. */
const PORT_LINE = new RegExp(`(?:^|\\n+)${escape(C.portAsk(987654321)).replace('987654321', '\\d+')}(?=\\n|$)`, 'g');
const ANSWERS_ONLY = new RegExp(`^${escape(C.answersOnly)}\\n+`);

/** What the person said, without the lines the app adds for the agent (answer only, the port to use). */
export function shownAsk(text: string): string {
  return text.replace(ANSWERS_ONLY, '').replace(PORT_LINE, '').trim();
}

export type LaneItem = { kind: 'ask'; id: string; text: string } | { kind: 'answer'; id: string; text: string };

function textOf(message: Message): string {
  return message.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('');
}

/**
 * A lane as a chat: what the person said, then what the agent answered, in the order they happened.
 * A lane whose first message has not arrived yet (queued, or not loaded) still opens with the task.
 */
export function laneItems(messages: readonly Message[], task: string, laneKey: string, fallbackAnswer: string | null): LaneItem[] {
  const out: LaneItem[] = [];
  let asked = false;
  let answered = false;
  for (const message of messages) {
    if (message.parentToolUseId !== undefined) continue;
    if (message.role === 'user') {
      if (message.parts.some((part) => part.type === 'tool_result')) continue;
      const text = shownAsk(textOf(message));
      if (text === '') continue;
      asked = true;
      out.push({ kind: 'ask', id: message.id, text });
    } else if (message.role === 'assistant') {
      const text = textOf(message);
      if (text.trim() === '') continue;
      answered = true;
      out.push({ kind: 'answer', id: message.id, text });
    }
  }
  const shownTask = shownAsk(task);
  if (!asked && shownTask !== '') out.unshift({ kind: 'ask', id: `${laneKey}-task`, text: shownTask });
  if (!answered && fallbackAnswer) out.push({ kind: 'answer', id: `${laneKey}-answer`, text: fallbackAnswer });
  return out;
}
