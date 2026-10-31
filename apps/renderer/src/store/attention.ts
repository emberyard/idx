import { ATTENTION_STATE, type AttentionReasonId, type AttentionStateId, type ObserverRuleId } from '#config';
import { useMemo } from 'react';
import type { Session } from '../host/rpc';
import { usePrefs } from '../theme/prefs';
import { useIdx } from './context';
import type { IdxState } from './store';
import { type WaitCause, type WaitingChat, waitingChats } from './needsYou';
import { useObserverStore } from './observerStore';
import { topFinding, type Finding } from './observer';
import { isUnread } from './selectors';
import { useWaitingChats } from './useWaiting';

/*
 * ticket 617 / ticket 630: the ONE attention state of a chat, for every surface. Pure: everything it reads is passed in. The first state that applies:
 *   needs_you  a request (approve), a question (answer) or an error, from needsYou.ts; or Stuck / Failing from the Observer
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
  /** The Observer's top finding for the chat, if any (only Stuck and Failing count). */
  finding?: Pick<Finding, 'rule' | 'from'> | null | undefined;
  unread: boolean;
  parked: boolean;
  /** ticket 698: snoozed (a snooze never hides a chat that needs you or works: those states win above). */
  snoozed?: boolean | undefined;
}

const BY_CAUSE: Readonly<Record<WaitCause, AttentionReasonId>> = { permission: 'approve', question: 'answer', error: 'error' };
const BY_RULE: Partial<Readonly<Record<ObserverRuleId, AttentionReasonId>>> = { stuck: 'stuck', loop: 'failing' };

export function chatAttention(f: AttentionFacts): ChatAttention {
  if (f.waiting) return { state: 'needs_you', reason: BY_CAUSE[f.waiting.cause] ?? 'answer', since: f.waiting.since };
  const r = f.finding ? BY_RULE[f.finding.rule] : undefined;
  if (r) return { state: 'needs_you', reason: r, since: f.finding!.from };
  if (f.session.status === 'working') return { state: 'running', reason: null, since: null };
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
  const finding = useObserverStore((s) => topFinding(s.byChat[sessionId] ?? []));
  const parked = usePrefs((p) => p.parked[sessionId] !== undefined);
  const snoozed = useIdx((s) => s.snoozes[sessionId] !== undefined);
  return useMemo(() => chatAttention({ session: session ?? { status: 'idle' }, waiting, finding, unread, parked, snoozed }), [session, waiting, finding, unread, parked, snoozed]);
}

/** The waiting list is computed once per store change for every row (cached on its inputs), not once per row. */
let cache: { key: readonly unknown[]; byId: Map<string, WaitingChat> } | null = null;
function waitingById(st: Parameters<typeof waitingChats>[0] & { sessions: unknown; attention: unknown; permissions?: unknown; pendingArchive?: unknown }): Map<string, WaitingChat> {
  const key = [st.sessions, st.attention, st.permissions, st.pendingArchive];
  if (cache && cache.key.every((k, i) => k === key[i])) return cache.byId;
  cache = { key, byId: new Map(waitingChats(st).map((w) => [w.sessionId, w])) };
  return cache.byId;
}
function useNeedsYouWaiting(sessionId: string): WaitingChat | undefined {
  return useIdx((s) => waitingById(s).get(sessionId));
}

/** One entry of the single Needs you list: a waiting chat (needsYou.ts) or a chat the Observer found Stuck / Failing. */
export interface NeedsYouEntry { sessionId: string; projectId: string; session: Session; reason: AttentionReasonId; since: number; waiting: WaitingChat | null; finding: Finding | null }

/**
 * The single Needs you list (ticket 630 fold of the Watch list into Needs you): every waiting chat, then every live chat the Observer found Stuck or
 * Failing that is not already waiting. Oldest first, so a new item appends at the bottom and nothing moves under the pointer.
 */
export function needsYouList(waiting: readonly WaitingChat[], findings: readonly Finding[], sessions: Readonly<Record<string, Session>>): NeedsYouEntry[] {
  const out: NeedsYouEntry[] = waiting.map((w) => ({ sessionId: w.sessionId, projectId: w.projectId, session: w.session, reason: BY_CAUSE[w.cause] ?? 'answer', since: w.since, waiting: w, finding: null }));
  const seen = new Set(out.map((e) => e.sessionId));
  for (const f of findings) {
    const r = BY_RULE[f.rule];
    const s = sessions[f.sessionId];
    if (!r || !s || s.archived || seen.has(f.sessionId)) continue;
    seen.add(f.sessionId);
    out.push({ sessionId: s.id, projectId: s.projectId, session: s, reason: r, since: f.from, waiting: null, finding: f });
  }
  return out.sort((a, b) => a.since - b.since || a.sessionId.localeCompare(b.sessionId));
}

/** ticket 636: the single Needs you list for this window, from the store and the Observer (one memo per change). */
export function useNeedsYouList(): NeedsYouEntry[] {
  const waiting = useWaitingChats();
  const findings = useObserverStore((s) => s.list);
  const sessions = useIdx((s) => s.sessions);
  return useMemo(() => needsYouList(waiting, findings, sessions), [waiting, findings, sessions]);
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
export interface Rollup { state: 'needs_you' | 'new_reply'; count: number }
export function rollupOf(states: Iterable<Pick<ChatAttention, 'state'>>): Rollup | null {
  let needs = 0; let fresh = 0;
  for (const a of states) { if (a.state === 'needs_you') needs++; else if (a.state === 'new_reply') fresh++; }
  return needs > 0 ? { state: 'needs_you', count: needs } : fresh > 0 ? { state: 'new_reply', count: fresh } : null;
}

/**
 * ticket 652: every listed chat's attention state, by project, from the same facts a chat row reads (`useChatAttention`), so a project's mark
 * and its chats' dots always agree. Archived, being-archived and shell rows are not chats in the sidebar and are left out.
 */
export function attentionByProject(f: {
  sessions: Readonly<Record<string, Session>>; pendingArchive: Readonly<Record<string, unknown>>; waiting: ReadonlyMap<string, WaitingChat>;
  findings: Readonly<Record<string, readonly Finding[]>>; unread: ReadonlySet<string>; parked: Readonly<Record<string, unknown>>; snoozed?: Readonly<Record<string, unknown>>;
}): Map<string, ChatAttention[]> {
  const out = new Map<string, ChatAttention[]>();
  for (const x of Object.values(f.sessions)) {
    if (x.archived || f.pendingArchive[x.id] || x.kind === 'shell') continue;
    const a = chatAttention({ session: x, waiting: f.waiting.get(x.id), finding: topFinding(f.findings[x.id] ?? []), unread: f.unread.has(x.id), parked: f.parked[x.id] !== undefined, snoozed: f.snoozed?.[x.id] !== undefined });
    const list = out.get(x.projectId);
    if (list) list.push(a); else out.set(x.projectId, [a]);
  }
  return out;
}

const unreadIds = (attention: IdxState['attention']): Set<string> => new Set(attention.filter((a) => a.kind === 'done').map((a) => a.sessionId));

/** ticket 652: one memo per change: projectId -> its chats' attention states. */
export function useAttentionByProject(): Map<string, ChatAttention[]> {
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const waiting = useIdx((s) => waitingById(s));
  const findings = useObserverStore((s) => s.byChat);
  const parked = usePrefs((p) => p.parked);
  const snoozed = useIdx((s) => s.snoozes);
  return useMemo(() => attentionByProject({ sessions, pendingArchive, waiting, findings, unread: unreadIds(attention), parked, snoozed }), [sessions, pendingArchive, attention, waiting, findings, parked, snoozed]);
}

/** ticket 652: the roll-up of the given projects' chats (one project for a tab or a row, several for a folded section). */
export function rollupFor(byProject: ReadonlyMap<string, readonly ChatAttention[]>, projectIds: Iterable<string>): Rollup | null {
  const all: ChatAttention[] = [];
  for (const id of projectIds) all.push(...(byProject.get(id) ?? []));
  return rollupOf(all);
}
