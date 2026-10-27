import { create } from 'zustand';
import type { Message } from '../host/rpc';

/** ticket 221: which chat's "Stop this turn?" confirm is open (one at a time; it belongs to that chat's composer). */
export const useStopConfirm = create<{ sessionId: string | null; open(id: string): void; close(): void }>((set) => ({
  sessionId: null,
  open: (sessionId) => set({ sessionId }),
  close: () => set({ sessionId: null }),
}));

/** The messages sent mid-turn that the turn has not taken yet. */
export const queuedMessages = (messages: readonly Message[]): Message[] => messages.filter((m) => m.role === 'user' && m.queued === true);
