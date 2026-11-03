import { URGENT_ATTENTION_KINDS } from '#config';
import type { AttentionItem, Permission, Session } from '../host/rpc';
import type { IdxState } from './store';

/*
 * ticket 410: the ONE definition of "waiting for you". The sidebar rail and project badges, the project tabs, the Projects page,
 * the project browser, the approvals rail and its sheet, the window title and the chat lists all read this file; a test
 * (`needsYouSites.test.ts`) fails when another file counts on its own.
 *
 * A chat waits on you when it is a live, listed chat (not archived, not mid-Undo, not a plain shell) AND either
 *   - a request (permission, question, plan, form) is pending for it in the store (its card is the action), or
 *   - the host holds an urgent attention item for it (permission, question, error: `URGENT_ATTENTION_KINDS`) AND the chat is not working.
 * ticket 822: a working chat never waits on an item. A turn that is running has nothing to act on, so a leftover or mid-turn item (a failed
 * background job, an error flag from an earlier step, a stale permission) stays silent until the turn stops; only a pending request,
 * which is on screen with its buttons, can make a running chat wait. Bypass chats get no requests, so they never wait mid-turn.
 * `session.status` alone never counts: the host derives the attention item from the status, so a status left behind with no
 * item is a dismissed error (or a stale flag) and must not stay in the count. A finished reply (`done`) never waits on you.
 * The unit is the chat: three requests in one chat are one waiting chat.
 */

export type WaitCause = (typeof URGENT_ATTENTION_KINDS)[number];

export interface WaitingChat {
  session: Session;
  sessionId: string;
  projectId: string;
  /** Why it waits: its newest urgent attention item's kind, else a pending request's. */
  cause: WaitCause;
  /** When the chat started waiting (the oldest urgent item or request). */
  since: number;
  /** The newest request first (the one to show); empty when the chat waits on an error or a terminal prompt. */
  requests: Permission[];
  /** The newest urgent attention item (its summary is the line to show when there is no request). */
  attention: AttentionItem | undefined;
}

/** `permissions` and `pendingArchive` may be left out by a caller that has none (a test, a title). */
export type WaitFacts = Pick<IdxState, 'sessions' | 'attention'> & Partial<Pick<IdxState, 'permissions' | 'pendingArchive'>>;

const URGENT: ReadonlySet<string> = new Set(URGENT_ATTENTION_KINDS);
export const isUrgentAttention = (a: Pick<AttentionItem, 'kind'>): boolean => URGENT.has(a.kind);

/** A chat that may be listed at all: the same rule the sidebar uses for its rows. */
const listed = (x: Session, pendingArchive: NonNullable<WaitFacts['pendingArchive']>): boolean => !x.archived && !pendingArchive[x.id] && x.kind !== 'shell';

const causeOf = (p: Permission): WaitCause => (p.isQuestion === true || p.tool === 'AskUserQuestion' || p.elicitation !== undefined ? 'question' : 'permission');

/** Every chat waiting on you, oldest first. `projectIds` limits it to those projects. */
export function waitingChats(s: WaitFacts, projectIds?: readonly string[]): WaitingChat[] {
  const urgent = new Map<string, AttentionItem[]>();
  for (const a of s.attention) if (isUrgentAttention(a)) (urgent.get(a.sessionId) ?? urgent.set(a.sessionId, []).get(a.sessionId)!).push(a);
  const out: WaitingChat[] = [];
  for (const session of Object.values(s.sessions)) {
    if (!listed(session, s.pendingArchive ?? {}) || (projectIds && !projectIds.includes(session.projectId))) continue;
    const items = session.status === 'working' ? [] : (urgent.get(session.id) ?? []);
    const requests = [...(s.permissions?.[session.id] ?? [])].sort((a, b) => b.ts - a.ts);
    if (items.length === 0 && requests.length === 0) continue;
    const newest = [...items].sort((a, b) => b.since - a.since)[0];
    const since = Math.min(...items.map((a) => a.since), ...requests.map((p) => p.ts));
    const cause: WaitCause = newest && URGENT_ATTENTION_KINDS.includes(newest.kind as WaitCause) ? (newest.kind as WaitCause) : requests[0] ? causeOf(requests[0]) : 'permission';
    out.push({ session, sessionId: session.id, projectId: session.projectId, cause, since, requests, attention: newest });
  }
  return out.sort((a, b) => a.since - b.since || a.sessionId.localeCompare(b.sessionId));
}

/** How many chats wait on you (all, or in `projectIds`). */
export const waitingCount = (s: WaitFacts, projectIds?: readonly string[]): number => waitingChats(s, projectIds).length;

/** Waiting chats per project, one pass. */
export function waitingByProject(s: WaitFacts): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of waitingChats(s)) m.set(w.projectId, (m.get(w.projectId) ?? 0) + 1);
  return m;
}

/** True for one chat. */
export const isChatWaiting = (s: WaitFacts, sessionId: string): boolean => waitingChats(s).some((w) => w.sessionId === sessionId);

/** The next waiting chat after `currentSessionId`, round the oldest-first list; null when none wait. */
export function nextWaiting(s: WaitFacts, currentSessionId: string | null): WaitingChat | null {
  const all = waitingChats(s);
  if (all.length === 0) return null;
  const i = all.findIndex((w) => w.sessionId === currentSessionId);
  return all[(i + 1) % all.length] ?? null;
}
