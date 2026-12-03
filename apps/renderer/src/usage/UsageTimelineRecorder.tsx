import { useEffect } from 'react';
import { pageFeatureId, panelFeatureId, settingsFeatureId } from '#config';
import { useClient, useIdxStore } from '../store/context';
import { noteFeature, setFeatureSink } from './featureEvents';

/**
 * ticket 540: notices which panel, page, Settings page and the command palette the person opens (from the store, so no screen needs
 * its own call) and hands each to `noteFeature`. Shortcuts and menu-bar commands are noted where they are already recognised
 * (`keys/hints.ts`). Renders nothing.
 */
export function UsageTimelineRecorder(): null {
  const store = useIdxStore();
  const client = useClient();
  useEffect(() => {
    setFeatureSink((kind, featureId, ctx) => {
      void client.call('usage.event', { kind, featureId, ...(ctx.projectId ? { projectId: ctx.projectId } : {}) }).catch(() => undefined);
    });
    let prev = store.getState();
    const off = store.subscribe((st) => {
      const was = prev;
      prev = st;
      const project = st.activeProjectId ?? undefined;
      if (st.view !== was.view) {
        if (st.view === 'projects' || st.view === 'home') noteFeature(pageFeatureId(st.view), 'open');
        if (st.view === 'activity') void client.call('signals.feature', { id: 'activity' }).catch(() => undefined); // ticket 1583: daily anonymous counts (a fixed id, no ledger row)
        if (st.view === 'settings') noteFeature(settingsFeatureId(st.settingsSection), 'open');
      } else if (st.view === 'settings' && st.settingsSection !== was.settingsSection) noteFeature(settingsFeatureId(st.settingsSection), 'open');
      if (st.rightPanel.open && (!was.rightPanel.open || st.rightPanel.tab !== was.rightPanel.tab)) noteFeature(panelFeatureId(st.rightPanel.tab), 'open', { projectId: project });
      if (st.paletteOpen && !was.paletteOpen) noteFeature('palette.open', 'search');
    });
    return () => { off(); setFeatureSink(null); };
  }, [store, client]);
  return null;
}
