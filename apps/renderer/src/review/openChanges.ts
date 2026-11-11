import { useCallback } from 'react';
import type { Actions } from '../store/actions';
import { useActions } from '../store/context';
import type { DiffTarget } from '../store/store';

/** What opens the Changes view: the chat, and optionally the scope, the turn, a file and a new-side line. The turn-end card, Done rows and pins call this. */
export type ChangesTarget = Pick<DiffTarget, 'sessionId' | 'scope' | 'messageId' | 'path' | 'line'>;

/** Opens the right panel on Changes for `target` (extends `actions.openDiff`; scope defaults to This turn). */
export function openChanges(actions: Pick<Actions, 'openDiff'>, target: ChangesTarget): void {
  actions.openDiff({ ...target, scope: target.scope ?? 'turn' });
}

export function useOpenChanges(): (target: ChangesTarget) => void {
  const actions = useActions();
  return useCallback((target) => openChanges(actions, target), [actions]);
}
