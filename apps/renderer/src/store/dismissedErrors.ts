import { create } from 'zustand';

/**
 * ticket 1753: a failed chat whose red Needs you mark the person cleared. Keyed by chat; the value is the error text it was cleared for, so a
 * different later failure is not hidden. Display only: the host's attention item is what actually goes; the chat and its text stay.
 */
interface DismissedErrors {
  bySession: Record<string, string>;
  mark(sessionId: string, message: string): void;
  clear(sessionId: string): void;
}

export const useDismissedErrors = create<DismissedErrors>((set) => ({
  bySession: {},
  mark: (sessionId, message) => set((s) => (s.bySession[sessionId] === message ? s : { bySession: { ...s.bySession, [sessionId]: message } })),
  clear: (sessionId) => set((s) => {
    if (!(sessionId in s.bySession)) return s;
    const { [sessionId]: _gone, ...rest } = s.bySession;
    return { bySession: rest };
  }),
}));
