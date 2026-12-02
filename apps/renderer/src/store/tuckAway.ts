import { DAY_MS, resolveTuckAwayDays } from '#config';
import type { Session } from '../host/rpc';

/*
 * ticket 1571: tucking idle chats away. Pure display rules from a chat's last activity: nothing is written to the chat, nothing is stopped, archived or
 * deleted, and a chat with new activity is out of the fold again by itself. The sidebar lists (`chatSections`, the Chats list, the project line) ask here.
 */

/** The idle time after which a chat is tucked away; null = Never. */
export const tuckMsOf = (days: number | null | undefined): number | null => { const d = resolveTuckAwayDays(days); return d === 0 ? null : d * DAY_MS; };

/** What keeps a chat out of the fold, as sets of chat ids. */
export interface TuckKeep {
  waiting: ReadonlySet<string>;
  unread: ReadonlySet<string>;
  flagged: ReadonlySet<string>;
  snoozed: ReadonlySet<string>;
  /** The chat in front, and the chats listed earlier in this window's life (`listKeep`). */
  front: ReadonlySet<string>;
}
export interface TuckRule { afterMs: number; now: number }

const lastAt = (x: Pick<Session, 'lastActivityAt' | 'createdAt'>): number => x.lastActivityAt ?? x.createdAt;

/**
 * True when the chat has been idle for MORE than `afterMs` (exactly at the limit is not yet idle; a clock that moved back makes a chat look newer, never older)
 * and nothing keeps it listed: working, waiting on you, an unread reply, flagged, pinned, snoozed, in front, or listed earlier in this window's life.
 */
export function chatTucked(x: Pick<Session, 'id' | 'pinned' | 'status' | 'lastActivityAt' | 'createdAt'>, rule: TuckRule, keep: TuckKeep): boolean {
  if (x.pinned || x.status === 'working') return false;
  if (keep.waiting.has(x.id) || keep.unread.has(x.id) || keep.flagged.has(x.id) || keep.snoozed.has(x.id) || keep.front.has(x.id)) return false;
  return rule.now - lastAt(x) > rule.afterMs;
}

/**
 * A project shows closed when it has chats, every one of them is tucked away, and the person has not opened it by hand since its newest activity.
 * `openedAt` is when the person opened it by hand (prefs `tuckOpened`). Not hidden, not removed: one click opens it.
 */
export function projectTucked(chats: readonly Pick<Session, 'id' | 'pinned' | 'status' | 'lastActivityAt' | 'createdAt'>[], rule: TuckRule, keep: TuckKeep, openedAt: number | undefined): boolean {
  if (chats.length === 0 || !chats.every((x) => chatTucked(x, rule, keep))) return false;
  const newest = Math.max(...chats.map(lastAt));
  return !(openedAt !== undefined && openedAt > newest);
}

/**
 * ticket 1571: the clock the rule reads. While the pointer or keyboard focus is in the sidebar (the stable-order hold) it stays at the last value seen
 * outside the hold, so a chat that crosses the limit does not move into the fold under the pointer; the hold ends and the clock catches up.
 */
export const tuckClock = (holding: boolean, now: number, lastFree: number | null): number => (holding && lastFree !== null ? Math.min(lastFree, now) : now);
