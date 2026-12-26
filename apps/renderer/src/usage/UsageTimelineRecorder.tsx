import { TAB_OF_VIEW } from '../panes/filesViews';
import { filesViewOf, paneKey, usePaneStore } from '../panes/paneStore';
import { useEffect } from 'react';
import { pageFeatureId, panelFeatureId, settingsFeatureId } from '#config';
import { useClient, useIdxStore } from '../store/context';
import { noteFeature, setFeatureSink } from './featureEvents';

let byApp = false;

/** ticket 2002: the panel move now running is the app's own, not the person's. */
export function isOpeningByApp(): boolean { return byApp; }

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
    // ticket 1930: Files counts as what its view shows (Changes, Reports, Opened), as it did when those were panels.
    const panelNow = (st: typeof prev): string => (st.rightPanel.tab === 'files' ? TAB_OF_VIEW[filesViewOf(paneKey(st))] : st.rightPanel.tab);
    let shown = panelNow(prev);
    const notePanel = (): void => {
      const st = store.getState();
      const now = panelNow(st);
      const changed = now !== shown;
      shown = now;
      if (changed && st.rightPanel.open && !byApp) noteFeature(panelFeatureId(now), 'open', { projectId: st.activeProjectId ?? undefined });
    };
    const offViews = usePaneStore.subscribe((s, was) => { if (s.filesViews !== was.filesViews) notePanel(); });
    const off = store.subscribe((st) => {
      const was = prev;
      prev = st;
      const project = st.activeProjectId ?? undefined;
      if (st.view !== was.view) {
        if (st.view === 'projects' || st.view === 'home') noteFeature(pageFeatureId(st.view), 'open');
        if (st.view === 'activity') void client.call('signals.feature', { id: 'activity' }).catch(() => undefined); // ticket 1583: daily anonymous counts (a fixed id, no ledger row)
        if (st.view === 'settings') noteFeature(settingsFeatureId(st.settingsSection), 'open');
      } else if (st.view === 'settings' && st.settingsSection !== was.settingsSection) noteFeature(settingsFeatureId(st.settingsSection), 'open');
      if (!byApp && st.rightPanel.open && !was.rightPanel.open) { shown = panelNow(st); noteFeature(panelFeatureId(shown), 'open', { projectId: project }); }
      else notePanel();
      if (st.paletteOpen && !was.paletteOpen) noteFeature('palette.open', 'search');
    });
    return () => { off(); offViews(); setFeatureSink(null); };
  }, [store, client]);
  return null;
}
