import { INTERRUPT } from '#config';
import { create } from 'zustand';
import type { Message } from '../host/rpc';

/** ticket 221: which chat's "Stop this turn?" confirm is open (one at a time; it belongs to that chat's composer). */
export const useStopConfirm = create<{ sessionId: string | null; open(id: string): void; close(): void }>((set) => ({
  sessionId: null,
  open: (sessionId) => set({ sessionId }),
  close: () => set({ sessionId: null }),
}));

/**
 * ticket 221: should Esc ask before stopping? A turn that has run a while, or has started tool work, asks; one that
 * only just began (no tool yet) stops at once, because there is nothing to lose.
 */
export function needsStopConfirm(messages: readonly Message[], now: number): boolean {
  let promptAt = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.queued && !m.parts.some((p) => p.type === 'tool_result')) { promptAt = i; break; }
  }
  if (promptAt < 0) return true;
  const started = messages[promptAt]!.ts;
  const tools = messages.slice(promptAt + 1).some((m) => m.parts.some((p) => p.type === 'tool_use'));
  return tools || now - started >= INTERRUPT.confirmAfterMs;
}

/** The messages sent mid-turn that the turn has not taken yet. */
export const queuedMessages = (messages: readonly Message[]): Message[] => messages.filter((m) => m.role === 'user' && m.queued === true);
