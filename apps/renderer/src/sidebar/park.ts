import { useEffect } from 'react';
import type { Session } from '../host/rpc';
import { useIdx } from '../store/context';
import { waitingChats } from '../store/needsYou';
import { parseParked, usePrefs } from '../theme/prefs';

/*
 * Chats an older build parked ("Done with this") keep a local flag (`prefs.parked`). Nothing parks a chat now: the flag is only read,
 * and cleared when the chat waits on you or starts working.
 */

const write = (next: Record<string, number>): void => usePrefs.getState().update({ parked: parseParked(next) });

export function unparkChats(ids: readonly string[]): void {
  const next = { ...usePrefs.getState().parked };
  for (const id of ids) delete next[id];
  write(next);
}

/**
 * The chats a bulk park would take: live, not pinned, not parked, not working or waiting on you, and with no activity for `days` days.
 * Pure (the clock is passed in); `projectIds` limits it to the projects listed in the sidebar.
 */
export function parkCandidates(sessions: readonly Session[], blocked: ReadonlySet<string>, parked: Readonly<Record<string, number>>, projectIds: ReadonlySet<string>, days: number, now: number, dayMs: number): Session[] {
  const before = now - days * dayMs;
  return sessions
    .filter((x) => !x.archived && x.kind !== 'shell' && !x.pinned && parked[x.id] === undefined && x.status !== 'working' && !blocked.has(x.id)
      && projectIds.has(x.projectId) && x.lastEventAt < before)
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

/** Which parked chats must come back: the ones that now wait on you or work. Pure. */
export function toUnpark(parked: Readonly<Record<string, number>>, sessions: Readonly<Record<string, Pick<Session, 'status'> | undefined>>, blocked: ReadonlySet<string>): string[] {
  return Object.keys(parked).filter((id) => blocked.has(id) || sessions[id]?.status === 'working');
}

/** One per window (app/BackgroundEngines): clear the park flag of a chat that waits on you or starts working, so it is back in its list for good. */
export function useAutoUnpark(): void {
  const parked = usePrefs((p) => p.parked);
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  useEffect(() => {
    if (Object.keys(parked).length === 0) return;
    const blocked = new Set(waitingChats({ sessions, attention, permissions, pendingArchive }).map((w) => w.sessionId));
    const back = toUnpark(parked, sessions, blocked);
    if (back.length > 0) unparkChats(back);
  }, [parked, sessions, attention, permissions, pendingArchive]);
}
