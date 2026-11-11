import { APPROVALS } from '#config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { useEffect, useSyncExternalStore } from 'react';
import { toolSummary } from '../chat/tools';
import { useIdxStore } from '../store/context';
import type { IdxState } from '../store/store';
import { toast, useToasts } from '../ui/Toast';
import { dropPressed, reconcilePressed, sendPendingNow, cancelUndo, usePending, type PendingEntry } from './pending';
import { PRESSED_ALLOW } from './pressedCopy';

/**
 * Ticket 1183: the Undo for a pressed Allow stays reachable after the card is gone. One quiet toast per pressed request,
 * with Undo and Run now. It does not take focus. Mounted once beside the toast stack.
 */
const toastIds = new Map<string, string>();

/** Cards that are on screen and already showing Undo. The toast stays away until the card is gone. */
const cardUndo = new Set<string>();
const cardListeners = new Set<() => void>();
const notifyCards = (): void => { for (const fn of cardListeners) fn(); };

export function setCardUndoVisible(id: string, on: boolean): void {
  const had = cardUndo.has(id);
  if (on) cardUndo.add(id); else cardUndo.delete(id);
  if (had !== cardUndo.has(id)) notifyCards();
}

export function cardUndoVisible(id: string): boolean {
  return cardUndo.has(id);
}

const requestName = (st: IdxState, e: PendingEntry): string => {
  const current = (st.permissions[e.sessionId] ?? []).find((p) => p.id === e.id);
  if (!current) return e.id;
  const named = current.title ?? toolSummary(current.tool, current.input);
  const line = named.replace(/\s+/g, ' ').trim();
  return line === '' ? e.id : line;
};

export function PendingAllowWatch() {
  const store = useIdxStore();
  const entries = usePending((s) => s.entries);
  const cards = useSyncExternalStore(
    (fn) => { cardListeners.add(fn); return () => { cardListeners.delete(fn); }; },
    () => cardUndo,
  );

  useEffect(() => {
    const quit = (): void => { dropPressed(PRESSED_ALLOW.quitting); };
    window.addEventListener('beforeunload', quit);
    return () => window.removeEventListener('beforeunload', quit);
  }, []);

  useEffect(() => {
    const look = (): void => { reconcilePressed(store.getState()); };
    look();
    return store.subscribe(look);
  }, [store]);

  useEffect(() => {
    const live = new Set<string>();
    const st = store.getState();
    for (const e of Object.values(entries)) {
      if (e.state !== 'undo') continue;
      live.add(e.id);
      if (cards.has(e.id)) {
        const existing = toastIds.get(e.id);
        if (existing !== undefined) { toastIds.delete(e.id); useToasts.getState().dismiss(existing); }
        continue;
      }
      if (toastIds.has(e.id)) continue;
      const seconds = Math.max(1, Math.ceil(APPROVAL_FLOW.undoMs / APPROVALS.secondMs));
      const id = toast({
        title: `${requestName(st, e)} · ${APPROVAL_FLOW.copy.allowing(seconds)}`,
        undo: true,
        tone: 'neutral',
        durationMs: Math.max(APPROVAL_FLOW.undoMs, e.until - Date.now()) + APPROVALS.secondMs,
        action: { label: APPROVAL_FLOW.copy.undo, onClick: () => { cancelUndo(e.id); } },
        secondaryAction: { label: APPROVAL_FLOW.copy.sendNow, onClick: () => { sendPendingNow(e.id); } },
      });
      toastIds.set(e.id, id);
    }
    for (const [permissionId, toastId] of toastIds) {
      if (live.has(permissionId)) continue;
      toastIds.delete(permissionId);
      useToasts.getState().dismiss(toastId);
    }
  }, [entries, store, cards]);

  return null;
}

/** Tests: forget toast ids owned by the watch. */
export function resetAllowWatch(): void {
  for (const id of toastIds.values()) useToasts.getState().dismiss(id);
  toastIds.clear();
  cardUndo.clear();
  notifyCards();
}
