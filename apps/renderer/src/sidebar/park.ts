import { CHAT_LIST } from '#config';
import { useEffect } from 'react';
import type { Session } from '../host/rpc';
import { useIdx } from '../store/context';
import { waitingChats } from '../store/needsYou';
import { sessionLabel } from '../store/selectors';
import { parseParked, usePrefs } from '../theme/prefs';
import { toast } from '../ui';

/*
 * ticket 617 park ("Done with this"): a chat leaves the lists for the "N parked chats" fold at the end of its list. Nothing is archived, stopped
 * or deleted, so the chat stays fully alive: it comes back by itself (the flag is cleared) when it waits on you or starts working. Local only
 * (`prefs.parked`, the same storage as come-back flags), shared by every window of the app.
 */

const write = (next: Record<string, number>): void => usePrefs.getState().update({ parked: parseParked(next) });

/** Park these chats now. Returns the flags as they were, for Undo. */
export function parkChats(ids: readonly string[], at: number = Date.now()): Record<string, number> {
  const before = usePrefs.getState().parked;
  const next = { ...before };
  for (const id of ids) next[id] = at;
  write(next);
  return before;
}

export function unparkChats(ids: readonly string[]): void {
  const next = { ...usePrefs.getState().parked };
  for (const id of ids) delete next[id];
  write(next);
}

export const isParked = (id: string): boolean => usePrefs.getState().parked[id] !== undefined;

/**
 * Take back the parks this operation wrote, and only those. A later park of the same chat, or of another chat, keeps its own time.
 * Replacing the whole map would drop that later park.
 */
function undoParkAt(ids: readonly string[], at: number): void {
  const next = { ...usePrefs.getState().parked };
  let changed = false;
  for (const id of ids) if (next[id] === at) { delete next[id]; changed = true; }
  if (changed) write(next);
}

/** Park one chat, with a toast that can undo it. */
export function parkWithUndo(session: Pick<Session, 'id' | 'title'>): void {
  const at = Date.now();
  parkChats([session.id], at);
  toast({ title: CHAT_LIST.copy.parked(sessionLabel(session)), action: { label: CHAT_LIST.copy.undo, onClick: () => undoParkAt([session.id], at) } });
}

/** Park many chats (the bulk dialog), with one toast that can undo all of them. */
export function parkManyWithUndo(ids: readonly string[]): void {
  if (ids.length === 0) return;
  const at = Date.now();
  parkChats(ids, at);
  toast({ title: CHAT_LIST.copy.parkedMany(ids.length), action: { label: CHAT_LIST.copy.undo, onClick: () => undoParkAt(ids, at) } });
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
