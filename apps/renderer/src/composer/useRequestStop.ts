import { useCallback } from 'react';
import { useSessionActions } from '../store/sessionActions';
import { useIdxStore } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { queuedMessages } from './stopState';

/**
 * ticket 1183 (UX-30): what Esc means on a running turn. Esc only closes things (menu, popover, dialog, panel: those keep it
 * before this runs), and then does nothing. It never sends a queued message and never cuts a turn by surprise.
 * One opt-in: Settings > Keyboard > "Stop with a single Esc". Honoured only when no layer is open (the callers check that) and
 * nothing is queued, so Esc can never throw away or reorder what the person has lined up.
 */
export function useRequestStop(): (sessionId: string) => void {
  const store = useIdxStore();
  const sa = useSessionActions();
  return useCallback((sessionId) => {
    const st = store.getState();
    if (st.sessions[sessionId]?.status !== 'working') return;
    if (queuedMessages(st.messages[sessionId] ?? EMPTY_MESSAGES).length > 0) return;
    if (usePrefs.getState().stopWithSingleEsc) void sa.stopTurn(sessionId);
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
