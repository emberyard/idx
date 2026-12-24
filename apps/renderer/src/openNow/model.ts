import type { Session } from '../host/rpc';
import { waitingChats } from '../store/needsYou';
import type { IdxState, TerminalTab } from '../store/store';

/*
 * ticket 598: which of a project's chats are finished, and which terminals are its panel's. Pure.
 * "Finished" = not working, not waiting on the person, not pinned, not already put away, not archived, not the chat in front, not a plain shell.
 */

type Facts = Pick<IdxState, 'sessions' | 'attention' | 'permissions' | 'pendingArchive' | 'snoozes' | 'activeSessionByProject' | 'terminals'>;

/** The project's chats that can be put away in one go (oldest activity first). */
export function finishedChats(s: Facts, projectId: string): Session[] {
  const blocked = new Set(waitingChats({ sessions: s.sessions, attention: s.attention, permissions: s.permissions, pendingArchive: s.pendingArchive }).map((w) => w.sessionId));
  const front = s.activeSessionByProject[projectId] ?? null;
  return Object.values(s.sessions)
    .filter((x) => x.projectId === projectId && !x.archived && x.kind !== 'shell' && !x.pinned && x.status !== 'working'
      && !blocked.has(x.id) && !s.snoozes[x.id] && !s.pendingArchive[x.id] && x.id !== front)
    .sort((a, b) => a.lastEventAt - b.lastEventAt || a.id.localeCompare(b.id));
}

/** The project's terminals that live in the right panel (a chat's own terminal belongs to the chat). */
export const panelTerminals = (s: { terminals: Readonly<Record<string, readonly TerminalTab[]>> }, projectId: string): TerminalTab[] => (s.terminals[projectId] ?? []).filter((t) => t.inChat !== true);
