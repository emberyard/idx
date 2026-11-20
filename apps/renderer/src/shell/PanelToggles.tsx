import { keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { FileDiff, FolderTree, Globe, type LucideIcon, SquareTerminal } from 'lucide-react';
import { cn } from '../lib/cn';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { Button, Tooltip } from '../ui';

type ToggleTab = (typeof TOP_BAR.panelToggles)[number];
const ICON: Record<ToggleTab, LucideIcon> = { diff: FileDiff, files: FolderTree, browser: Globe, terminal: SquareTerminal };
const KEY = { diff: 'panel.diff', files: 'panel.files', browser: 'panel.browser', terminal: 'panel.terminal' } as const satisfies Record<ToggleTab, string>;

/**
 * IDX-1259: what you can open beside the chat, named. Each button opens its panel, or closes the panel when it is already in front.
 * The one in front is selected (accent surface). Icon-only under `TOP_BAR.panelLabelsFrom`, with the name and shortcut on hover always.
 */
export function PanelToggles() {
  const actions = useActions();
  const open = useIdx((s) => s.rightPanel.open);
  const tab = useIdx((s) => s.rightPanel.tab);
  const labelled = useWindowSize().width >= TOP_BAR.panelLabelsFrom;
  return (
    <div role="group" aria-label="Panels" data-testid="panel-toggles" data-labelled={labelled || undefined} className="app-no-drag flex shrink-0 items-center gap-0.5">
      {TOP_BAR.panelToggles.map((t) => {
        const Icon = ICON[t];
        const name = PANEL_MENU.tabLabel[t];
        const on = open && tab === t;
        return (
          <Tooltip key={t} label={name} keys={keysFor(KEY[t])} side="bottom">
            <Button size="sm" variant="quiet" aria-label={name} aria-pressed={on} data-panel-toggle={t}
              className={cn('gap-1.5', labelled ? 'px-2' : 'w-control-sm px-0', on && 'bg-accent-surface text-foreground-strong hover:bg-accent-surface')}
              onClick={() => (on ? actions.closePanel() : actions.openPanel(t))}>
              <Icon aria-hidden className="size-icon shrink-0" />
              {labelled ? <span>{name}</span> : null}
            </Button>
          </Tooltip>
        );
      })}
    </div>
  );
}
