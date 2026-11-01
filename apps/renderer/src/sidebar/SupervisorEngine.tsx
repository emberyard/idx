import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import { useEffect } from 'react';
import { preload } from '../host/preload';
import { useClient, useIdxStore } from '../store/context';
import { placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';

/**
 * ticket 506: the in-app side of a Supervisor flag. The host raises `supervisor.flag` once per chat and rule per cooldown; each window
 * turns it into one local notification (the path a limit-reset reminder uses; a click opens the chat), unless this window is looking at
 * that chat or "Notify when a chat needs me" is off. Renders nothing.
 */
export function SupervisorEngine(): null {
  const store = useIdxStore();
  const client = useClient();
  useEffect(() => client.on('supervisor.flag', (f) => {
    const st = store.getState();
    const s = st.sessions[f.sessionId];
    if (!s) return;
    if (document.hasFocus() && selectActiveSessionId(st) === f.sessionId) return;
    void client.call('settings.get', {}).then((set) => {
      if (set.notifyAttention === false) return;
      void preload().setReminder({
        key: `supervisor:${f.sessionId}`, at: Date.now() + SUPERVISOR.alertDelayMs, title: placeOf(st.projects[s.projectId]),
        body: `${sessionLabel(s)}: ${SUPERVISOR.copy.alertTitle[f.rule]}`, projectId: s.projectId, sessionId: s.id,
      });
    }, () => undefined);
  }), [store, client]);
  return null;
}
