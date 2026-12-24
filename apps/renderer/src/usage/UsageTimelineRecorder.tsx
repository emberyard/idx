import { useEffect } from 'react';
import { pageFeatureId, panelFeatureId, settingsFeatureId } from '#config';
import { useClient, useIdxStore } from '../store/context';
import { noteFeature, setFeatureSink } from './featureEvents';

let byApp = false;

/**
 * ticket 1899: a panel the app brings forward by itself (a chat coming back with its panes, the pane left after one was closed) is not a thing the
 * person opened, so it is not counted. The store tells its listeners at once, so a flag around the call is enough. Counted this way since
 * 24 Dec 2026: panel numbers from before that day are higher and must not be compared with later ones.
 */
export function openedByApp(run: () => void): void {
  const was = byApp;
  byApp = true;
  try { run(); } finally { byApp = was; }
}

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
      if (!byApp && st.rightPanel.open && (!was.rightPanel.open || st.rightPanel.tab !== was.rightPanel.tab)) noteFeature(panelFeatureId(st.rightPanel.tab), 'open', { projectId: project });
      if (st.paletteOpen && !was.paletteOpen) noteFeature('palette.open', 'search');
    });
    return () => { off(); setFeatureSink(null); };
  }, [store, client]);
  return null;
}
