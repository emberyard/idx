import type { Session } from '../host/rpc';
import type { BrowserTab } from '../host/preload';
import { waitingChats } from '../store/needsYou';
import type { IdxState, TerminalTab } from '../store/store';

/*
 * ticket 598: what a project has open right now, and which of its chats are finished. Pure: the clock is passed in.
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

export type OpenNowKind = 'browser' | 'terminal' | 'server' | 'chat';
export interface OpenNowRow {
  kind: OpenNowKind;
  id: string;
  label: string;
  /** Idle age in ms; null = the app has no time for it (said so, never 0). */
  idleMs: number | null;
  /** Which words the age takes: a chat is idle since its last event, a page was loaded at a time. */
  ageKind: 'idle' | 'loaded' | 'none';
  /** Chats: whether Put away applies (not working, not waiting, not pinned...). */
  closable: boolean;
}

export const idleMs = (since: number | null, now: number): number | null => (since === null || since <= 0 ? null : Math.max(0, now - since));

export function browserRows(tabs: readonly BrowserTab[], newTabLabel: string, now: number): OpenNowRow[] {
  return tabs.map((t) => ({ kind: 'browser', id: t.id, label: t.title || t.url || newTabLabel, idleMs: idleMs(t.loadedAt, now), ageKind: t.loadedAt ? 'loaded' : 'none', closable: true}));
}

export function chatRows(s: Facts, projectId: string, now: number): OpenNowRow[] {
  const finished = new Set(finishedChats(s, projectId).map((x) => x.id));
  return Object.values(s.sessions)
    .filter((x) => x.projectId === projectId && !x.archived && x.kind !== 'shell' && !s.snoozes[x.id] && !s.pendingArchive[x.id])
    .sort((a, b) => b.lastEventAt - a.lastEventAt || a.id.localeCompare(b.id))
    .map((x) => ({ kind: 'chat' as const, id: x.id, label: x.title, idleMs: idleMs(x.lastEventAt, now), ageKind: 'idle' as const, closable: finished.has(x.id) }));
}
