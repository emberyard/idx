import { AGENT_RUNS, INFO_PAGE, keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { useListedCount } from '../agentruns/listed';
import { Bot, FileDiff, FolderTree, Globe, ListChecks, type LucideIcon, SquareTerminal } from 'lucide-react';
import { useMemo } from 'react';
import { useIdx } from '../store/context';
import { selectPanelOpen } from '../store/selectors';
import { hasPane } from '../panes/paneLayout';
import { usePaneCommands, useScopedPaneKey } from '../panel/RightPanel';
import { usePaneStore } from '../panes/paneStore';
import { useChatScope, useChatSessionId } from '../store/chatScope';
import { IconButton, Tooltip } from '../ui';
import { agentItemsOf, useChatTimeline } from '../details/useChatItems';
import { useAgentsMemory } from '../agentruns/agentsMemory';

type ToggleTab = (typeof TOP_BAR.panelToggles)[number];
const ICON: Record<ToggleTab, LucideIcon> = { info: ListChecks, diff: FileDiff, files: FolderTree, browser: Globe, terminal: SquareTerminal };
const KEY = { info: 'panel.info', diff: 'panel.diff', files: 'panel.files', browser: 'panel.browser', terminal: 'panel.terminal' } as const satisfies Record<ToggleTab, string>;

/** The info control keeps its icon. Its name is Info. */
const tabName = (t: ToggleTab): string => (t === 'info' ? INFO_PAGE.label : PANEL_MENU.tabLabel[t]);

/**
 * The Agents button: there only while the chat has sub-agent runs or workers, with how many. It opens the Agents group on its list, or puts the group away when it is open.
 */
function AgentsToggle({ passive, open }: { passive: boolean; open: boolean }) {
  const panes = usePaneCommands();
  const chat = useChatSessionId();
  const timeline = useChatTimeline(chat);
  // ticket 1329: the same count as the pane's header: the reply's agents and this chat's workers.
  const runs = useMemo(() => agentItemsOf(timeline).length, [timeline]);
  const n = useListedCount(chat, runs);
  if (n === 0 || !chat) return null;
  const on = open && hasPane(panes.layout, 'agents');
  const name = PANEL_MENU.tabLabel.agents;
  return (
    <Tooltip label={name} side="bottom">
      <IconButton size="md" variant="quiet" label={AGENT_RUNS.button.count(name, n)} aria-pressed={on} {...(passive ? { 'data-pane-toggle': 'agents' } : { 'data-panel-toggle': 'agents' })}
        onClick={() => { if (on) panes.close('agents'); else { useAgentsMemory.getState().showAll(chat); panes.open('agents'); } }}>
        <span className="relative inline-grid place-items-center">
          <Bot aria-hidden />
          <span data-agents-count aria-hidden className="absolute -right-2 -top-1.5 min-w-3.5 rounded-full bg-overlay-selected px-1 text-center type-caption tabular-nums text-foreground">{n}</span>
        </span>
      </IconButton>
    </Tooltip>
  );
}

/**
 * What you can open beside the chat. Each button keeps its icon. Info is the name of the first one.
 * A button opens its pane, or closes that pane when it is open.
 */
export function PanelToggles() {
  const panes = usePaneCommands();
  const scope = useChatScope();
  const grouped = !!scope && scope.columns > 1;
  const passive = grouped && !scope.focused;
  const key = useScopedPaneKey();
  const hidden = usePaneStore((s) => (key ? s.hidden[key] === true : false));
  const windowOpen = useIdx(selectPanelOpen);
  const open = passive ? !hidden : windowOpen;
  return (
    <div data-testid="panel-toggles" className="app-no-drag flex shrink-0 items-center gap-0.5">
      {TOP_BAR.panelToggles.map((t) => {
        const Icon = ICON[t];
        const name = tabName(t);
        const on = open && hasPane(panes.layout, t);
        return (
          <Tooltip key={t} label={name} keys={keysFor(KEY[t])} side="bottom">
            <IconButton size="md" variant="quiet" label={name} aria-pressed={on} {...(passive ? { 'data-pane-toggle': t } : { 'data-panel-toggle': t })} onClick={() => (on ? panes.close(t) : panes.open(t))}>
              <Icon aria-hidden />
            </IconButton>
          </Tooltip>
        );
      })}
      <AgentsToggle passive={passive} open={open} />
    </div>
  );
}
