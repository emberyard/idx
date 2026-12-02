import type { Session } from '../host/rpc';
import { type WaitFacts, waitingChats } from '../store/needsYou';

/**
 * ticket 617: a chat that had to be listed from past the cap (it was in front, working or waiting on you) stays listed for this window's life,
 * so switching away never makes a row vanish under the pointer. Per list (a project id, or 'quick' for Chats); only grows; never stored.
 */
const kept = new Map<string, Set<string>>();

/** Note the chats of one list that must show right now, and return everything kept for it. */
export function keepListed(list: string, chats: readonly Session[], s: WaitFacts, current: string | null): ReadonlySet<string> {
  const waiting = new Set(waitingChats(s).map((w) => w.sessionId));
  return keepIds(list, chats.flatMap((x) => (x.id === current || x.status === 'working' || waiting.has(x.id) ? [x.id] : [])));
}

/** Add these ids to one list's kept set; returns the set. */
export function keepIds(list: string, ids: Iterable<string>): ReadonlySet<string> {
  let set = kept.get(list);
  if (!set) { set = new Set(); kept.set(list, set); }
  for (const id of ids) set.add(id);
  return set;
}

/** Tests only. */
export const resetKept = (): void => kept.clear();

/** ticket 1571: what one list has kept so far, read only (the sets only ever grow in `keepIds`). */
export const keptIn = (list: string): ReadonlySet<string> => kept.get(list) ?? new Set<string>();
