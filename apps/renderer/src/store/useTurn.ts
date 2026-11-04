import { useMemo } from 'react';
import { usePrefs } from '../theme/prefs';
import { useIdx, useIdxStore } from './context';
import { reminderAt, turnFor, type TurnInfo } from './turn';
import { pruneMarks, type TurnMark } from './turnMarks';

/** ticket 502: whose turn it is for one chat (null for a plain shell or an unknown chat). `now` only matters for a due reminder. */
export function useTurn(sessionId: string | null, now: number = Date.now()): TurnInfo | null {
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => (sessionId ? s.permissions[sessionId] : undefined));
  const archiving = useIdx((s) => (sessionId ? s.pendingArchive[sessionId] : undefined));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const marks = usePrefs((s) => s.turnMarks);
  return useMemo(
    () => (session ? turnFor({
      attention, messages: { [session.id]: messages ?? [] }, profiles,
      permissions: permissions ? { [session.id]: permissions } : {}, pendingArchive: archiving ? { [session.id]: archiving } : {},
    }, session, marks, now) : null),
    [session, attention, messages, profiles, permissions, archiving, marks, now],
  );
}

/** The person's marks: flag a chat to come back to (with an optional reminder), clear it, or mark its last reply handled. */
export function useTurnMarks(): {
  flag(sessionId: string, reminderId?: string): void;
  clear(sessionId: string): void;
  handled(sessionId: string): void;
} {
  const store = useIdxStore();
  return useMemo(() => {
    const write = (sessionId: string, change: (m: TurnMark) => TurnMark): void => {
      const { turnMarks, update } = usePrefs.getState();
      update({ turnMarks: pruneMarks({ ...turnMarks, [sessionId]: change(turnMarks[sessionId] ?? {}) }) });
    };
    return {
      flag: (sessionId, reminderId = 'none') => {
        const at = Date.now();
        const remindAt = reminderAt(reminderId, at);
        write(sessionId, (m) => ({ ...(m.handledAt !== undefined ? { handledAt: m.handledAt } : {}), flagAt: at, ...(remindAt !== null ? { remindAt } : {}) }));
      },
      clear: (sessionId) => write(sessionId, (m) => (m.handledAt !== undefined ? { handledAt: m.handledAt } : {})),
      handled: (sessionId) => write(sessionId, (m) => ({ ...m, handledAt: store.getState().sessions[sessionId]?.lastEventAt ?? Date.now() })),
    };
  }, [store]);
}
