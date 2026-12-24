import { GROUPS, PANEL_MENU } from '#config';
import { MonitorPause } from 'lucide-react';
import { type ReactNode, useContext } from 'react';
import type { PanelTab } from '../host/rpc';
import { hasPane, type PaneLayout } from '../panes/paneLayout';
import { PaneViewsContext } from '../panes/paneViews';
import { useActions, useIdx } from '../store/context';
import { Button, EmptyState, Tooltip } from '../ui';
import { RightPanel } from './RightPanel';

/**
 * ticket 1273: panes that show one project-wide thing (the Browser's pages, the Reports viewer, the project's shells) are live in ONE group
 * at a time: the focused group when it has one, else the group nearest to it. The others show a quiet card that names where it is
 * live and offers to show it here. Nothing runs twice, and a group that is not looked at costs nothing for them.
 */
export const SHARED_PANES = ['browser', 'reports', 'terminal'] as const satisfies readonly PanelTab[];
export type SharedPane = (typeof SHARED_PANES)[number];
export type LiveOwners = Partial<Record<SharedPane, number>>;

/** `onReports[i]`: group i's Files shows Reports, which draws the same page view as the Browser. */
export function liveOwners(layouts: readonly PaneLayout[], focus: number, onReports: readonly boolean[] = []): LiveOwners {
  const out: LiveOwners = {};
  for (const k of SHARED_PANES) {
    let best = -1; let dist = Infinity;
    layouts.forEach((l, i) => {
      if (k === 'reports' ? !onReports[i] || !hasPane(l, 'files') : !hasPane(l, k)) return;
      const d = i === focus ? -1 : Math.abs(i - focus);
      if (d < dist || (d === dist && i > best)) { best = i; dist = d; }
    });
    if (best >= 0) out[k] = best;
  }
  return out;
}

/** One group's panes: the same workspace as the window's panel, scoped to this group's chat (ChatScope), at the width the row gives it. */
export function GroupPanes({ slot, chat, focused, width, maxCols, owners, chatTitles }: {
  slot: number; chat: string | null; focused: boolean; width: number; maxCols: number; owners: LiveOwners; chatTitles: readonly string[];
}) {
  const projectId = useIdx((s) => s.activeProjectId);
  const viewsFor = useContext(PaneViewsContext);
  if (!projectId || !viewsFor) return null;
  const views: Partial<Record<PanelTab, ReactNode>> = { ...viewsFor(projectId) };
  for (const k of SHARED_PANES) {
    const owner = owners[k];
    if (owner !== undefined && owner !== slot) views[k] = <Elsewhere slot={slot} pane={PANEL_MENU.tabLabel[k]} chat={chatTitles[owner] ?? ''} />;
  }
  return (
    <div data-group-panes={slot} data-chat={chat ?? undefined} style={{ width }} className="flex min-h-0 shrink-0 flex-col border-l border-sidebar-border bg-sidebar">
      <RightPanel views={views} group={{ focused, maxCols, idBase: focused ? 'panel' : `pane${slot}` }} />
    </div>
  );
}

function Elsewhere({ slot, pane, chat }: { slot: number; pane: string; chat: string }) {
  const actions = useActions();
  return (
    <Tooltip bare label={GROUPS.copy.elsewhereHint}>
    <div data-pane-elsewhere aria-description={GROUPS.copy.elsewhereHint} className="flex min-h-0 flex-1 flex-col">
      <EmptyState variant="page" icon={MonitorPause} title={GROUPS.copy.elsewhere(pane, chat)}
        action={<Button size="sm" variant="secondary" onClick={() => actions.focusColumn(slot)}>{GROUPS.copy.showHere}</Button>} />
    </div>
    </Tooltip>
  );
}
