import { INTERRUPT } from '#config';
import { useCallback } from 'react';
import { useSessionActions } from '../store/sessionActions';
import { useIdxStore } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { useStopConfirm } from './stopState';

/** ticket 665: when each chat last sent its queued messages from Esc (extra presses right after are ignored). */
const sentFromEsc = new Map<string, number>();

/** Test hook: forget the Esc repeat window. */
export function resetEscRepeat(): void { sentFromEsc.clear(); }

/**
 * ticket 221 / ticket 665: what Esc means on a running turn (Rahul, 27 Oct: "if I press escape, it should send them all in one go").
 * - Not running: nothing.
 * - Esc again within INTERRUPT.escRepeatIgnoreMs of sending the queue: nothing (two or three presses never escalate into a stop).
 * - The "Stop this turn?" confirm is open: Esc is "Keep going".
 * - ticket 1183: queued messages change nothing here (they were sent at once by Esc, cutting the turn): Send now is Ctrl+Enter or the queued message's button.
 * - Otherwise the confirm opens (Settings ▸ "Stop with a single Esc" stops at once instead).
 */
export function useRequestStop(): (sessionId: string) => void {
  const store = useIdxStore();
  const sa = useSessionActions();
  return useCallback((sessionId) => {
    const st = store.getState();
    if (st.sessions[sessionId]?.status !== 'working') return;
    const now = Date.now();
    if (now - (sentFromEsc.get(sessionId) ?? -Infinity) < INTERRUPT.escRepeatIgnoreMs) return;
    const confirm = useStopConfirm.getState();
    if (confirm.sessionId === sessionId) { confirm.close(); return; }
    // ticket 1183 (UX-30): Esc never sends the queue and never cuts the turn (it did both at once, with no question). Sending now is Ctrl+Enter and the
    // queued message's own button; Esc only asks, like every Esc that is not in a field: it closes or cancels the nearest thing.
    if (usePrefs.getState().stopWithSingleEsc) { void sa.stopTurn(sessionId); return; }
    confirm.open(sessionId);
  }, [store, sa]);
}

/**
 * ticket 665: Stop from the Stop button, ⌘., the menu, the palette or ⌃C: always asks "Stop this turn?" first (↵ stops, Esc keeps going).
 * Asking again while the question is open leaves it open.
 */
export function useAskStop(): (sessionId: string) => void {
  const store = useIdxStore();
  return useCallback((sessionId) => {
    if (store.getState().sessions[sessionId]?.status !== 'working') return;
    useStopConfirm.getState().open(sessionId);
  }, [store]);
}
