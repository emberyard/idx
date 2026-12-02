import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { useEffect } from 'react';
import { preload } from '../host/preload';
import { useClient, useIdxStore } from '../store/context';
import { placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';

/**
 * ticket 1604: the in-app side of a no-owner or token-cap flag (the only two that reach the person). The host raises `running.flag` once per thing and rule per
 * cooldown; each window turns it into one local notification (the path a limit-reset reminder uses; a click opens the chat), unless this window is looking at
 * that chat or "Notify when a chat needs me" is off. It is not an item in Needs you. Renders nothing.
 */
export function RunWatchEngine(): null {
  const store = useIdxStore();
  const client = useClient();
  useEffect(() => client.on('running.flag', (f) => {
    const st = store.getState();
    const s = f.sessionId ? st.sessions[f.sessionId] : undefined;
    if (!s) return;
    if (document.hasFocus() && selectActiveSessionId(st) === f.sessionId) return;
    void client.call('settings.get', {}).then((set) => {
      if (set.notifyAttention === false) return;
      void preload().setReminder({
        key: `runwatch:${f.id}:${f.flag.rule}`, at: Date.now() + RUN_WATCH.alertDelayMs, title: placeOf(st.projects[s.projectId]),
        body: `${sessionLabel(s)}: ${RUN_WATCH.copy.alertTitle[f.flag.rule]}`, projectId: s.projectId, sessionId: s.id,
      });
    }, () => undefined);
  }), [store, client]);
  return null;
}
