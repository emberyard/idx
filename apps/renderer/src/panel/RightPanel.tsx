import { ChevronDown, ArrowLeft, Ellipsis, Maximize2, Minimize2, PictureInPicture2, X } from 'lucide-react';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { ACTION_COPY, keysFor, LAYOUT, PANEL_MENU } from '#config';
import { usePanelPopOut, useRegisterPopOut } from './panelPopOut';
import { type ReactNode, useRef } from 'react';
import { useElementWidth } from '../lib/useElementWidth';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { useShell } from '../shell/AppShell';
import { useChatDetails } from '../details/detailsMemory';
import { Button, IconButton, Tabs, Tooltip } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';

/**
 * ticket 1247 (owner issue 3, DESIGN-V3 "Right panel"): the tabs are words, never a row of bare icons. Opened shows only while something is open
 * (or it is in front). A narrow panel keeps Changes, Files and Browser (and the tab in front) in the row; the rest go under More, still named.
 */
export function panelTabs(opened: boolean, tab: PanelTab, headerW: number | null): { shown: PanelTab[]; more: PanelTab[] } {
  const all = PANEL_MENU.tabOrder.filter((t) => t !== 'details' || opened || tab === 'details') as PanelTab[];
  const roomy = LAYOUT.panelTabLabelsMinWidth + Math.max(0, all.length - (PANEL_MENU.tabOrder.length - 1)) * LAYOUT.panelTabExtraPx;
  if (headerW === null || headerW >= roomy) return { shown: all, more: [] };
  const first = new Set<PanelTab>(headerW >= LAYOUT.panelActiveLabelMinWidth ? PANEL_MENU.tabsFirst : []);
  first.add(tab);
  return { shown: all.filter((t) => first.has(t)), more: all.filter((t) => !first.has(t)) };
}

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

export function RightPanel({ views }: { views: Partial<Record<PanelTab, ReactNode>> }) {
  const tab = useIdx((s) => s.rightPanel.tab);
  const maximized = useIdx((s) => s.panelMaximized);
  const actions = useActions();
  // ticket 7: the Changes tab pops out from here (Terminal and Files pop their current tab / file out themselves).
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useIdx(selectActiveSessionId);
  const diffPopped = useIdx((s) => (s.activeProjectId ? poppedElsewhere(s, { kind: 'diff', projectId: s.activeProjectId, ref: {} }) !== null : false));
  const details = useChatDetails(sessionId);
  const opened = details.pinned.length > 0 || details.preview !== null;
  const { panelReplaces } = useShell();
  const header = useRef<HTMLDivElement>(null);
  const headerW = useElementWidth(header);
  useRegisterPopOut('diff', projectId && !diffPopped ? () => void actions.popOut({ kind: 'diff', projectId, ref: sessionId ? { sessionId } : {} }) : null);
  const popOut = usePanelPopOut((s) => s.byTab[tab]);
  const menu: MenuEntry[] = menuModel([
    { kind: 'item', id: 'pop-out', label: ACTION_COPY.popOut, icon: PictureInPicture2, description: PANEL_MENU.popOutWhat[tab], disabled: !popOut, onSelect: () => popOut?.() },
    { kind: 'separator', id: 'sep-window' },
    { kind: 'item', id: 'maximize', label: maximized ? PANEL_MENU.restore : PANEL_MENU.maximize, icon: maximized ? Minimize2 : Maximize2, keys: keysFor('panel.maximize'), onSelect: () => actions.toggleMaximizePanel() },
    { kind: 'item', id: 'close', label: PANEL_MENU.close, icon: X, keys: keysFor('panel.toggle'), onSelect: () => actions.closePanel() },
  ]);
  const { shown, more } = panelTabs(opened, tab, headerW);
  const label = (t: PanelTab): string => PANEL_MENU.tabLabel[t];
  return (
    <>
      {/* ticket 59: the same row height as the chat header beside it, so the two hairlines line up across the window. */}
      <div ref={header} data-panel-header className="flex h-row-slim shrink-0 items-center gap-1 border-b border-border px-2">
        {/* R2-64: the window is too narrow for chat and panel side by side, so the panel took the chat's place; this is the way back (same as Close, named for where it goes). */}
        {panelReplaces && !maximized ? <PanelBack /> : null}
        <Tabs label="Panel" variant="underline" idBase="panel" items={shown.map((t) => ({ value: t, label: label(t), testId: `panel-tab-${t}` }))} value={tab} onValueChange={(t) => actions.openPanel(t)} className="h-full" />
        {more.length > 0 ? (
          <DropdownMenu label={PANEL_MENU.moreTabsLabel} openOn="first"
            entries={more.map((t) => ({ kind: 'item' as const, id: t, label: label(t), onSelect: () => actions.openPanel(t) }))}
            trigger={(p) => <Button {...p} size="sm" variant="quiet" data-panel-more>{PANEL_MENU.moreTabs}<ChevronDown aria-hidden /></Button>} />
        ) : null}
        <div className="min-w-0 flex-1" />
        {/* ticket 565: Pop out lives in this menu, never as a header button (a stray click opened a window). */}
        <DropdownMenu label={PANEL_MENU.label} entries={menu} openOn="first" descriptions="tooltip" align="end"
          trigger={(p) => <Tooltip label={PANEL_MENU.label}><IconButton {...p} label={PANEL_MENU.label} size="sm" variant="quiet" data-panel-menu><Ellipsis /></IconButton></Tooltip>} />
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
