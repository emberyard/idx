import { RESTART_RESUME, URGENT_ATTENTION_KINDS } from '#config';
import { isTryLane, tryHideRev } from '../compare/tryHide';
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
 * ticket 1159: `session.status === 'needs_you'` alone DOES count (as a question): a chat the CLI says is waiting is never calm. A leftover `error` status with no
 * item is still a dismissed error and stays out. A finished reply (`done`) never waits on you.
 * The unit is the chat: three requests in one chat are one waiting chat.
 * ticket 1923: two things that stopped quietly are in the list too, so nothing stops unseen: a message of yours that was not sent ('unsent', the
 * window's own copy), and a working chat the host's one stuck rule calls silent ('quiet'). Neither blocks the chat: `waitCauseOf` leaves them out.
 */

export type WaitCause = (typeof URGENT_ATTENTION_KINDS)[number];
export type StallCause = 'quiet' | 'unsent';

export interface WaitingChat {
  session: Session;
  sessionId: string;
  projectId: string;
  /** Why it waits: its newest urgent attention item's kind, else a pending request's. */
  cause: WaitCause | StallCause;
  /** When the chat started waiting (the oldest urgent item or request). */
  since: number;
  /** The newest request first (the one to show); empty when the chat waits on an error or a terminal prompt. */
  requests: Permission[];
  /** The newest urgent attention item (its summary is the line to show when there is no request). */
  attention: AttentionItem | undefined;
}

/** `permissions` and `pendingArchive` may be left out by a caller that has none (a test, a title). */
export type WaitFacts = Pick<IdxState, 'sessions' | 'attention'> & Partial<Pick<IdxState, 'permissions' | 'pendingArchive' | 'quiet' | 'outgoing'>>;

/** A message not sent, else a silent turn; null when the chat has neither. */
function stallOf(s: WaitFacts, session: Session): Omit<WaitingChat, 'session' | 'sessionId' | 'projectId'> | null {
  const unsent = s.outgoing?.[session.id]?.find((o) => o.state === 'failed');
  if (unsent) return { cause: 'unsent', since: unsent.at, requests: [], attention: undefined };
  // ticket 1959: the host's paused rows: the window has no copy of these.
  if (session.unsent !== undefined) return { cause: 'unsent', since: session.lastEventAt, requests: [], attention: undefined };
  const lastAt = s.quiet?.[session.id];
  // Anything newer than what the host saw ends the silence at once, before its next look.
  if (lastAt === undefined || session.status !== 'working' || session.lastEventAt > lastAt) return null;
  return { cause: 'quiet', since: lastAt, requests: [], attention: undefined };
}

const URGENT: ReadonlySet<string> = new Set(URGENT_ATTENTION_KINDS);
export const isUrgentAttention = (a: Pick<AttentionItem, 'kind'>): boolean => URGENT.has(a.kind);

/** A chat that may be listed at all: the same rule the sidebar uses for its rows. */
const listed = (x: Session, pendingArchive: NonNullable<WaitFacts['pendingArchive']>): boolean => !x.archived && !pendingArchive[x.id] && x.kind !== 'shell' && !isTryLane(x.id);

export const causeOf = (p: Permission): WaitCause => (p.isQuestion === true || p.tool === 'AskUserQuestion' || p.elicitation !== undefined ? 'question' : 'permission');

/** The facts about ONE chat that decide whether it waits: its urgent attention items and its pending requests. */
export type OneChatFacts = Pick<IdxState, 'attention'> & Partial<Pick<IdxState, 'permissions' | 'pendingArchive'>>;

/**
 * Whether one listed chat waits on you, and why. The single rule (see the top of this file); `waitingChats` and every one-chat reader
 * (whose turn it is, a row's dot, the status line) call this, so a chat can never be "Needs you" in one place and calm in another.
 */
function waitOf(session: Session, items: readonly AttentionItem[], requestsIn: readonly Permission[]): (Omit<WaitingChat, 'session' | 'sessionId' | 'projectId' | 'cause'> & { cause: WaitCause }) | null {
  const urgent = session.status === 'working' ? [] : items;
  const requests = [...requestsIn].sort((a, b) => b.ts - a.ts);
  // ticket 1159: a chat whose own status is needs_you is waiting for a go-ahead even when its attention item is gone (dismissed, not yet synced)
  // and no request card is held: it must never be drawn idle. Cause 'question' ("Needs you", answer glyph) is the honest fallback.
  const statusOnly = session.status === 'needs_you' && urgent.length === 0 && requests.length === 0;
  // A chat a restart cut off that was not carried on by itself waits for you (the plain reason is the mark's own line; Continue is its action).
  // Switched off, stopped by you and waiting for a limit reset are not here (`RESTART_RESUME.needsYouSkip`). A working chat never waits.
  const held = session.restartInterrupt?.held;
  const restartHold = held !== undefined && !session.restartInterrupt?.seen && !RESTART_RESUME.needsYouSkip.includes(held) && session.status !== 'working' && urgent.length === 0 && requests.length === 0 && !statusOnly;
  if (urgent.length === 0 && requests.length === 0 && !statusOnly && !restartHold) return null;
  // ticket 1959: one that waits for its terminal tab has not failed: it reads as Needs you.
  if (restartHold) return { cause: held === 'terminal' ? 'question' : 'error', since: session.restartInterrupt?.at ?? session.lastEventAt, requests: [], attention: undefined };
  const newest = [...urgent].sort((a, b) => b.since - a.since)[0];
  const since = statusOnly ? session.lastEventAt : Math.min(...urgent.map((a) => a.since), ...requests.map((p) => p.ts));
  const cause: WaitCause = statusOnly ? 'question' : newest && URGENT_ATTENTION_KINDS.includes(newest.kind as WaitCause) ? (newest.kind as WaitCause) : requests[0] ? causeOf(requests[0]) : 'permission';
  return { cause, since, requests, attention: newest };
}

/** Why one chat waits on you (null = it does not). Same rule as the Needs you list, for one chat. */
export function waitCauseOf(s: OneChatFacts, session: Session): WaitCause | null {
  if (!listed(session, s.pendingArchive ?? {})) return null;
  const items = s.attention.filter((a) => a.sessionId === session.id && isUrgentAttention(a));
  return waitOf(session, items, s.permissions?.[session.id] ?? [])?.cause ?? null;
}

/**
 * the whole list, worked out once for the same store slices. A page with 60 open projects and 3,000 chats asked for it hundreds of times per change
 * (each project row, each section, each count), each time reading every chat. Same inputs (the very same objects, and the same hidden Try lanes) = the same answer.
 */
let kept: { quiet: WaitFacts['quiet']; outgoing: WaitFacts['outgoing']; sessions: WaitFacts['sessions']; attention: WaitFacts['attention']; permissions: WaitFacts['permissions']; pendingArchive: WaitFacts['pendingArchive']; hide: number; list: readonly WaitingChat[] } | null = null;
function allWaiting(s: WaitFacts): readonly WaitingChat[] {
  const hide = tryHideRev();
  if (kept && kept.sessions === s.sessions && kept.attention === s.attention && kept.permissions === s.permissions && kept.pendingArchive === s.pendingArchive && kept.quiet === s.quiet && kept.outgoing === s.outgoing && kept.hide === hide) return kept.list;
  const urgent = new Map<string, AttentionItem[]>();
  for (const a of s.attention) if (isUrgentAttention(a)) (urgent.get(a.sessionId) ?? urgent.set(a.sessionId, []).get(a.sessionId)!).push(a);
  const out: WaitingChat[] = [];
  for (const session of Object.values(s.sessions)) {
    if (!listed(session, s.pendingArchive ?? {})) continue;
    const w: Omit<WaitingChat, 'session' | 'sessionId' | 'projectId'> | null = waitOf(session, urgent.get(session.id) ?? [], s.permissions?.[session.id] ?? []) ?? stallOf(s, session);
    if (w) out.push({ session, sessionId: session.id, projectId: session.projectId, ...w });
  }
  const list = out.sort((a, b) => a.since - b.since || a.sessionId.localeCompare(b.sessionId));
  kept = { quiet: s.quiet, outgoing: s.outgoing, sessions: s.sessions, attention: s.attention, permissions: s.permissions, pendingArchive: s.pendingArchive, hide, list };
  return list;
}

/** Every chat waiting on you, oldest first. `projectIds` limits it to those projects. */
export function waitingChats(s: WaitFacts, projectIds?: readonly string[]): WaitingChat[] {
  const all = allWaiting(s);
  if (!projectIds) return [...all];
  const only = new Set(projectIds);
  return all.filter((w) => only.has(w.projectId));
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

/** The previous waiting chat. None in front, or the current chat is not waiting: the newest. */
export function prevWaiting(s: WaitFacts, currentSessionId: string | null): WaitingChat | null {
  const all = waitingChats(s);
  if (all.length === 0) return null;
  const i = all.findIndex((w) => w.sessionId === currentSessionId);
  if (i < 0) return all.at(-1) ?? null;
  return all[(i - 1 + all.length) % all.length] ?? null;
}
