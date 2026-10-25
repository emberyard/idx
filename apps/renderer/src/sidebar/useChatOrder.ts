import { useMemo } from 'react';
import { useIdx } from '../store/context';
import type { ChatListSort } from '#config';
import type { ChatSections } from '../store/selectors';
import { applyManualOrder } from './manualOrder';
import { reorderKeys, type RowReorder } from './reorder';
import { useStableOrder } from './stableOrder';

/**
 * ticket 298 / 563: one project's pinned and recent chats in the order to show: Recent (default) = recency, Manual = the ones the user moved first (their manual list, kept per
 * window), the rest in the stable recency order. A move shows at once (the reset key), activity never moves a row under the pointer.
 */
export function useChatOrder(projectId: string, sections: ChatSections, sort: ChatListSort = 'manual'): { pinnedIds: string[]; recentIds: string[]; pinned: RowReorder; recent: RowReorder } {
  // ticket 563: Recent ignores the hand-set order (the chat last sent to or answered in leads); Manual applies it. Switching shows at once.
  const set = useIdx((s) => s.nav.order.chats[projectId]);
  const manual = sort === 'manual' ? set : undefined;
  const key = `${sort}:${manual ? manual.join('\n') : ''}`;
  const pinnedIds = useStableOrder(useMemo(() => applyManualOrder(sections.pinned.map((x) => x.id), manual), [sections.pinned, key]), key); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is `manual` by value
  const recentIds = useStableOrder(useMemo(() => applyManualOrder(sections.active.map((x) => x.id), manual), [sections.active, key]), key); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    pinnedIds, recentIds,
    pinned: { list: reorderKeys.chats(projectId, 'pinned'), visible: pinnedIds },
    recent: { list: reorderKeys.chats(projectId, 'recent'), visible: recentIds },
  };
}
