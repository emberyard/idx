import { CHAT_TERMINAL } from '#config';
import type { Session } from '../host/rpc';

/** ticket 468: what the `Chat | Terminal` switch in a chat's header does for this chat. */
export type ChatTerminalToggle =
  | { state: 'hidden' }
  | { state: 'offered'; hint: string }
  /** Shown but not pickable; `reason` is the one-line why (tooltip). */
  | { state: 'disabled'; hint: string; reason: string };

type Subject = Pick<Session, 'kind' | 'providerSessionId' | 'status'> & { handedOff: boolean };

/**
 * ticket 115 (Claude) / ticket 468 (Gemini, Grok, Cursor): the same conversation in the chat view or in the CLI's own terminal.
 * - Claude is always offered (a chat with nothing said yet starts in the terminal under an id the app picks).
 * - Gemini, Grok and Cursor resume a stored conversation, so they need a first reply (the provider id) and a quiet chat: stopping
 *   the chat's process mid-reply would cut the reply. Once the terminal holds the chat the switch is always offered, so the way back is never blocked.
 * - Antigravity is only a terminal and Shell sessions are not chats: no switch. A popped-out chat window has no switch either.
 */
export function chatTerminalToggle(s: Subject, o: { inViewWindow: boolean }): ChatTerminalToggle {
  if (o.inViewWindow) return { state: 'hidden' };
  if (s.kind !== 'claude' && s.kind !== 'gemini' && s.kind !== 'grok' && s.kind !== 'cursor') return { state: 'hidden' };
  if (s.kind === 'gemini' && s.providerSessionId?.startsWith('agy:')) return { state: 'hidden' };
  const hint = CHAT_TERMINAL.copy.hint(CHAT_TERMINAL.name[s.kind]!);
  if (s.kind === 'claude' || s.handedOff) return { state: 'offered', hint };
  if (s.providerSessionId === undefined) return { state: 'disabled', hint, reason: CHAT_TERMINAL.copy.notStarted };
  if (s.status === 'working') return { state: 'disabled', hint, reason: CHAT_TERMINAL.copy.working };
  if (s.status === 'needs_you') return { state: 'disabled', hint, reason: CHAT_TERMINAL.copy.needsYou };
  return { state: 'offered', hint };
}
