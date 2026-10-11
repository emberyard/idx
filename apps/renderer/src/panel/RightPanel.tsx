import { FileDiff, FolderTree, Globe, Maximize2, Minimize2, SquareTerminal, X } from 'lucide-react';
import { keysFor, LAYOUT } from '#config';
import { type ReactNode, useRef } from 'react';
import { useNarrowerThan } from '../lib/useElementWidth';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { IconButton, Tabs, Tooltip } from '../ui';

const TABS = [
  { value: 'files', label: 'Files', icon: FolderTree },
  { value: 'browser', label: 'Browser', icon: Globe },
  { value: 'diff', label: 'Diff', icon: FileDiff },
  { value: 'terminal', label: 'Terminal', icon: SquareTerminal },
] as const;

export function RightPanel({ views }: { views: Record<PanelTab, ReactNode> }) {
  const tab = useIdx((s) => s.rightPanel.tab);
  const maximized = useIdx((s) => s.panelMaximized);
  const actions = useActions();
  const header = useRef<HTMLDivElement>(null);
  // a narrow panel shows icon-only tabs instead of clipping the last label off its edge.
  const iconOnly = useNarrowerThan(header, LAYOUT.panelTabLabelsMinWidth);
  return (
    <>
      <div ref={header} data-icon-tabs={iconOnly || undefined} className="flex h-topbar shrink-0 items-center gap-2 border-b border-border px-2">
        <Tabs label="Panel" variant="underline" idBase="panel" items={TABS} value={tab} iconOnly={iconOnly} onValueChange={(t) => actions.openPanel(t)} />
        <div className="flex-1" />
        <Tooltip label={maximized ? 'Restore panel' : 'Maximize panel'} keys={keysFor('panel.maximize')}>
          <IconButton label={maximized ? 'Restore panel' : 'Maximize panel'} size="sm" variant="ghost-muted" onClick={() => actions.toggleMaximizePanel()}>
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        </Tooltip>
        <IconButton label="Close panel" size="sm" variant="ghost-muted" onClick={() => actions.closePanel()}><X /></IconButton>
      </div>
      <div role="tabpanel" id={`panel-panel-${tab}`} aria-labelledby={`panel-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
        {views[tab]}
      </div>
    </>
  );
}
