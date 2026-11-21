import { keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { FileDiff, FolderTree, Globe, ListChecks, type LucideIcon, SquareTerminal } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { selectPanelOpen } from '../store/selectors';
import { hasPane } from '../panes/paneLayout';
import { usePaneCommands, useScopedPaneKey } from '../panel/RightPanel';
import { usePaneStore } from '../panes/paneStore';
import { useChatScope } from '../store/chatScope';
import { Button, IconButton, Tooltip } from '../ui';

type ToggleTab = (typeof TOP_BAR.panelToggles)[number];
const ICON: Record<ToggleTab, LucideIcon> = { info: ListChecks, diff: FileDiff, files: FolderTree, browser: Globe, terminal: SquareTerminal };
/** An open pane that is not the one in front: no fill, accent ink on the icon, so one button at most reads as pressed. */
const OPEN_NOT_FRONT = 'aria-pressed:bg-transparent aria-pressed:hover:bg-overlay-hover aria-pressed:text-foreground [&_svg]:text-accent-text';
const KEY = { info: 'panel.info', diff: 'panel.diff', files: 'panel.files', browser: 'panel.browser', terminal: 'panel.terminal' } as const satisfies Record<ToggleTab, string>;

/**
 * ticket 1259: what you can open beside the chat, named. ticket 1265: each button opens its pane, or closes that pane when it is open; every
 * open pane is selected (accent surface), since several show at once. Icon-only when the chat header is narrower than `TOP_BAR.panelLabelsFrom`, with the name and shortcut on hover always.
 */
export function PanelToggles() {
  const actions = useActions();
  const panes = usePaneCommands();
  // ticket 1273: in a chat group the buttons light for THAT chat's panes; a group that is not focused shows its panes unless put away.
  const scope = useChatScope();
  const grouped = !!scope && scope.columns > 1;
  const passive = grouped && !scope.focused;
  const key = useScopedPaneKey();
  const hidden = usePaneStore((s) => (key ? s.hidden[key] === true : false));
  const windowOpen = useIdx(selectPanelOpen);
  const open = passive ? !hidden : windowOpen;
  // ticket 1274 (real-app sweep 18): several panes can be open, but only the one in front reads as pressed; the others are marked open by their ink.
  const windowFront = useIdx((s) => s.rightPanel.tab);
  const front = passive ? panes.layout.columns[0]?.stacks[0]?.active : windowFront;
  const box = useRef<HTMLDivElement>(null);
  const windowWidth = useWindowSize().width;
  // The chat header's own width decides, not the window's: with panes beside the chat a 2560 window still has a narrow header.
  const [headerWidth, setHeaderWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const header = box.current?.closest('header');
    if (!header) return undefined;
    const read = () => { const w = header.getBoundingClientRect().width; setHeaderWidth(w > 0 ? Math.round(w) : null); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);
  const labelled = !grouped && (headerWidth ?? windowWidth) >= TOP_BAR.panelLabelsFrom;
  return (
    <div ref={box} data-testid="panel-toggles" data-labelled={labelled || undefined} className="app-no-drag flex shrink-0 items-center gap-0.5">
      {TOP_BAR.panelToggles.map((t) => {
        const Icon = ICON[t];
        const name = PANEL_MENU.tabLabel[t];
        const on = open && hasPane(panes.layout, t);
        const mark = on && front !== t ? OPEN_NOT_FRONT : undefined;
        return (
          <Tooltip key={t} label={name} keys={keysFor(KEY[t])} side="bottom">
            {labelled ? (
              <Button size="sm" variant="quiet" selectedTone="accent" aria-label={name} aria-pressed={on} {...(passive ? { 'data-pane-toggle': t } : { 'data-panel-toggle': t })} data-front={(on && front === t) || undefined} className={mark} onClick={() => (on ? panes.close(t) : actions.openPanel(t))}>
                <Icon aria-hidden />
                <span>{name}</span>
              </Button>
            ) : (
              <IconButton size="sm" variant="quiet" selectedTone="accent" label={name} aria-pressed={on} {...(passive ? { 'data-pane-toggle': t } : { 'data-panel-toggle': t })} data-front={(on && front === t) || undefined} className={mark} onClick={() => (on ? panes.close(t) : actions.openPanel(t))}>
                <Icon aria-hidden />
              </IconButton>
            )}
          </Tooltip>
        );
      })}
    </div>
  );
}
