import { useCallback } from 'react';
import { useSessionActions } from '../store/sessionActions';
import { useIdxStore } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';
import { INTERRUPT } from '#config';
import { queuedMessages } from './stopState';

/**
 * Ticket 1183: what Esc means on a running turn, restored from bb7052d80 (ticket 665, Rahul 27 Oct: queued messages go all at once).
 * Callers skip this while a layer is open (menu, popover, dialog, sheet, panel): that Esc only closes the layer.
 * - Messages queued: they are sent now, each as its own message (ticket 1626), in place of the running turn (`takeQueued` then redirect). Not a stop.
 * - Nothing queued: a one-line hint (ticket 1550), unless Settings > "Stop with a single Esc" is on, in which case the turn stops at once.
 * The Stop button, ⌘. and Ctrl+Enter are separate and are not this function.
 */
export function useRequestStop(): (sessionId: string) => void {
  const store = useIdxStore();
  const sa = useSessionActions();
  return useCallback((sessionId) => {
    const st = store.getState();
    if (st.sessions[sessionId]?.status !== 'working') return;
    if (queuedMessages(st.messages[sessionId] ?? EMPTY_MESSAGES, st.sessions[sessionId]?.kind).length > 0) {
      void sa.sendQueuedNow(sessionId);
      return;
    }
    if (usePrefs.getState().stopWithSingleEsc) { void sa.stopTurn(sessionId); return; }
    // ticket 1550: the key must never be silent. Say once (a repeat replaces the same line) what stops the reply.
    toast({ title: INTERRUPT.copy.escNoStop, line: true, placement: 'bottom', sessionId, action: { label: INTERRUPT.copy.stop, onClick: () => void sa.stopTurn(sessionId) } });
  }, [store, sa]);
}

/**
 * ticket 1183 (UX-29): Stop from the Stop button, ⌘., the palette or ⌃C stops at once. The transcript then says "Stopped by you" with
 * Continue, and anything queued meanwhile comes back into the message box (the host's takeQueued 'stop').
 */
export function useStopNow(): (sessionId: string) => void {
  const store = useIdxStore();
  const sa = useSessionActions();
  return useCallback((sessionId) => {
    if (store.getState().sessions[sessionId]?.status !== 'working') return;
    void sa.stopTurn(sessionId);
  }, [store, sa]);
}

/** Old name, kept so the palette and the global keys (other jobs' files) do not change: it now stops at once. */
export const useAskStop = useStopNow;
