import { create } from 'zustand';

/**
 * ticket 227: which chat's Rewind panel is open (one at a time) and at which prompt. `messageId: null` = the panel is
 * still asking which prompt (opened by /rewind or Esc Esc); a prompt row's "Rewind to here" opens it at that prompt.
 */
export const useRewind = create<{ sessionId: string | null; messageId: string | null; open(sessionId: string, messageId?: string | null): void; pick(messageId: string): void; close(): void }>((set) => ({
  sessionId: null,
  messageId: null,
  open: (sessionId, messageId = null) => set({ sessionId, messageId }),
  pick: (messageId) => set({ messageId }),
  close: () => set({ sessionId: null, messageId: null }),
}));
