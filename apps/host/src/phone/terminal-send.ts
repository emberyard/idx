import { CHAT_SYNC, PHONE_REMOTE } from '@idx/protocol/config';
import { cleanPasteText } from '../sessions/terminal-paste.js';

/**
 * IDX-1662: what a chat open as a Claude terminal needs to know before a phone's words are typed into it. ONE function, used by the phone
 * guard (before the call) and by the session service (again, at the moment of typing), so the two can never disagree.
 */
export interface TerminalFacts {
  /** The chat's stored mode (null = Ask first). */
  mode: string | null;
  /** The mode Claude's own status line shows on the terminal screen now (null = none seen). */
  screenMode: string | null;
  /** A Run-without-asking question is on the screen. */
  bypassPrompt: boolean;
  /** The chat's account is billed per token. */
  metered: boolean;
}

/** Modes a phone may send to: the phone's own list without Run without asking (a send cannot carry that confirmation). */
const SENDABLE = new Set<string>(PHONE_REMOTE.modes.filter((m) => m !== 'bypass'));

/** Claude Code's own status-line words for a mode on the terminal screen (last one shown wins). Heuristic: the chat's stored mode is checked too. */
const SCREEN_MODES: readonly (readonly [string, string])[] = [
  ['bypass permissions on', 'bypass'], ['accept edits on', 'accept-edits'], ['plan mode on', 'plan'], ['auto mode on', 'auto'],
];
export function screenModeOf(screen: string): string | null {
  const tail = screen.slice(-4000).toLowerCase();
  let at = -1; let mode: string | null = null;
  for (const [label, m] of SCREEN_MODES) { const i = tail.lastIndexOf(label); if (i > at) { at = i; mode = m; } }
  return mode;
}

/** The plain reason a phone's `text` may not be typed into this terminal chat, or null when it may. Nothing is rewritten. */
export function terminalSendRefusal(text: string, facts: TerminalFacts): string | null {
  const first = cleanPasteText(text).normalize('NFKC').trimStart().charAt(0);
  if (first !== '' && CHAT_SYNC.phoneTerminal.inputPrefixes.includes(first)) return CHAT_SYNC.phoneTerminal.prefix(first);
  if (facts.bypassPrompt || !SENDABLE.has(facts.mode ?? 'ask') || (facts.screenMode !== null && !SENDABLE.has(facts.screenMode))) return CHAT_SYNC.phoneTerminal.mode;
  if (facts.metered) return CHAT_SYNC.phoneTerminal.metered;
  return null;
}
