import { create } from 'zustand';

// The repair itself is shared with the phone apps (packages/protocol/src/replay-repair.ts); this file keeps the window's raw-view switch.
export { repairAfterWords, repairReplays, type RepairedTranscript } from '@idx/protocol/replay-repair';

/** Chats shown as stored ("Show raw transcript"), for this window's life. Per chat; the repaired view is the default. */
export const useRawTranscript = create<{ raw: Readonly<Record<string, true>>; toggle(sessionId: string): void }>((set) => ({
  raw: {},
  toggle: (sessionId) => set((s) => {
    const raw = { ...s.raw };
    if (raw[sessionId]) delete raw[sessionId]; else raw[sessionId] = true;
    return { raw };
  }),
}));
