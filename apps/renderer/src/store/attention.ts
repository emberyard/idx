import { ATTENTION_STATE, type AttentionReasonId, type AttentionStateId } from '#config';
import { useMemo } from 'react';
import type { Session } from '../host/rpc';
import { usePrefs } from '../theme/prefs';
import { useIdx } from './context';
import type { IdxState } from './store';
import { isTryLane, tryHideRev, useTryHideRev } from '../compare/tryHide';
import { type WaitingChat, waitingChats } from './needsYou';
import { isUnread } from './selectors';
import { useWaitingChats } from './useWaiting';
import { chatAgentsOf, runningChatAgents } from '../chat/chatAgents';

/*
 * ticket 617 / ticket 630: the ONE attention state of a chat, for every surface. Pure: everything it reads is passed in. The first state that applies:
 *   needs_you  a request (approve), a question (answer) or an error, from needsYou.ts (ticket 822: only where the person has something to act on; the Observer's Stuck / Failing never make a chat needs_you, they have their own mark)
 *   running    the CLI is working on a turn
 *   snoozed    the person snoozed it (ticket 698; the host's `chat_snoozes`); hidden in the "N snoozed" fold, its dot waits until it wakes
 *   parked     the person said Done with this (prefs.parked); hidden in the "N parked" fold
 *   new_reply  a turn finished while the person was not looking (the host's unread `done` item; clears when seen)
 *   quiet      nothing pending
 * Only needs_you is loud (amber / red). Visuals: `ATTENTION_VISUAL` (ui/attentionVisual.ts). ticket 636: every surface reads it: the sidebar,
 * the project tabs (`needsYouByProject`), the window title and the Dock badge (`useNeedsYouList`, reported to main), the terminal edge
 * flash (needs_you only) and OS notifications (needs_you; a finished reply only when "Notify when a chat finishes" is on).
 */
export interface ChatAttention { state: AttentionStateId; reason: AttentionReasonId | null; /** When the needs_you condition began (ms), else null. */ since: number | null }
export interface AttentionFacts {
  session: Pick<Session, 'status'>;
  /** The chat's entry in the Needs you list (needsYou.ts), if it waits. */
  waiting?: Pick<WaitingChat, 'cause' | 'since'> | undefined;
  unread: boolean;
  parked: boolean;
  /** ticket 698: snoozed (a snooze never hides a chat that needs you or works: those states win above). */
  snoozed?: boolean | undefined;
  /** ticket 1399: programs this chat started on its own are still running (a detached lane, a job): the chat reads Working. */
  agentsRunning?: boolean | undefined;
}

const BY_CAUSE: Readonly<Record<WaitingChat['cause'], AttentionReasonId>> = { permission: 'approve', question: 'answer', error: 'error', quiet: 'quiet', unsent: 'unsent' };

export function chatAttention(f: AttentionFacts): ChatAttention {
  if (f.waiting) return { state: 'needs_you', reason: BY_CAUSE[f.waiting.cause] ?? 'answer', since: f.waiting.since };
  if (f.session.status === 'working' || f.agentsRunning) return { state: 'running', reason: null, since: null };
  if (f.snoozed) return { state: 'snoozed', reason: null, since: null };
  if (f.parked) return { state: 'parked', reason: null, since: null };
  if (f.unread) return { state: 'new_reply', reason: null, since: null };
  return { state: 'quiet', reason: null, since: null };
}
export const isLoud = (a: Pick<ChatAttention, 'state'>): boolean => ATTENTION_STATE.states[a.state].loud;

/** One chat's attention state from the store, the Observer and the person's prefs. */
export function useChatAttention(sessionId: string): ChatAttention {
  const session = useIdx((s) => s.sessions[sessionId]);
  const unread = useIdx((s) => isUnread(s, sessionId));
  const waiting = useNeedsYouWaiting(sessionId);
  const parked = usePrefs((p) => p.parked[sessionId] !== undefined);
  const snoozed = useIdx((s) => s.snoozes[sessionId] !== undefined);
  const agentsRunning = useIdx((s) => runningChatAgents(chatAgentsOf(s, sessionId)).length > 0);
  return useMemo(() => chatAttention({ session: session ?? { status: 'idle' }, waiting, unread, parked, snoozed, agentsRunning }), [session, waiting, unread, parked, snoozed, agentsRunning]);
}

/** The waiting list is computed once per store change for every row (cached on its inputs), not once per row. */
let cache: { key: readonly unknown[]; byId: Map<string, WaitingChat> } | null = null;
function waitingById(st: Parameters<typeof waitingChats>[0] & { sessions: unknown; attention: unknown; permissions?: unknown; pendingArchive?: unknown; quiet?: unknown; outgoing?: unknown }): Map<string, WaitingChat> {
  const key = [st.sessions, st.attention, st.permissions, st.pendingArchive, st.quiet, st.outgoing, tryHideRev()];
  if (cache && cache.key.every((k, i) => k === key[i])) return cache.byId;
  cache = { key, byId: new Map(waitingChats(st).map((w) => [w.sessionId, w])) };
  return cache.byId;
}
export function useNeedsYouWaiting(sessionId: string): WaitingChat | undefined {
  return useIdx((s) => waitingById(s).get(sessionId));
}

/** One entry of the single Needs you list: a waiting chat (needsYou.ts). ticket 822: Observer findings (Stuck, Failing) are not entries: there is nothing to act on. */
export interface NeedsYouEntry { sessionId: string; projectId: string; session: Session; reason: AttentionReasonId; since: number; waiting: WaitingChat }

/** The single Needs you list: every waiting chat, oldest first, so a new item appends at the bottom and nothing moves under the pointer. */
export function needsYouList(waiting: readonly WaitingChat[]): NeedsYouEntry[] {
  return waiting
    .map((w) => ({ sessionId: w.sessionId, projectId: w.projectId, session: w.session, reason: BY_CAUSE[w.cause] ?? 'answer', since: w.since, waiting: w }))
    .sort((a, b) => a.since - b.since || a.sessionId.localeCompare(b.sessionId));
}

/** ticket 636: the single Needs you list for this window, from the store (one memo per change). */
export function useNeedsYouList(): NeedsYouEntry[] {
  const waiting = useWaitingChats();
  return useMemo(() => needsYouList(waiting), [waiting]);
}

/**
 * ticket 1163: how many chats need you. The ONE number: the sidebar group, its Inbox row, the header pill, the palette section, the project tabs, the
 * window title and the Dock badge all read `useNeedsYouList()` or this, never a count of their own (guarded by `needsYouSites.test.ts`).
 */
export function useNeedsYouCount(): number {
  return useNeedsYouList().length;
}

/** ticket 636: how many chats of each project need you (from the single list); a project with none is absent. */
export function needsYouByProject(list: readonly Pick<NeedsYouEntry, 'projectId'>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of list) out.set(e.projectId, (out.get(e.projectId) ?? 0) + 1);
  return out;
}

/**
 * ticket 652: the roll-up of many chats into one mark. Needs you anywhere wins; else any new reply (an unread finished turn) shows the ink dot;
 * else nothing. Counts say how many chats are behind the mark (for its words). Running, parked and quiet chats add nothing.
 */
export interface Rollup { state: 'needs_you' | 'new_reply'; count: number; /** ticket 1264: the three dots of a folded group: waiting on you (not failed), failed, new replies. */ waiting?: number; failed?: number; fresh?: number }
export function rollupOf(states: Iterable<Pick<ChatAttention, 'state'> & Partial<Pick<ChatAttention, 'reason'>>>): Rollup | null {
  let needs = 0; let fresh = 0; let failed = 0;
  for (const a of states) { if (a.state === 'needs_you') { needs++; if (a.reason === 'error') failed++; } else if (a.state === 'new_reply') fresh++; }
  const parts = { waiting: needs - failed, failed, fresh };
  return needs > 0 ? { state: 'needs_you', count: needs, ...parts } : fresh > 0 ? { state: 'new_reply', count: fresh, ...parts } : null;
}

/**
 * ticket 652: every listed chat's attention state, by project, from the same facts a chat row reads (`useChatAttention`), so a project's mark
 * and its chats' dots always agree. Archived, being-archived and shell rows are not chats in the sidebar and are left out.
 */
export function attentionByProject(f: {
  sessions: Readonly<Record<string, Session>>; pendingArchive: Readonly<Record<string, unknown>>; waiting: ReadonlyMap<string, WaitingChat>;
  unread: ReadonlySet<string>; parked: Readonly<Record<string, unknown>>; snoozed?: Readonly<Record<string, unknown>>;
}): Map<string, ChatAttention[]> {
  const out = new Map<string, ChatAttention[]>();
  for (const x of Object.values(f.sessions)) {
    if (x.archived || f.pendingArchive[x.id] || x.kind === 'shell' || isTryLane(x.id)) continue;
    const a = chatAttention({ session: x, waiting: f.waiting.get(x.id), unread: f.unread.has(x.id), parked: f.parked[x.id] !== undefined, snoozed: f.snoozed?.[x.id] !== undefined });
    const list = out.get(x.projectId);
    if (list) list.push(a); else out.set(x.projectId, [a]);
  }
  return out;
}

const unreadIds = (attention: IdxState['attention']): Set<string> => new Set(attention.filter((a) => a.kind === 'done' && !a.seen).map((a) => a.sessionId));

/**
 * the map is worked out once per change for the whole window. Every project row, tab and section asks for it, and each used to build its own
 * (60 rows x 3,000 chats = 180,000 states per change). The same slices (the very same objects) give the same map.
 */
let kept: { key: readonly unknown[]; map: Map<string, ChatAttention[]> } | null = null;
function attentionByProjectOnce(sessions: IdxState['sessions'], pendingArchive: IdxState['pendingArchive'], attention: IdxState['attention'], waiting: ReadonlyMap<string, WaitingChat>, parked: ReturnType<typeof usePrefs.getState>['parked'], snoozed: IdxState['snoozes'], hideRev: number): Map<string, ChatAttention[]> {
  const key = [sessions, pendingArchive, attention, waiting, parked, snoozed, hideRev];
  if (kept && kept.key.every((k, i) => k === key[i])) return kept.map;
  kept = { key, map: attentionByProject({ sessions, pendingArchive, waiting, unread: unreadIds(attention), parked, snoozed }) };
  return kept.map;
}

/** ticket 652: one memo per change: projectId -> its chats' attention states. */
export function useAttentionByProject(): Map<string, ChatAttention[]> {
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const waiting = useIdx((s) => waitingById(s));
  const parked = usePrefs((p) => p.parked);
  const snoozed = useIdx((s) => s.snoozes);
  const hideRev = useTryHideRev();
  return useMemo(() => attentionByProjectOnce(sessions, pendingArchive, attention, waiting, parked, snoozed, hideRev), [sessions, pendingArchive, attention, waiting, parked, snoozed, hideRev]);
}

/** ticket 652: the roll-up of the given projects' chats (one project for a tab or a row, several for a folded section). */
export function rollupFor(byProject: ReadonlyMap<string, readonly ChatAttention[]>, projectIds: Iterable<string>): Rollup | null {
  const all: ChatAttention[] = [];
  for (const id of projectIds) all.push(...(byProject.get(id) ?? []));
  return rollupOf(all);
}
