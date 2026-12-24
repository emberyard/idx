import { DETAIL_LEVEL, DETAIL_LEVEL_IDS, keysFor } from '#config';
import { useMemo } from 'react';
import { useIdxStore } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import type { MenuEntry } from '../ui';
import { foldIdsOf, setAllFolds, setChatDetailLevel, useChatDetailLevel } from './detailLevel';
import { buildTimeline } from './timeline';

/**
 * ticket 247: the chat menu's Detail level choices (Summary / Normal / Everything, Use the Settings default), then Expand all and
 * Collapse all steps (offered once the chat has `DETAIL_LEVEL.minFolds` folds). A pick applies at once, for this chat only.
 */
export function useDetailLevelEntries(sessionId: string | null, open: boolean): { level: MenuEntry[]; all: MenuEntry[] } {
  const { level, own } = useChatDetailLevel(sessionId);
  const store = useIdxStore();
  return useMemo(() => {
    // ticket 1975: the folds are counted when the menu opens, never while the chat streams with it closed.
    const now = store.getState();
    const folds = open && sessionId ? foldIdsOf(buildTimeline(now.messages[sessionId] ?? EMPTY_MESSAGES, now.sessions[sessionId]?.status === 'working')).length : 0;
    return {
    level: [
      ...DETAIL_LEVEL_IDS.map((id): MenuEntry => ({
        kind: 'item', id: `detail-${id}`, label: DETAIL_LEVEL.labels[id], description: DETAIL_LEVEL.hints[id], checked: id === level,
        disabled: !sessionId, onSelect: () => { if (sessionId) setChatDetailLevel(sessionId, id); },
      })),
      { kind: 'separator', id: 'sep-detail' },
      { kind: 'item', id: 'detail-default', label: DETAIL_LEVEL.copy.useDefault, disabled: !own || !sessionId, onSelect: () => { if (sessionId) setChatDetailLevel(sessionId, null); } },
    ],
    all: folds >= DETAIL_LEVEL.minFolds && sessionId ? [
      { kind: 'item', id: 'expand-all', label: DETAIL_LEVEL.copy.expandAll, keys: keysFor('folds.expandAll'), onSelect: () => {
        const live = store.getState();
        setAllFolds(sessionId, buildTimeline(live.messages[sessionId] ?? EMPTY_MESSAGES, live.sessions[sessionId]?.status === 'working'), true);
      } },
      { kind: 'item', id: 'collapse-all', label: DETAIL_LEVEL.copy.collapseAll, keys: keysFor('folds.collapseAll'), onSelect: () => {
        const live = store.getState();
        setAllFolds(sessionId, buildTimeline(live.messages[sessionId] ?? EMPTY_MESSAGES, live.sessions[sessionId]?.status === 'working'), false);
      } },
    ] : [],
  };
  }, [level, own, open, sessionId, store]);
}
