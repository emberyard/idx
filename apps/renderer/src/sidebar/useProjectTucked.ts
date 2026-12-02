import { useContext, useMemo, useRef } from 'react';
import { SidebarHold } from './stableOrder';
import { useIdx } from '../store/context';
import { projectChats } from '../store/selectors';
import { waitingChats } from '../store/needsYou';
import { projectTucked, tuckClock, tuckMsOf } from '../store/tuckAway';
import { usePrefs } from '../theme/prefs';
import { keptIn } from './listKeep';

/**
 * ticket 1571: true while every chat of this project is tucked away (idle, nothing working or waiting) and the person has not opened it by hand since its
 * newest activity. The project then shows closed, whatever its stored fold says; the stored fold is never changed, so new activity opens it again by itself.
 * Never touches the project tabs or the project list.
 */
/** ticket 1571: `now` held still while the sidebar is held (pointer or focus in it), so nothing folds under the pointer. */
export function useTuckNow(now: number): number {
  const holding = useContext(SidebarHold);
  const lastFree = useRef<number | null>(null);
  const t = tuckClock(holding, now, lastFree.current);
  if (!holding) lastFree.current = now;
  return t;
}

export function useProjectTucked(projectId: string, activeSession: string | null, nowRaw: number): boolean {
  const now = useTuckNow(nowRaw);
  const sessions = useIdx((s) => s.sessions);
  const pending = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const snoozes = useIdx((s) => s.snoozes);
  const days = usePrefs((p) => p.tuckAwayDays);
  const marks = usePrefs((p) => p.turnMarks);
  const openedAt = usePrefs((p) => p.tuckOpened[projectId]);
  return useMemo(() => {
    const afterMs = tuckMsOf(days);
    if (afterMs === null) return false;
    const own = projectChats({ sessions, pendingArchive: pending }, projectId);
    if (own.length === 0) return false;
    const waiting = new Set(waitingChats({ sessions, attention, permissions, pendingArchive: pending }).map((w) => w.sessionId));
    const keep = {
      waiting,
      unread: new Set(attention.filter((a) => a.kind === 'done').map((a) => a.sessionId)),
      flagged: new Set(Object.keys(marks).filter((id) => marks[id]?.flagAt !== undefined)),
      snoozed: new Set(Object.keys(snoozes)),
      front: new Set([...(activeSession ? [activeSession] : []), ...keptIn(projectId)]),
    };
    return projectTucked(own, { afterMs, now }, keep, openedAt);
  }, [sessions, pending, attention, permissions, snoozes, days, marks, openedAt, projectId, activeSession, now]);
}
