import { keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { ClipboardList, FolderTree, Globe, ListChecks, type LucideIcon, Server, SquareTerminal } from 'lucide-react';
import { useIdx } from '../store/context';
import { selectPanelOpen } from '../store/selectors';
import { hasPane } from '../panes/paneLayout';
import { usePaneCommands, useScopedPaneKey } from '../panel/RightPanel';
import { usePaneStore } from '../panes/paneStore';
import { useChatScope } from '../store/chatScope';
import { IconButton, type MenuEntry, Tooltip } from '../ui';
import { formatShortcut } from '../lib/format';
import { useHostUi } from '../host/hostSession';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useWindowSize } from '../lib/useWindowSize';
import { useMasterHere } from '../master/useMaster';
import { useShell } from './AppShell';

type ToggleTab = (typeof TOP_BAR.panelToggles)[number];
const ICON: Record<ToggleTab, LucideIcon> = { info: ListChecks, files: FolderTree, browser: Globe };
const KEY = { info: 'panel.info', files: 'panel.files', browser: 'panel.browser', terminal: 'panel.terminal' } as const;

/**
 * ticket 1600: what the four panel buttons do not cover (the coordinator's work list in a narrow window, This Mac), as rows of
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
  const { only } = useShell();
  const setHostOpen = useHostUi((s) => s.setOpen);
  const entries = (): MenuEntry[] => {
    const list: MenuEntry[] = [];
    if (master.master && !master.draft && width < MASTER_CHAT.master.panel.minWindow) {
      const lit = open && hasPane(panes.layout, 'work');
      list.push({ kind: 'item', id: 'more-work', label: PANEL_MENU.tabLabel.work, description: TOP_BAR.panelMore.what.work ?? '', icon: ClipboardList, checked: lit, onSelect: () => (lit ? panes.close('work') : panes.open('work')) });
    }
    // ticket 2018: one control in the header is called Terminal (the Chat | Terminal switch); the terminal panel is a row here.
    const shown = open && hasPane(panes.layout, 'terminal') && (passive || only !== 'details');
    list.push({ kind: 'item', id: 'more-terminal', label: PANEL_MENU.terminalPanel, description: TOP_BAR.panelMore.what.terminal ?? '', icon: SquareTerminal, keys: keysFor(KEY.terminal), checked: shown, onSelect: () => (shown ? panes.close('terminal') : panes.open('terminal')) });
    if (!passive) list.push({ kind: 'item', id: 'more-host', label: hostLabel, description: TOP_BAR.panelMore.hostLine, icon: Server, onSelect: () => setHostOpen(true) });
    return list;
  };
  return { entries };
}

/**
 * ticket 1259 / ticket 2008: what you can open beside the chat. Icon buttons (`TOP_BAR.panelToggles`), one form at every width, each named
 * with its key on hover and to VoiceOver; one click opens its pane, shows it or closes it, and an open one is lit. ticket 1600: the rest (This Mac,
 * the coordinator's work list) are the Panels group of the chat's ... menu (`usePanelMenu`). ticket 1948: no count and no dot on any of them.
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
  // ticket 2018: a panel waiting behind the one right column is not lit: its button shows it.
  const { only } = useShell();
  const toggle = (t: string, on: boolean): void => { if (on) panes.close(t as never); else panes.open(t as never); };
  const on = (t: string): boolean => open && hasPane(panes.layout, t as never) && (passive || only === null || (only === 'details') === (t === 'info'));
  return (
    <div data-testid="panel-toggles" className="app-no-drag flex shrink-0 items-center gap-0.5">
      {TOP_BAR.panelToggles.map((t) => {
        const Icon = ICON[t];
        const name = PANEL_MENU.tabLabel[t];
        const lit = on(t);
        const attrs = passive ? { 'data-pane-toggle': t } : { 'data-panel-toggle': t };
        return (
          <Tooltip key={t} label={name} keys={keysFor(KEY[t])} side="bottom">
            {/* VoiceOver hears the name, then the key, also before the hover text is up. */}
            <IconButton size={grouped ? 'sm' : 'md'} variant="quiet" label={name} aria-description={formatShortcut(keysFor(KEY[t]))} aria-pressed={lit} {...attrs} onClick={() => toggle(t, lit)}>
              <Icon aria-hidden />
            </IconButton>
          </Tooltip>
        );
      })}
    </div>
  );
}
