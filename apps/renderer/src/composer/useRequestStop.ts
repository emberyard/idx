import { useCallback } from 'react';
import { useSessionActions } from '../store/sessionActions';
import { useIdxStore } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { needsStopConfirm, useStopConfirm } from './stopState';

/**
 * ticket 221: what Esc means on a running turn. Not running: nothing. A confirm already open: Esc again is "Keep going".
 * A turn that only just began (or Settings ▸ "Stop with a single Esc"): stops at once. Otherwise the confirm opens.
 * ⌘., the Stop button and the palette do not come through here: they stop at once.
 */
export function useRequestStop(): (sessionId: string) => void {
  const store = useIdxStore();
  const sa = useSessionActions();
  return useCallback((sessionId) => {
    const st = store.getState();
    if (st.sessions[sessionId]?.status !== 'working') return;
    const confirm = useStopConfirm.getState();
    if (confirm.sessionId === sessionId) { confirm.close(); return; }
    if (usePrefs.getState().stopWithSingleEsc || !needsStopConfirm(st.messages[sessionId] ?? EMPTY_MESSAGES, Date.now())) { void sa.stopTurn(sessionId, 'send'); return; }
    confirm.open(sessionId);
  }, [store, sa]);
}
