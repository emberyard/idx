import { FileDiff, FolderTree, Globe, Info, SquareTerminal, X } from 'lucide-react';
import { DETAILS, keysFor, PANEL_MENU } from '#config';
import type { PanelTab } from '../host/rpc';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import type { IdxState } from '../store/store';
import { useActions, useIdx } from '../store/context';
import { IconButton, Tooltip } from '../ui';

const TABS: readonly { value: PanelTab; label: string; icon: typeof FileDiff }[] = [
  { value: 'files', label: 'Files', icon: FolderTree },
  { value: 'browser', label: 'Browser', icon: Globe },
  { value: 'diff', label: 'Diff', icon: FileDiff },
  { value: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { value: 'details', label: DETAILS.copy.tab, icon: Info },
];

/** True when the chat in front has a turn the host can diff (its files-changed part is marked `diff: true`). */
function chatHasChanges(s: IdxState): boolean {
  const id = selectActiveSessionId(s);
  const messages = id ? s.messages[id] : undefined;
  return !!messages && messages.some((m) => m.parts.some((p) => p.type === 'files_changed' && p.diff === true));
}

/**
 * ticket 926: the open panel has nothing to show for this chat, so it folds to `PanelRail` instead of a third of the window saying
 * "No changes in this chat yet" (desktop critique: 30% at 4K, 35% at 1024 with the chat squeezed to about 410 px). Only the Diff
 * tab can be empty this way (Files, Terminal, Browser and Details always hold something to act on); a diff the person asked for
 * (`diffTarget`) or one popped out into its own window never folds. It opens out by itself the moment the chat has a change.
 */
export function selectPanelFolded(s: IdxState): boolean {
  if (!s.rightPanel.open || s.panelMaximized || s.view !== 'chat' || s.rightPanel.tab !== 'diff') return false;
  if (s.activeProjectId && poppedElsewhere(s, { kind: 'diff', projectId: s.activeProjectId, ref: {} }) !== null) return false;
  if (s.diffTarget && s.diffTarget.sessionId === selectActiveSessionId(s)) return false;
  return !chatHasChanges(s);
}

/** The folded panel: one icon per tab (opening it opens the panel there) and Close. Diff is dimmed with the reason in its tooltip. */
export function PanelRail() {
  const actions = useActions();
  const tab = useIdx((s) => s.rightPanel.tab);
  return (
    <aside aria-label={PANEL_MENU.rail.label} data-close-pane="panel" data-testid="panel-rail"
      className="flex w-panel-rail shrink-0 flex-col items-center gap-1 border-l border-border bg-background py-2">
      {TABS.map(({ value, label, icon: Icon }) => {
        const empty = value === 'diff';
        const hint = empty ? PANEL_MENU.rail.diffEmpty : PANEL_MENU.rail.open(label);
        return (
          <Tooltip key={value} label={hint}>
            <IconButton label={hint} size="sm" variant="ghost-muted" aria-pressed={value === tab} disabled={empty} data-rail-tab={value}
              onClick={() => actions.openPanel(value)}><Icon /></IconButton>
          </Tooltip>
        );
      })}
      <div className="flex-1" />
      <Tooltip label={PANEL_MENU.close} keys={keysFor('panel.toggle')}>
        <IconButton label={PANEL_MENU.close} size="sm" variant="ghost-muted" onClick={() => actions.closePanel()}><X /></IconButton>
      </Tooltip>
    </aside>
  );
}
