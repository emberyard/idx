import { ACCOUNTS, INTERRUPT, openCodeFailureOf, openCodeFailurePasses, SIGN_IN_STOP, stopIsRetryable } from './config.js';
import { detectLimitMessage } from './config-limit-continue.js';
import { AGENT_EXIT } from './config-passing-retry.js';
import { SIGN_IN_SWITCH } from './config-start-failure.js';
import type { Message } from './schemas/entities.js';

/*
 * IDX-1899: what happens after a turn fails. `turnDidWork` decides the error card's main button (Continue, not the whole message again);
 * `isPassingError` decides whether the host may carry on by itself. Browser-safe and pure.
 */
/** A busy service or a dropped network. Never a refusal, a sign-in problem or a usage limit. */
export function isPassingError(raw: string, stopKind: string | undefined, now: number): boolean {
  if (stopKind !== 'refusal' && openCodeFailureOf(raw)) return openCodeFailurePasses(raw); // ticket 1906: OpenCode's failures are named, never guessed from their words
  if (stopKind === 'refusal' || SIGN_IN_STOP.pattern.test(raw) || SIGN_IN_SWITCH.refused.test(raw)) return false;
  if (ACCOUNTS.usage.limitText.test(raw) || detectLimitMessage(raw, now) !== null) return false;
  return AGENT_EXIT.test(raw) || stopIsRetryable(raw);
}

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();

/** The message that started the turn: the newest one of the person's that is not a bare "Continue" and that the agent did read (not queued, not paused). */
export function turnPrompt(messages: readonly Message[]): Message | undefined {
  return messages.findLast((m) => m.role === 'user' && m.parentToolUseId === undefined && m.queued !== true && m.paused === undefined && textOf(m) !== INTERRUPT.continuePrompt);
}

/** The failure itself, as Claude Code writes it into the chat ("API Error: 500 {…}"): not something the agent said. */
export const isFailureText = (text: string): boolean => /^(API Error|Error:)/i.test(text.trim());

/** Did the agent run a tool or write text since that message? */
export function turnDidWork(messages: readonly Message[]): boolean {
  const prompt = turnPrompt(messages);
  if (!prompt) return false;
  return messages.slice(messages.indexOf(prompt) + 1).some((m) => m.role === 'assistant' && m.parentToolUseId === undefined
    && m.parts.some((p) => p.type === 'tool_use' || (p.type === 'text' && p.text.trim() !== '' && !isFailureText(p.text))));
}
