import { LIFECYCLE } from '#config';
import { create } from 'zustand';
import type { Session } from '../host/rpc';
import { nestedUnder } from '../sidebar/nest';
import type { IdxState } from '../store/store';
import { waitingChats } from '../store/needsYou';
import { usePrefs } from '../theme/prefs';

/*
 * ticket 1903: finished results you have not judged. A result is the host's `done` item: it goes on Good, a follow-up or Mark all, never because the chat was
 * looked at (ticket 1918). The chat in front stays in the list while it is in front (`held`), so the list and the bar do not jump under the reader.
 */
export interface ReviewRow { session: Session; projectId: string; /** When it finished. */ at: number }

interface ReviewState {
  /** The result being looked at: it was unread when it came to the front. */
  held: { sessionId: string; at: number } | null;
  /** How many results this walk has already gone through (for "2 of 7"). */
  pass: number;
  /** Put off in this walk (Later): they come round again once the others are done, and are not counted twice. */
  later: readonly string[];
  /** The result Good, next is opening: it keeps the count going when it arrives. */
  going: string | null;
  /** ticket 1931: the person is going through results they started from the Inbox: only then does the bar show. */
  walking: boolean;
  unsent: readonly string[];
  /** A result just opened from the list: the chat shows its last request at the top once. */
  landing: { sessionId: string; nonce: number } | null;
}
export const useReview = create<ReviewState>(() => ({ held: null, pass: 0, later: [], going: null, walking: false, unsent: [], landing: null }));

type Facts = Pick<IdxState, 'sessions' | 'projects' | 'attention' | 'permissions' | 'pendingArchive' | 'snoozes'>;
const NONE: { has(id: string): boolean } = { has: () => false };

/** The results to review, newest first. A worker's result is its lead's to bring in, so it is not a row; a chat that works or waits on you is in its own group. */
export function reviewRows(s: Facts, held: ReviewState['held'], parked: Readonly<Record<string, unknown>> = usePrefs.getState().parked): ReviewRow[] {
  const at = new Map<string, number>();
  for (const a of s.attention) if (a.kind === 'done') at.set(a.sessionId, a.since);
  if (held && !at.has(held.sessionId)) at.set(held.sessionId, held.at);
  if (at.size === 0) return [];
  const waiting = new Set(waitingChats(s).map((w) => w.sessionId));
  const out: ReviewRow[] = [];
  for (const [id, since] of at) {
    const x = s.sessions[id];
    const p = x ? s.projects[x.projectId] : undefined;
    if (!x || !p || p.archived || x.archived || s.pendingArchive[id] || x.kind === 'shell' || x.status === 'working' || waiting.has(id)) continue;
    if (s.snoozes[id] || parked[id] || nestedUnder(x, s, NONE)) continue;
    // Marked unread again (Later, or by hand) it is as old as its answer, so it keeps its place instead of leading the list.
    out.push({ session: x, projectId: x.projectId, at: Math.min(since, x.lastActivityAt ?? since) });
  }
  return out.sort((a, b) => b.at - a.at || a.session.id.localeCompare(b.session.id));
}

/** The one Good, next opens: the row under the result in front, else the first of the rest, the ones put off last; null when nothing else is left. */
export function nextReview(rows: readonly ReviewRow[], held: ReviewState['held'], later: readonly string[] = useReview.getState().later): ReviewRow | null {
  const others = rows.filter((r) => r.session.id !== held?.sessionId);
  const fresh = others.filter((r) => !later.includes(r.session.id));
  const rest = fresh.length > 0 ? fresh : others;
  if (rest.length === 0) return null;
  if (!held) return rest[0]!;
  const at = rows.find((r) => r.session.id === held.sessionId)?.at ?? held.at;
  return rest.find((r) => r.at < at || (r.at === at && r.session.id > held.sessionId)) ?? rest[0]!;
}

/** The chat opens with its last request at the top (once). */
export function landOn(sessionId: string): void {
  useReview.setState((r) => ({ landing: { sessionId, nonce: (r.landing?.nonce ?? 0) + 1 } }));
}

/** A result opened from outside (a notification, the Dock): its arrival does not start the count over. */
export function keepWalk(sessionId: string): void {
  if (useReview.getState().held?.sessionId !== sessionId) useReview.setState({ going: sessionId });
}

/** ticket 1960: the chats whose box holds words or files not sent yet (written by the message box). */
export function noteUnsent(sessionId: string, unsent: boolean): void {
  if (useReview.getState().unsent.includes(sessionId) === unsent) return;
  useReview.setState((r) => ({ unsent: unsent ? [...r.unsent.filter((x) => x !== sessionId), sessionId] : r.unsent.filter((x) => x !== sessionId) }));
}

// ticket 1992: every window shares the saved draft, so another window sending or typing it moves the mark here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key?.startsWith(LIFECYCLE.draftKeyPrefix)) noteUnsent(e.key.slice(LIFECYCLE.draftKeyPrefix.length), e.newValue !== null);
  });
}

/** The bar asks the chat's message box to send what it holds and move on. */
export const SEND_NEXT_EVENT = 'idx:review-send';

/** The chat in front changed (or its unread mark did). */
export function noteFront(front: string | null, unreadAt: number | null): void {
  const st = useReview.getState();
  if (front !== null && st.held?.sessionId === front) {
    if (unreadAt !== null && unreadAt !== st.held.at) useReview.setState({ held: { sessionId: front, at: unreadAt } });
    return;
  }
  const arrived = front !== null && front === st.going;
  const walking = arrived && st.walking;
  if (front !== null && unreadAt !== null) useReview.setState({ held: { sessionId: front, at: unreadAt }, walking, ...(arrived ? {} : { pass: 0, later: [] }), going: null });
  else if (st.held || (st.going && front !== null && !arrived)) useReview.setState({ held: null, walking: false, ...(st.going ? {} : { pass: 0, later: [] }) });
}

/** "Good" from a row or the look at it: the result in front moves on like the bar's button, any other one just leaves the list. */
export function markGood(actions: { reviewNext(): void; dismissAttention(sessionId: string): Promise<void> }, sessionId: string): void {
  if (useReview.getState().held?.sessionId === sessionId) { actions.reviewNext(); return; }
  void actions.dismissAttention(sessionId);
}
