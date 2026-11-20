import { REVIEW } from '@idx/protocol/config-review';
import { ArrowLeft, Ellipsis, FileDiff, FolderTree, Globe, Info, Maximize2, Minimize2, PictureInPicture2, SquareTerminal, X } from 'lucide-react';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { ACTION_COPY, DETAILS, keysFor, LAYOUT, PANEL_MENU } from '#config';
import { usePanelPopOut, useRegisterPopOut } from './panelPopOut';
import { type ReactNode, useRef } from 'react';
import { useElementWidth } from '../lib/useElementWidth';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { useShell } from '../shell/AppShell';
import { Button, IconButton, Tabs, Tooltip } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';

const TABS = [
  { value: 'files', label: 'Files', icon: FolderTree },
  { value: 'browser', label: 'Browser', icon: Globe },
  { value: 'diff', label: REVIEW.copy.tabLabel, icon: FileDiff },
  { value: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { value: 'details', label: DETAILS.copy.tab, icon: Info },
] as const;

function PanelBack() {
  const actions = useActions();
  const live = useIdx((s) => {
    const id = selectActiveSessionId(s);
    const session = id ? s.sessions[id] : undefined;
    return session?.status === 'working';
  });
  return (
    <Button size="sm" variant="quiet" data-panel-back data-live={live || undefined} onClick={() => actions.closePanel()}>
      <ArrowLeft aria-hidden />{PANEL_MENU.backToChat}{live ? <span className="text-muted-foreground"> · Writing</span> : null}
    </Button>
  );
}

export function RightPanel({ views }: { views: Record<PanelTab, ReactNode> }) {
  const tab = useIdx((s) => s.rightPanel.tab);
  const maximized = useIdx((s) => s.panelMaximized);
  const actions = useActions();
  // ticket 7: the Diff tab pops out from here (Terminal and Files pop their current tab / file out themselves).
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useIdx(selectActiveSessionId);
  const diffPopped = useIdx((s) => (s.activeProjectId ? poppedElsewhere(s, { kind: 'diff', projectId: s.activeProjectId, ref: {} }) !== null : false));
  const { panelReplaces } = useShell();
  const header = useRef<HTMLDivElement>(null);
  // a narrow panel steps down instead of clipping the last label off its edge: icon and name, then names only, then the selected
  // tab's name only (ticket 218), then icons only. The thresholds count the buttons on the right (the Diff tab has one more).
  const headerW = useElementWidth(header);
  useRegisterPopOut('diff', projectId && !diffPopped ? () => void actions.popOut({ kind: 'diff', projectId, ref: sessionId ? { sessionId } : {} }) : null);
  const popOut = usePanelPopOut((s) => s.byTab[tab]);
  const menu: MenuEntry[] = menuModel([
    { kind: 'item', id: 'pop-out', label: ACTION_COPY.popOut, icon: PictureInPicture2, description: PANEL_MENU.popOutWhat[tab], disabled: !popOut, onSelect: () => popOut?.() },
    { kind: 'separator', id: 'sep-window' },
    { kind: 'item', id: 'maximize', label: maximized ? PANEL_MENU.restore : PANEL_MENU.maximize, icon: maximized ? Minimize2 : Maximize2, keys: keysFor('panel.maximize'), onSelect: () => actions.toggleMaximizePanel() },
    { kind: 'item', id: 'close', label: PANEL_MENU.close, icon: X, keys: keysFor('panel.toggle'), onSelect: () => actions.closePanel() },
  ]);
  const iconOnly = headerW === null || headerW >= LAYOUT.panelTabLabelsMinWidth ? false : headerW >= LAYOUT.panelActiveLabelMinWidth ? 'inactive' : true;
  // Names come first: a panel too narrow for an icon beside every name (a docked panel on a 1440 window) keeps the names and drops the icons.
  const tabIcons = headerW === null || headerW >= LAYOUT.panelTabIconsMinWidth;
  return (
    <>
      {/* ticket 59: the same row height as the chat header beside it, so the two hairlines line up across the window. */}
      <div ref={header} data-icon-tabs={iconOnly === true || undefined} className="flex h-row-slim shrink-0 items-center gap-2 border-b border-border px-3">
        {/* R2-64: the window is too narrow for chat and panel side by side, so the panel took the chat's place; this is the way back (same as Close, named for where it goes). */}
        {panelReplaces && !maximized ? <PanelBack /> : null}
        <Tabs label="Panel" variant="underline" idBase="panel" items={TABS} value={tab} iconOnly={iconOnly} icons={tabIcons} onValueChange={(t) => actions.openPanel(t)} />
        {/* ticket 565: Pop out lives in this menu, never as a header button (a stray click opened a window). The menu sits right after the
            tabs, far from Maximize / Close; the spot Pop out had beside them stays empty, so nothing new moves under the pointer. */}
        {/* On Changes the scope bar owns the one overflow (pop out, maximize, close live there). */}
        {tab === 'diff' ? null : (
        <DropdownMenu label={PANEL_MENU.label} entries={menu} openOn="first" descriptions="tooltip"
          trigger={(p) => <Tooltip label={PANEL_MENU.label}><IconButton {...p} label={PANEL_MENU.label} size="sm" variant="quiet" data-panel-menu><Ellipsis /></IconButton></Tooltip>} />
        )}
        <div className="flex-1" />
        {panelReplaces && !maximized ? null : (
          <Tooltip label={maximized ? PANEL_MENU.restore : PANEL_MENU.maximize} keys={keysFor('panel.maximize')}>
            <IconButton label={maximized ? PANEL_MENU.restore : PANEL_MENU.maximize} size="sm" variant="quiet" onClick={() => actions.toggleMaximizePanel()}>
              {maximized ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
          </Tooltip>
        )}
        <Tooltip label={PANEL_MENU.close} keys={keysFor('panel.toggle')}>
          <IconButton label={PANEL_MENU.close} size="sm" variant="quiet" onClick={() => actions.closePanel()}><X /></IconButton>
        </Tooltip>
      </div>
      <div key={tab} role="tabpanel" id={`panel-panel-${tab}`} aria-labelledby={`panel-tab-${tab}`} className="tab-in flex min-h-0 flex-1 flex-col">
        {views[tab]}
      </div>
    </>
  );
}
