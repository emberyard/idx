import { CHAT_LIST, resolveChatIdleHideHours, resolveProjectQuietDays } from '#config';
import { restartCuts, type RunList } from '@idx/protocol/run-watch';
import { create } from 'zustand';
import type { Session } from '../host/rpc';
import { activityAt } from './selectors';

/**
 * ticket 1571: two display rules, pure and never stored.
 * 1. An idle chat (no activity for `CHAT_LIST.idleHideHours`) is not listed in the sidebar; it stays in All chats and search.
 * 2. A quiet project (no chat activity for `CHAT_LIST.projectQuietDays`) folds into one closed group at the bottom of the projects list.
 * Nothing is archived, parked, snoozed or deleted and no flag is written: the rule is recomputed from the last activity every time, so a chat
 * or project is back the moment something happens in it or a chat in it is opened.
 * Never idle, whatever the age: working; waiting on the person; a reply not yet read; a live helper or background job (or the host cannot say);
 * pinned; in front; an unsent draft.
 * ticket 1686: "listed earlier in this window's life" (listKeep) is NOT an idle exemption. It only lets a row past the list's cap; as an exemption it kept every chat
 * that was ever in front or working in a window open for days, so nothing ever left. Not vanishing under the pointer is the sidebar hold (useIdleSystem).
 */

/** Tests of other features use fixed old fixture times; they turn the rule off (test/setup.ts) and the ticket 1571 tests turn it on. */
export const IDLE_RULE = { on: true };

/**
 * Chats that have a live helper or background job, from the host's one running list (`restartCuts`: the things a restart would cut, proven alive).
 * null = the list has not answered yet: unknown, so nothing is treated as idle. The window's own tracked background shells (`own`) join the host's
 * answer, which also covers a Run watch switched Off (the list is then empty).
 */
export const useIdleRuns = create<{ busy: ReadonlySet<string> | null }>(() => ({ busy: null }));
export function busyChats(list: RunList | null, own: Iterable<string>): ReadonlySet<string> | null {
  if (list === null) return null;
  const ids = new Set<string>(own);
  if (list.enabled) for (const c of restartCuts(list.items)) if (c.sessionId) ids.add(c.sessionId);
  return ids;
}

export interface IdleFacts {
  now: number;
  idleMs: number;
  quietMs: number;
  /** Chats with a live helper or background job; null = unknown. */
  busy: ReadonlySet<string> | null;
  /** Chats in front of this window (the open one of each project, every column). */
  front: ReadonlySet<string>;
  waiting: ReadonlySet<string>;
  unread: ReadonlySet<string>;
  /** The chats kept for one list (listKeep): opened or working earlier in this window's life. */
  kept(list: string): ReadonlySet<string> | undefined;
  /** An unsent draft in the chat's box. */
  draft(id: string): boolean;
}

type ChatFacts = Pick<Session, 'id' | 'projectId' | 'status' | 'pinned' | 'lastActivityAt' | 'createdAt'>;

export const idleMsOf = (hours: number | null): number => resolveChatIdleHideHours(hours) * 3_600_000;
export const quietMsOf = (days: number | null): number => resolveProjectQuietDays(days) * 86_400_000;

/** True when something about the chat means it must stay listed whatever its age. `list` = the list the chat is shown in (a project id, or 'quick'). */
export function isExempt(x: ChatFacts, f: IdleFacts, list: string = x.projectId): boolean {
  // The host not answering yet is unknown: it keeps a chat from being called idle, but it is not a reason to list every chat (`isLiveChat`).
  return f.busy === null || isActiveChat(x, f);
}

/** ticket 1686: something is happening in or around the chat right now (or it is yours to finish). Never the window's memory of what was listed. */
export function isActiveChat(x: ChatFacts, f: IdleFacts): boolean {
  if (x.status === 'working' || x.pinned) return true;
  if (f.waiting.has(x.id) || f.unread.has(x.id) || f.front.has(x.id)) return true;
  if (f.busy?.has(x.id) === true) return true;
  return f.draft(x.id);
}

/** Something is happening in or around the chat (or it is yours to finish): it is listed even past the list's cap. Unknown does not count here. */
export function isLiveChat(x: ChatFacts, f: IdleFacts, list: string = x.projectId): boolean {
  if (isActiveChat(x, f)) return true;
  return f.kept(list)?.has(x.id) === true;
}

/** Idle = old enough and nothing exempts it. A clock that went back never hides anything. */
export function isIdleChat(x: ChatFacts, f: IdleFacts, list: string = x.projectId): boolean {
  if (!IDLE_RULE.on || f.busy === null) return false;
  if (f.now - activityAt(x) < f.idleMs) return false;
  return !isActiveChat(x, f);
}

/**
 * Quiet = every chat of the project is older than the quiet window (a project without chats counts from when it was added) and none is exempt.
 * A pinned project, and the project in front, never fold.
 */
export function isQuietProject(p: { id: string; pinned: boolean; createdAt: number }, chats: readonly ChatFacts[], f: IdleFacts, frontProject: string | null): boolean {
  if (!IDLE_RULE.on || f.busy === null || p.pinned || p.id === frontProject) return false;
  const newest = chats.length > 0 ? Math.max(...chats.map(activityAt)) : p.createdAt;
  if (f.now - newest < f.quietMs) return false;
  return !chats.some((x) => isExempt(x, f));
}

/** The default settings read as numbers (for tests and the hook). */
export const idleDefaults = { hours: CHAT_LIST.idleHideHours, days: CHAT_LIST.projectQuietDays };
