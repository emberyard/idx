import { keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { FileDiff, FolderTree, Globe, ListChecks, type LucideIcon, SquareTerminal } from 'lucide-react';
import { useActions, useIdx } from '../store/context';
import { selectPanelOpen } from '../store/selectors';
import { hasPane } from '../panes/paneLayout';
import { usePaneCommands } from '../panel/RightPanel';
import { IconButton, Tooltip } from '../ui';

type ToggleTab = (typeof TOP_BAR.panelToggles)[number];
const ICON: Record<ToggleTab, LucideIcon> = { info: ListChecks, diff: FileDiff, files: FolderTree, browser: Globe, terminal: SquareTerminal };
const KEY = { info: 'panel.info', diff: 'panel.diff', files: 'panel.files', browser: 'panel.browser', terminal: 'panel.terminal' } as const satisfies Record<ToggleTab, string>;

/**
 * ticket 1259: what you can open beside the chat, named. ticket 1265: each button opens its pane, or closes that pane when it is open; every
 * open pane is selected (accent surface), since several show at once. Design v4: always icons (18 px), anchored at the header's right, with
 * the name and shortcut in the tooltip and the name as the accessible label; text tabs in a header read as a form toolbar at 2560.
 */
export function PanelToggles() {
  const actions = useActions();
  const open = useIdx(selectPanelOpen);
  const panes = usePaneCommands();
  return (
    <div data-testid="panel-toggles" className="app-no-drag flex shrink-0 items-center gap-0.5">
      {TOP_BAR.panelToggles.map((t) => {
        const Icon = ICON[t];
        const name = PANEL_MENU.tabLabel[t];
        const on = open && hasPane(panes.layout, t);
        return (
          <Tooltip key={t} label={name} keys={keysFor(KEY[t])} side="bottom">
            <IconButton size="sm" variant="quiet" selectedTone="accent" label={name} aria-pressed={on} data-panel-toggle={t} onClick={() => (on ? panes.close(t) : actions.openPanel(t))}>
              <Icon aria-hidden />
            </IconButton>
          </Tooltip>
        );
      })}
    </div>
  );
}
