import { FRECENCY } from '@idx/protocol/config-frecency';
import { useEffect } from 'react';
import { useClient, useIdxStore } from '../store/context';
import { noteOpen, refreshFrecency, setFrecencyClient } from '../store/frecency';
import { useLab } from '../store/labs';
import { selectActiveSessionId } from '../store/selectors';

/**
 * ticket 539: notes the project and chat in front of this window (an open = it became the one in front) and keeps the scores fresh.
 * Renders nothing. The host decides whether anything is stored (Labs ▸ Frecency); while the switch is Off this does no host calls.
 */
export function FrecencyEngine() {
  const client = useClient();
  const store = useIdxStore();
  const lab = useLab(FRECENCY.labId);
  const on = lab.state !== 'off';
  useEffect(() => { setFrecencyClient(client); return () => setFrecencyClient(null); }, [client]);
  useEffect(() => {
    void refreshFrecency(on ? client : null);
    if (!on) return undefined;
    const onFocus = () => { void refreshFrecency(client); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [client, on, lab.row?.projects]);
  useEffect(() => {
    if (!on) return undefined;
    let last = { project: null as string | null, chat: null as string | null };
    const note = () => {
      const st = store.getState();
      const project = st.activeProjectId ?? null;
      const chat = selectActiveSessionId(st);
      if (project && project !== last.project) noteOpen('project', project);
      if (chat && chat !== last.chat) noteOpen('chat', chat, project);
      last = { project, chat };
    };
    note();
    return store.subscribe(note);
  }, [store, on]);
  return null;
}
