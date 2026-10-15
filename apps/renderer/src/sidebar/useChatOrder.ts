import { useMemo } from 'react';
import { useIdx } from '../store/context';
import type { ChatSections } from '../store/selectors';
import { applyManualOrder } from './manualOrder';
import { reorderKeys, type RowReorder } from './reorder';
import { useStableOrder } from './stableOrder';

/**
 * ticket 298: one project's pinned and recent chats in the order to show: the ones the user moved first (their manual list, kept per
 * window), the rest in the stable recency order. A move shows at once (the reset key), activity never moves a row under the pointer.
 */
export function useChatOrder(projectId: string, sections: ChatSections): { pinnedIds: string[]; recentIds: string[]; pinned: RowReorder; recent: RowReorder } {
  const manual = useIdx((s) => s.nav.order.chats[projectId]);
  const key = manual ? manual.join('\n') : '';
  const pinnedIds = useStableOrder(useMemo(() => applyManualOrder(sections.pinned.map((x) => x.id), manual), [sections.pinned, key]), key); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is `manual` by value
  const recentIds = useStableOrder(useMemo(() => applyManualOrder(sections.active.map((x) => x.id), manual), [sections.active, key]), key); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    pinnedIds, recentIds,
    pinned: { list: reorderKeys.chats(projectId, 'pinned'), visible: pinnedIds },
    recent: { list: reorderKeys.chats(projectId, 'recent'), visible: recentIds },
  };
}
