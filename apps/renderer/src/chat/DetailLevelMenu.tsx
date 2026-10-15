import { DETAIL_LEVEL, DETAIL_LEVEL_IDS, keysFor } from '#config';
import { useMemo } from 'react';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import type { MenuEntry } from '../ui';
import { foldIdsOf, setAllFolds, setChatDetailLevel, useChatDetailLevel } from './detailLevel';
import { buildTimeline } from './timeline';

/** The chat's timeline as the transcript builds it (memoised per turn), for counting and acting on its folds. */
export function useChatFoldCount(sessionId: string | null): number {
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  return useMemo(() => foldIdsOf(buildTimeline(messages, working)).length, [messages, working]);
}

/**
 * ticket 247: the chat menu's Detail level choices (Summary / Normal / Everything, Use the Settings default), then Expand all and
 * Collapse all steps (offered once the chat has `DETAIL_LEVEL.minFolds` folds). A pick applies at once, for this chat only.
 */
export function useDetailLevelEntries(sessionId: string | null): { level: MenuEntry[]; all: MenuEntry[] } {
  const { level, own } = useChatDetailLevel(sessionId);
  const folds = useChatFoldCount(sessionId);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  return useMemo(() => ({
    level: [
      ...DETAIL_LEVEL_IDS.map((id): MenuEntry => ({
        kind: 'item', id: `detail-${id}`, label: DETAIL_LEVEL.labels[id], description: DETAIL_LEVEL.hints[id], checked: id === level,
        disabled: !sessionId, onSelect: () => { if (sessionId) setChatDetailLevel(sessionId, id); },
      })),
      { kind: 'separator', id: 'sep-detail' },
      { kind: 'item', id: 'detail-default', label: DETAIL_LEVEL.copy.useDefault, disabled: !own || !sessionId, onSelect: () => { if (sessionId) setChatDetailLevel(sessionId, null); } },
    ],
    all: folds >= DETAIL_LEVEL.minFolds && sessionId ? [
      { kind: 'item', id: 'expand-all', label: DETAIL_LEVEL.copy.expandAll, keys: keysFor('folds.expandAll'), onSelect: () => setAllFolds(sessionId, buildTimeline(messages, working), true) },
      { kind: 'item', id: 'collapse-all', label: DETAIL_LEVEL.copy.collapseAll, keys: keysFor('folds.collapseAll'), onSelect: () => setAllFolds(sessionId, buildTimeline(messages, working), false) },
    ] : [],
  }), [level, own, folds, sessionId, messages, working]);
}
