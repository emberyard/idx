import { useMemo } from 'react';
import { usePrefs } from '../theme/prefs';
import { useIdx, useIdxStore } from './context';
import type { IdxState } from './store';
import { lastUserAt, reminderAt, turnFor, type TurnInfo } from './turn';
import { pruneMarks, type TurnMark } from './turnMarks';

/**
 * A token must not rebuild the header. The turn reads status, attention, and requests, not the transcript,
 * except the last time you wrote when a flag is set. The string changes only when one of those changes.
 */
function turnSig(s: IdxState, sessionId: string, flagged: boolean): string {
  const session = s.sessions[sessionId];
  if (!session) return '';
  const perms = s.permissions[sessionId];
  const first = perms?.[0];
  const att = s.attention.filter((a) => a.sessionId === sessionId).map((a) => a.kind).join(',');
  const profile = session.profileId ? s.profiles.find((p) => p.id === session.profileId) : undefined;
  return [
    session.status, session.kind, session.providerSessionId ?? '', session.handoff ? 'h' : '',
    session.lastEventAt, session.lastActivityAt ?? '', session.restartInterrupt ?? '', session.archived ? 'a' : '',
    first ? `${perms!.length}:${first.id}:${first.tool}:${first.isQuestion ? 1 : 0}` : '0',
    s.pendingArchive[sessionId] ? 'p' : '',
    att,
    profile ? `${profile.id}:${profile.provider}:${profile.kind}` : '',
    flagged ? String(lastUserAt(s.messages[sessionId]) ?? '') : '',
  ].join('|');
}

/** ticket 502: whose turn it is for one chat (null for a plain shell or an unknown chat). `now` only matters for a due reminder. */
export function useTurn(sessionId: string | null, now: number = Date.now()): TurnInfo | null {
  const store = useIdxStore();
  const marks = usePrefs((s) => s.turnMarks);
  const flagged = sessionId !== null && marks[sessionId]?.flagAt !== undefined;
  const sig = useIdx((s) => (sessionId ? turnSig(s, sessionId, flagged) : ''));
  return useMemo(() => {
    if (!sessionId) return null;
    const s = store.getState();
    const session = s.sessions[sessionId];
    if (!session) return null;
    const permissions = s.permissions[sessionId];
    const archiving = s.pendingArchive[sessionId];
    return turnFor({
      attention: s.attention,
      messages: { [session.id]: s.messages[session.id] ?? [] },
      profiles: s.profiles,
      permissions: permissions ? { [session.id]: permissions } : {},
      pendingArchive: archiving ? { [session.id]: archiving } : {},
    }, session, marks, now);
  }, [sig, sessionId, marks, now, store, flagged]);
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
