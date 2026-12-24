import { ALL_CHATS, RENDERER } from '#config';
import { useMemo } from 'react';
import { create } from 'zustand';
import type { Session } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { waitingChats } from '../store/needsYou';
import { activityAt } from '../store/selectors';
import type { IdxState } from '../store/store';
import { usePrefs } from '../theme/prefs';
import type { TurnMark } from '../store/turnMarks';

/** The facts the Settled rule reads (ALL_CHATS.settleIdleMs). */
export interface SettleFacts {
  waiting: ReadonlySet<string>;
  unread: ReadonlySet<string>;
  /** Chats in front of a window or column: never folded away under the reader. */
  front: ReadonlySet<string>;
  snoozed: ReadonlySet<string>;
  marks: Readonly<Record<string, TurnMark>>;
  /** Chat id -> when its own pull request merged (the host's `session.mergedPrs`). */
  merged: ReadonlyMap<string, number>;
  now: number;
}

/** Tests of other features use fixed old fixture times; they turn the rule off (test/setup.ts) and the Settled tests turn it on. */
export const SETTLE_RULE = { on: true };

/** ticket 1264: is this chat settled (finished and quiet)? Pure. Never while it works, waits on you or has a reply you have not read. */
export function isSettled(x: Pick<Session, 'id' | 'status' | 'pinned' | 'archived' | 'kind' | 'lastActivityAt' | 'createdAt'>, f: SettleFacts): boolean {
  if (!SETTLE_RULE.on || x.archived || x.pinned || x.kind === 'shell' || x.status === 'working') return false;
  if (f.waiting.has(x.id) || f.unread.has(x.id) || f.front.has(x.id) || f.snoozed.has(x.id) || f.marks[x.id]?.flagAt !== undefined) return false;
  const at = activityAt(x);
  if (f.now - at >= ALL_CHATS.settleIdleMs) return true;
  const mergedAt = f.merged.get(x.id);
  return mergedAt !== undefined && at <= mergedAt + ALL_CHATS.settleMergedQuietMs && f.now - at >= ALL_CHATS.settleMergedQuietMs;
}

/** The host's merged-PR chats, read once per window by the sidebar (SettledSection) and shared with every list. */
export const useMergedPrs = create<{ merged: ReadonlyMap<string, number> }>(() => ({ merged: new Map() }));

type St = Pick<IdxState, 'sessions' | 'attention' | 'permissions' | 'pendingArchive' | 'snoozes' | 'activeSessionByProject' | 'columns'>;
/** The chats in front of this window: the one open in each project and every chat in a column. */
export function frontSessionIds(st: Pick<IdxState, 'activeSessionByProject' | 'columns'>): Set<string> {
  const front = new Set<string>(Object.values(st.activeSessionByProject).filter((v): v is string => typeof v === 'string'));
  for (const cols of Object.values(st.columns)) for (const c of cols.slots) if (typeof c === 'string') front.add(c);
  return front;
}
export function settleFacts(st: St, marks: Readonly<Record<string, TurnMark>>, merged: ReadonlyMap<string, number>, now: number): SettleFacts {
  const front = frontSessionIds(st);
  return {
    waiting: new Set(waitingChats(st).map((w) => w.sessionId)),
    unread: new Set(st.attention.filter((a) => a.kind === 'done' && !a.seen).map((a) => a.sessionId)),
    front, snoozed: new Set(Object.keys(st.snoozes)), marks, merged, now,
  };
}

/** The settled chats of this window's store (every project). Pure. */
export function settledIds(st: St, marks: Readonly<Record<string, TurnMark>>, merged: ReadonlyMap<string, number>, now: number): Set<string> {
  const f = settleFacts(st, marks, merged, now);
  const out = new Set<string>();
  for (const x of Object.values(st.sessions)) if (!st.pendingArchive[x.id] && isSettled(x, f)) out.add(x.id);
  return out;
}

/** Keys and lists outside React read the same rule. */
export const settledNow = (st: St): Set<string> => settledIds(st, usePrefs.getState().turnMarks, useMergedPrs.getState().merged, Date.now());

const EMPTY: ReadonlySet<string> = new Set();
/** The settled chat ids, re-judged when the store changes and every age tick. Same set object while nothing changes (memoised lists stay put). */
export function useSettledIds(): ReadonlySet<string> {
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const snoozes = useIdx((s) => s.snoozes);
  const activeSessionByProject = useIdx((s) => s.activeSessionByProject);
  const columns = useIdx((s) => s.columns);
  const marks = usePrefs((p) => p.turnMarks);
  const merged = useMergedPrs((m) => m.merged);
  const now = useNow(RENDERER.ageTickMs);
  const ids = useMemo(() => settledIds({ sessions, attention, permissions, pendingArchive, snoozes, activeSessionByProject, columns }, marks, merged, now),
    [sessions, attention, permissions, pendingArchive, snoozes, activeSessionByProject, columns, marks, merged, now]);
  const key = [...ids].sort().join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- same ids, same set
  return useMemo(() => (ids.size === 0 ? EMPTY : ids), [key]);
}
