import { keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { ClipboardList, FolderTree, Globe, ListChecks, type LucideIcon, PanelRight, Server, SquareTerminal } from 'lucide-react';
import { useIdx } from '../store/context';
import { selectPanelOpen } from '../store/selectors';
import { hasPane } from '../panes/paneLayout';
import { usePaneCommands, useScopedPaneKey } from '../panel/RightPanel';
import { usePaneStore } from '../panes/paneStore';
import { useChatScope } from '../store/chatScope';
import { Button, DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';
import { useHostUi } from '../host/hostSession';
import { cn } from '../lib/cn';
import { useLayoutEffect, useRef, useState } from 'react';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useWindowSize } from '../lib/useWindowSize';
import { useMasterHere } from '../master/useMaster';

type ToggleTab = (typeof TOP_BAR.panelToggles)[number];
const ICON: Record<ToggleTab, LucideIcon> = { info: ListChecks, files: FolderTree, browser: Globe, terminal: SquareTerminal };
const KEY = { info: 'panel.info', files: 'panel.files', browser: 'panel.browser', terminal: 'panel.terminal' } as const satisfies Record<ToggleTab, string>;

/** ticket 1570: the width of the header this group sits in, by layout (not a window breakpoint): words from `TOP_BAR.panelLabelsFrom`; unknown reads as roomy. */
function useHeaderWidth(ref: React.RefObject<HTMLElement | null>): number | null {
  const [w, setW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const host = ref.current?.closest('header');
    if (!host) return undefined;
    const read = (): void => { const x = Math.round(host.getBoundingClientRect().width); if (x > 0) setW(x); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(host);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/**
 * ticket 1600: what the four named buttons do not cover (the coordinator's work list in a narrow window, This Mac), as rows of
 * the chat's ... menu under its Panels group. The separate More button is gone; this is the one place those panels are opened from the header.
 */
export function usePanelMenu(): { entries(): MenuEntry[] } {
  const panes = usePaneCommands();
  const scope = useChatScope();
  const grouped = !!scope && scope.columns > 1;
  const passive = grouped && !scope.focused;
  const key = useScopedPaneKey();
  const hidden = usePaneStore((s) => (key ? s.hidden[key] === true : false));
  const windowOpen = useIdx(selectPanelOpen);
  const open = passive ? !hidden : windowOpen;
  const master = useMasterHere();
  const { width } = useWindowSize();
  const hostLabel = useHostUi((s) => s.label);
  const setHostOpen = useHostUi((s) => s.setOpen);
  const entries = (): MenuEntry[] => {
    const list: MenuEntry[] = [];
    if (master.master && !master.draft && width < MASTER_CHAT.master.panel.minWindow) {
      const lit = open && hasPane(panes.layout, 'work');
      list.push({ kind: 'item', id: 'more-work', label: PANEL_MENU.tabLabel.work, description: TOP_BAR.panelMore.what.work ?? '', icon: ClipboardList, checked: lit, onSelect: () => (lit ? panes.close('work') : panes.open('work')) });
    }
    if (!passive) list.push({ kind: 'item', id: 'more-host', label: hostLabel, description: TOP_BAR.panelMore.hostLine, icon: Server, onSelect: () => setHostOpen(true) });
    return list;
  };
  return { entries };
}

/**
 * ticket 1259 / ticket 1570: what you can open beside the chat, named. Four buttons (`TOP_BAR.panelToggles`) with a word each while the header is wide
 * (an icon with the name on hover when it is narrow), each opens its pane or closes it when it is open. ticket 1600: the rest (This Mac, the
 * coordinator's work list) are the Panels group of the chat's ... menu (`usePanelMenu`). ticket 1948: no count and no dot on any of them.
 */
export function PanelToggles() {
  const panes = usePaneCommands();
  // ticket 1273: in a chat group the buttons light for THAT chat's panes; a group that is not focused shows its panes unless put away.
  const scope = useChatScope();
  const grouped = !!scope && scope.columns > 1;
  const passive = grouped && !scope.focused;
  const key = useScopedPaneKey();
  const hidden = usePaneStore((s) => (key ? s.hidden[key] === true : false));
  const windowOpen = useIdx(selectPanelOpen);
  const open = passive ? !hidden : windowOpen;
  const toggle = (t: string, on: boolean): void => { if (on) panes.close(t as never); else panes.open(t as never); };
  const on = (t: string): boolean => open && hasPane(panes.layout, t as never);
  const root = useRef<HTMLDivElement>(null);
  const headerW = useHeaderWidth(root);
  const labelled = headerW === null || headerW >= TOP_BAR.panelLabelsFrom;
  // ticket 1655: a very narrow header (a 720 px window) keeps ONE button; the four panels are its menu rows, so the title keeps its room.
  const oneMenu = headerW !== null && headerW < TOP_BAR.panelGroupBelow;
  if (oneMenu) {
    const anyLit = TOP_BAR.panelToggles.some((t) => on(t));
    return (
      <div ref={root} data-testid="panel-toggles" data-grouped="" className="app-no-drag flex shrink-0 items-center gap-0.5">
        <DropdownMenu label={TOP_BAR.panelsMenu} side="bottom" align="end"
          entries={TOP_BAR.panelToggles.map((t): MenuEntry => ({ kind: 'item', id: `panel-${t}`, label: PANEL_MENU.tabLabel[t], icon: ICON[t], checked: on(t), keys: keysFor(KEY[t]), onSelect: () => toggle(t, on(t)) }))}
          trigger={(p) => (
            <IconButton {...p} size="md" variant="quiet" label={TOP_BAR.panelsMenu} aria-pressed={anyLit}>
              <PanelRight aria-hidden />
            </IconButton>
          )} />
      </div>
    );
  }
  return (
    <div ref={root} data-testid="panel-toggles" data-labelled={labelled || undefined} className="app-no-drag flex shrink-0 items-center gap-0.5">
      {TOP_BAR.panelToggles.map((t) => {
        const Icon = ICON[t];
        const name = PANEL_MENU.tabLabel[t];
        const lit = on(t);
        const attrs = passive ? { 'data-pane-toggle': t } : { 'data-panel-toggle': t };
        return (
          <Tooltip key={t} label={t === 'terminal' ? `${name}. ${TOP_BAR.panelMore.what.terminal}` : name} keys={keysFor(KEY[t])} side="bottom">
            {/* ticket 2004: the header already says Terminal once (the Chat | Terminal switch), so the panel is its icon, named on hover. */}
            {labelled && t !== 'terminal' ? (
              <Button variant="quiet" size="sm" aria-label={name} aria-pressed={lit} {...attrs}
                className={cn('shrink-0 gap-1.5', lit ? 'text-foreground' : 'text-muted-foreground')} onClick={() => toggle(t, lit)}>
                <Icon aria-hidden />
                <span>{name}</span>
              </Button>
            ) : (
              <IconButton size="md" variant="quiet" label={name} aria-pressed={lit} {...attrs} onClick={() => toggle(t, lit)}>
                <Icon aria-hidden />
              </IconButton>
            )}
          </Tooltip>
        );
      })}
    </div>
  );
}
