import { CHAT_SYNC, CHAT_TERMINAL, PHONE_REMOTE } from '@idx/protocol/config';
import type { Profile, Session } from '@idx/protocol/schemas';

/**
 * IDX-1592 (area 4): why a chat cannot take a message from a phone, told before the person types. ONE function for the chat list and the
 * chat itself, so the two always agree. It mirrors what the host refuses for a message to a chat open as a terminal
 * (`sendToTerminal` + `terminalSendRefusal`, apps/host): another CLI's terminal, a mode a phone cannot send to, a billed account. The words are
 * the host's own (`CHAT_SYNC.phoneTerminal`), so the reason on the phone is the reason the Mac would give. A chat in the chat view is not
 * refused for these (the phone's mode change and Run-without-asking confirmation have their own rules), so it never gets a tag.
 * Not known here: whether the terminal is still open, and what the first character of a message will be (those answer on send).
 */
export type MacOnlyKind = 'terminal' | 'mode' | 'metered';
export interface MacOnly { kind: MacOnlyKind; reason: string }

/** The modes a phone may send to in a terminal: the phone's own list without Run without asking (a send cannot carry that confirmation). */
const SENDABLE = new Set<string>(PHONE_REMOTE.modes.filter((m) => m !== 'bypass'));

type Facts = Pick<Session, 'kind' | 'profileId' | 'handoff'> & { permissionMode?: Session['permissionMode'] | null | undefined };

export function macOnlyOf(session: Facts | null | undefined, profiles: readonly Pick<Profile, 'id' | 'metered'>[]): MacOnly | null {
  if (!session?.handoff?.terminalId) return null;
  if (session.kind !== 'claude') return { kind: 'terminal', reason: CHAT_SYNC.phoneTerminal.notClaude(CHAT_TERMINAL.name[session.kind] ?? 'This agent') };
  if (!SENDABLE.has(session.permissionMode ?? 'ask')) return { kind: 'mode', reason: CHAT_SYNC.phoneTerminal.mode };
  if (profiles.find((p) => p.id === session.profileId)?.metered === true) return { kind: 'metered', reason: CHAT_SYNC.phoneTerminal.metered };
  return null;
}
