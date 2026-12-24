import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import { useEffect } from 'react';
import { preload } from '../host/preload';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';

/**
 * ticket 506: the in-app side of a Supervisor flag. The host raises `supervisor.flag` once per chat and rule per cooldown; each window
 * turns it into one local notification (the path a limit-reset reminder uses; a click opens the chat), unless this window is looking at
 * that chat or "Notify when a chat needs me" is off. ticket 1923: it also keeps the store's list of silent chats (`quiet`), which Needs you
 * shows; the list is read again after every reconnect. Renders nothing.
 */
export function SupervisorEngine(): null {
  const store = useIdxStore();
  const client = useClient();
  const open = useIdx((s) => s.connection === 'open');
  useEffect(() => client.on('supervisor.stuck', ({ chats }) => { if (Array.isArray(chats)) store.setState({ quiet: Object.fromEntries(chats.map((c) => [c.sessionId, c.lastAt])) }); }), [store, client]);
  useEffect(() => {
    if (!open) return;
    void Promise.resolve().then(() => client.call('supervisor.list', {})).then((l) => {
      if (Array.isArray(l?.chats)) store.setState({ quiet: Object.fromEntries(l.chats.flatMap((c) => (c.flags.some((f) => f.rule === 'stuck') ? [[c.sessionId, c.stats.lastProgressAt ?? 0]] : []))) });
    }, () => undefined);
  }, [open, store, client]);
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
