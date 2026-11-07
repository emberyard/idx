import { DETAIL_LEVEL, DETAIL_LEVEL_IDS, keysFor } from '#config';
import { useMemo } from 'react';
import { useIdx, useIdxStore } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import type { MenuEntry } from '../ui';
import { foldIdsOf, setAllFolds, setChatDetailLevel, useChatDetailLevel } from './detailLevel';
import { buildTimeline } from './timeline';

const foldHit = new WeakMap<object, { len: number; prev: object | undefined; last: object; working: boolean; count: number }>();
const tailMovesFolds = (m: { parts: readonly { type: string; text?: string }[] } | undefined): boolean =>
  !!m && m.parts.some((p) => p.type === 'tool_use' || p.type === 'tool_result' || (p.type === 'text' && (p.text ?? '').includes('```')));

/** Fold count for the chat menu. A streamed sentence does not rebuild the timeline. */
export function useChatFoldCount(sessionId: string | null): number {
  return useIdx((s) => {
    if (!sessionId) return 0;
    const messages = s.messages[sessionId] ?? EMPTY_MESSAGES;
    const working = s.sessions[sessionId]?.status === 'working';
    const head = messages[0];
    const last = messages[messages.length - 1];
    const len = messages.length;
    const prev = len > 1 ? messages[len - 2] : undefined;
    const hit = head ? foldHit.get(head) : undefined;
    if (head && hit && last && hit.len === len && hit.prev === prev && hit.working === !!working && (hit.last === last || (!tailMovesFolds(hit.last as { parts: readonly { type: string; text?: string }[] }) && !tailMovesFolds(last)))) {
      if (hit.last !== last) foldHit.set(head, { len, prev, last, working: !!working, count: hit.count });
      return hit.count;
    }
    const count = foldIdsOf(buildTimeline(messages, !!working)).length;
    if (head && last) foldHit.set(head, { len, prev, last, working: !!working, count });
    return count;
  });
}

/**
 * ticket 247: the chat menu's Detail level choices (Summary / Normal / Everything, Use the Settings default), then Expand all and
 * Collapse all steps (offered once the chat has `DETAIL_LEVEL.minFolds` folds). A pick applies at once, for this chat only.
 */
export function useDetailLevelEntries(sessionId: string | null): { level: MenuEntry[]; all: MenuEntry[] } {
  const { level, own } = useChatDetailLevel(sessionId);
  const folds = useChatFoldCount(sessionId);
  const store = useIdxStore();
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
      { kind: 'item', id: 'expand-all', label: DETAIL_LEVEL.copy.expandAll, keys: keysFor('folds.expandAll'), onSelect: () => {
        const live = store.getState();
        setAllFolds(sessionId, buildTimeline(live.messages[sessionId] ?? EMPTY_MESSAGES, live.sessions[sessionId]?.status === 'working'), true);
      } },
      { kind: 'item', id: 'collapse-all', label: DETAIL_LEVEL.copy.collapseAll, keys: keysFor('folds.collapseAll'), onSelect: () => {
        const live = store.getState();
        setAllFolds(sessionId, buildTimeline(live.messages[sessionId] ?? EMPTY_MESSAGES, live.sessions[sessionId]?.status === 'working'), false);
      } },
    ] : [],
  }), [level, own, folds, sessionId, store]);
}
