import { useMemo, useRef } from 'react';
import { useIdx, useIdxStore } from '../store/context';
import type { ChatListSort } from '#config';
import type { Session } from '../host/rpc';
import { byActivity, type ChatSections } from '../store/selectors';
import { applyManualOrder } from './manualOrder';
import { reorderKeys, type RowReorder } from './reorder';
import { useStableOrder } from './stableOrder';
import { usePrefs } from '../theme/prefs';
import { sortByTurn, turnRanks } from './turnSort';

/** ticket 617 / ticket 653: the listed chats in the chosen order: `recent` (Activity, the default) is newest real activity first; `created` keeps creation order. */
export const orderedActive = (active: readonly Session[], sort: ChatListSort): string[] =>
  (sort === 'recent' ? [...active].sort(byActivity) : active).map((x) => x.id);

/**
 * ticket 298 / 563: one project's pinned and recent chats in the order to show: The pinned group = the ones the user moved first (their list, kept per window), the rest in the sort's order; the unpinned chats follow
 * the chosen sort only (ticket 1650: Pin is the only hand control). A move shows at once (the reset key), activity never moves a row under the pointer.
 */
export function useChatOrder(projectId: string, sections: ChatSections, sort: ChatListSort = 'manual'): { pinnedIds: string[]; recentIds: string[]; pinned: RowReorder; recent: RowReorder } {
  // ticket 1650: only the pinned group reads the hand-set order. A move shows at once (it is in the key).
  const set = useIdx((s) => s.nav.order.chats[projectId]);
  // Chats that already exist when the list first renders (including ones folded into Put away) are not "just started".
  // ticket 1349: read once, not subscribed. A selector joining every chat id ran in each open project's row on every store update (a streaming
  // chat updates it about 60 times a second). The row still renders when the chats arrive: it reads `s.sessions` below.
  const store = useIdxStore();
  const known = useRef<Set<string> | null>(null);
  if (known.current === null) { const ids = Object.keys(store.getState().sessions); if (ids.length > 0) known.current = new Set(ids); }
  const manual = set; // ticket 1650: the hand-set order is read for the pinned group only; unpinned chats follow the sort
  // ticket 617: parking or bringing back a chat is a deliberate move too: it shows at once, in the chat's own place (never appended at the end).
  const key = `${sort}:${manual ? manual.join('\n') : ''}|${sections.parked.map((x) => x.id).join('\n')}`; // ticket 698: a snooze is not in the key: a chat that wakes joins like any returning row (appended while the pointer or focus is in the sidebar, in place after it leaves)
  // ticket 599: "Your turn first" ranks the recent chats by whose turn it is; pinned chats keep their place.
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const profiles = useIdx((s) => s.profiles);
  const permissions = useIdx((s) => s.permissions);
  const marks = usePrefs((p) => p.turnMarks);
  const pinnedIds = useStableOrder(useMemo(() => applyManualOrder(sections.pinned.map((x) => x.id), manual), [sections.pinned, key]), key, { newOnTop: true, ...(known.current ? { known: known.current } : {}) }); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is `manual` by value
  const recentIds = useStableOrder(useMemo(() => {
    const ids = orderedActive(sections.active, sort); // ticket 1650: no hand-placed place for an unpinned chat
    return sort === 'turn' ? sortByTurn(ids, turnRanks(ids, { sessions, attention, profiles, permissions }, marks)) : ids;
  }, [sections.active, sort, sessions, attention, profiles, permissions, marks]), key, { newOnTop: true, ...(known.current ? { known: known.current } : {}) }); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    pinnedIds, recentIds,
    pinned: { list: reorderKeys.chats(projectId, 'pinned'), visible: pinnedIds },
    recent: { list: reorderKeys.chats(projectId, 'recent'), visible: recentIds },
  };
}
