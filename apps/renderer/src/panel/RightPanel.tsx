import { ChevronDown, ArrowLeft, Ellipsis, Maximize2, Minimize2, PictureInPicture2, X } from 'lucide-react';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { ACTION_COPY, keysFor, PANEL_MENU } from '#config';
import { usePanelPopOut, useRegisterPopOut } from './panelPopOut';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useElementWidth } from '../lib/useElementWidth';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { useShell } from '../shell/AppShell';
import { Button, IconButton, Tabs, Tooltip } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { menuModel } from '../ui/menuModel';

/**
 * ticket 1247 (owner issue 3, DESIGN-V3 "Right panel"): the tabs are words, never a row of bare icons. A narrow panel keeps Changes, Files and
 * Browser (and the tab in front) in the row; the rest go under More, still named. r2: Opened (what you opened from the chat) is in the row only
 * while it is in front (an open from the chat brings it there, with a brief highlight); otherwise it waits under More.
 */
export function panelTabs(tab: PanelTab, headerW: number | null): { shown: PanelTab[]; more: PanelTab[] } {
  const all = PANEL_MENU.tabOrder.filter((t) => t !== 'details' || tab === 'details') as PanelTab[];
  const aside: PanelTab[] = tab === 'details' ? [] : ['details'];
  if (headerW === null) return { shown: all, more: aside };
  const f = PANEL_MENU.fit;
  const width = (t: PanelTab): number => PANEL_MENU.tabLabel[t].length * f.charPx + f.tabPadPx;
  let room = headerW - f.chromePx - width(tab);
  const keep = new Set<PanelTab>([tab]);
  for (const t of all) {
    if (t === tab) continue;
    if (width(t) > room) break;
    room -= width(t);
    keep.add(t);
  }
  return { shown: all.filter((t) => keep.has(t)), more: [...all.filter((t) => !keep.has(t)), ...aside] };
}

/** ticket 1247 r2: true for a moment after the panel switched to `watch` (the tab says "here it is" without moving anything). */
function useJustOpened(tab: PanelTab, watch: PanelTab): boolean {
  const [on, setOn] = useState(false);
  const prev = useRef(tab);
  useEffect(() => {
    const was = prev.current;
    prev.current = tab;
    if (tab !== watch || was === watch) return undefined;
    setOn(true);
    const t = window.setTimeout(() => setOn(false), PANEL_MENU.openedFlashMs);
    return () => window.clearTimeout(t);
  }, [tab, watch]);
  return on && tab === watch;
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
  const flash = useJustOpened(tab, 'details');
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
  const { shown, more } = panelTabs(tab, headerW);
  // ticket 1247 r2: a docked panel runs the window's full height, so its tab row is the window's header line there: draggable where nothing is.
  const docked = !panelReplaces && !maximized;
  const label = (t: PanelTab): string => PANEL_MENU.tabLabel[t];
  return (
    <>
      {/* ticket 59, 1247 r2: the header's height (44), so the panel's tab row and the chat's header share one line across the window. */}
      <div ref={header} data-panel-header className={cn('flex h-topbar shrink-0 items-center gap-1 border-b border-border px-2 [&_button]:app-no-drag [&_[role=tablist]]:app-no-drag', docked && 'app-drag')}>
        {/* R2-64: the window is too narrow for chat and panel side by side, so the panel took the chat's place; this is the way back (same as Close, named for where it goes). */}
        {panelReplaces && !maximized ? <PanelBack /> : null}
        <Tabs label="Panel" variant="underline" idBase="panel" items={shown.map((t) => ({ value: t, label: label(t), testId: `panel-tab-${t}`, ...(t === 'details' && flash ? { className: 'rounded-md bg-accent-surface transition-base', attrs: { 'data-just-opened': '' } } : { className: 'transition-base' }) }))} value={tab} onValueChange={(t) => actions.openPanel(t)} className="h-full" />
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
