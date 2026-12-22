import { AGENT_UPDATES, UPDATE_CENTRE } from '#config';
import { useEffect } from 'react';
import { useClient, useIdx } from '../store/context';
import { toast } from '../ui';
import { requestRestart } from './restartSheetState';
import { useUpdateStatus } from './UpdatePill';
import { ageText, appReady, centreState, centreView, highlightsOf, progressOf, setCentre, useCentre, type CentreView } from './updateCentreState';
import { useResync } from '../store/resync';

const C = UPDATE_CENTRE;

/** Start the update: the agents first (their own commands, in the host), then the app, which restarts last and only when no chat is working. */
export async function startUpdate(client: { call: (m: 'agentUpdates.run', p: { ids?: string[] }) => Promise<import('../host/rpc').AgentUpdatesState> }, ids: string[], withApp: boolean): Promise<void> {
  setCentre({ dialog: false, unticked: [] });
  if (ids.length === 0) { setCentre({ phase: 'app-wait', ids: [], withApp }); return; }
  try {
    const agents = await client.call('agentUpdates.run', { ids });
    setCentre({ agents, agentsLoaded: true, ids, withApp, phase: 'agents', updatedCount: 0 });
  } catch {
    toast({ title: C.progress.startFailed, tone: 'error' });
  }
}

/**
 * The one place that moves the update along. Rendered once (in the sidebar). It loads the agent rows and follows the host's changes, then:
 * when the agents are done it goes on to the app; the app restarts only when no chat is working (otherwise it waits and says so).
 */
export function UpdateCentreEngine() {
  const client = useClient();
  const app = useUpdateStatus();
  const s = useCentre();
  const working = useIdx((st) => Object.values(st.sessions).some((x) => x.status === 'working' && !x.archived));

  const sync = useResync('update-centre');
  useEffect(() => {
    let on = true;
    void client.call('agentUpdates.get', {}).then((agents) => { if (on) setCentre({ agents, agentsLoaded: true }); }).catch(() => undefined);
    const off = client.on('agentUpdates.changed', ({ state }) => setCentre({ agents: state, agentsLoaded: true }));
    return () => { on = false; off(); };
  }, [client, sync]);

  // Opening the popover or the dialog looks again, so the list is current.
  useEffect(() => {
    if ((s.popover || s.dialog) && s.phase === 'idle') void client.call('agentUpdates.get', { fresh: true }).then((agents) => { if (centreState().phase === 'idle') setCentre({ agents, agentsLoaded: true }); }).catch(() => undefined);
  }, [s.popover, s.dialog, s.phase, client]);

  // The agents finished: on to the app, or finish.
  useEffect(() => {
    if (s.phase !== 'agents' || s.agents.running) return;
    const started = s.agents.rows.filter((r) => s.ids.includes(r.id));
    const updatedCount = started.filter((r) => r.status === 'updated').length;
    if (s.withApp && appReady(app)) setCentre({ phase: 'app-wait', updatedCount });
    else if (started.some((r) => r.status === 'failed' || r.status === 'blocked') || updatedCount === 0) setCentre({ phase: 'idle', updatedCount });
    else setCentre({ phase: 'done', updatedCount });
  }, [s.phase, s.agents, s.ids, s.withApp, app]);

  // The app restarts last, and only when no chat is working.
  useEffect(() => {
    if (s.phase !== 'app-wait') return;
    if (!appReady(app)) { setCentre({ phase: 'idle' }); return; }
    if (working) return;
    // ticket 1558: no chat is working; the sheet still asks about chats waiting for the person (no native box), and never takes the keyboard here.
    setCentre({ phase: 'idle' });
    requestRestart(undefined, { quiet: true });
  }, [s.phase, app, working]);

  useEffect(() => {
    if (s.phase !== 'done') return;
    const t = setTimeout(() => setCentre({ phase: 'idle' }), AGENT_UPDATES.doneShownMs);
    return () => clearTimeout(t);
  }, [s.phase]);
  return null;
}

