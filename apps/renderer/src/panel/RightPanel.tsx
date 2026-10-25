import { Ellipsis, FileDiff, FolderTree, Globe, Maximize2, Minimize2, PanelRight, PictureInPicture2, SquareTerminal, X } from 'lucide-react';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { ACTION_COPY, DETAILS, keysFor, LAYOUT } from '#config';
import { type ReactNode, useRef, useState } from 'react';
import { useElementWidth } from '../lib/useElementWidth';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { DropdownMenu, IconButton, Tabs, Tooltip } from '../ui';

const TABS = [
  { value: 'files', label: 'Files', icon: FolderTree },
  { value: 'browser', label: 'Browser', icon: Globe },
  { value: 'diff', label: 'Diff', icon: FileDiff },
  { value: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { value: 'details', label: DETAILS.copy.tab, icon: PanelRight },
] as const;

export function RightPanel({ views }: { views: Record<PanelTab, ReactNode> }) {
  const tab = useIdx((s) => s.rightPanel.tab);
  const maximized = useIdx((s) => s.panelMaximized);
  const actions = useActions();
  // ticket 7: the Diff tab pops out from here (Terminal and Files pop their current tab / file out themselves).
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useIdx(selectActiveSessionId);
  const diffPopped = useIdx((s) => (s.activeProjectId ? poppedElsewhere(s, { kind: 'diff', projectId: s.activeProjectId, ref: {} }) !== null : false));
  const [diffMenu, setDiffMenu] = useState(false);
  const header = useRef<HTMLDivElement>(null);
  // a narrow panel steps down instead of clipping the last label off its edge: every label, then the selected tab's only
  // (ticket 218), then icons only. The thresholds count the buttons on the right (the Diff tab has one more).
  const headerW = useElementWidth(header);
  const iconOnly = headerW === null || headerW >= LAYOUT.panelTabLabelsMinWidth ? false : headerW >= LAYOUT.panelActiveLabelMinWidth ? 'inactive' : true;
  return (
    <>
      {/* ticket 59: the same row height as the chat header beside it, so the two hairlines line up across the window. */}
      <div ref={header} data-icon-tabs={iconOnly === true || undefined} className="flex h-row-slim shrink-0 items-center gap-2 border-b border-border px-2">
        <Tabs label="Panel" variant="underline" idBase="panel" items={TABS} value={tab} iconOnly={iconOnly} onValueChange={(t) => actions.openPanel(t)} />
        <div className="flex-1" />
        {/* ticket 565: pop out is a menu entry, not a button beside Maximize and Close (a stray click opened a window). */}
        {tab === 'diff' && projectId ? (
          <DropdownMenu label="Diff actions" align="end" open={diffMenu} onOpenChange={setDiffMenu}
            entries={diffMenu ? [{ kind: 'item', id: 'pop-out-diff', label: ACTION_COPY.popOut, icon: PictureInPicture2, keys: keysFor('view.popOut'), disabled: diffPopped, onSelect: () => void actions.popOut({ kind: 'diff', projectId, ref: sessionId ? { sessionId } : {} }) }] : []}
            trigger={(p) => <IconButton {...p} label="Diff actions" size="sm" variant="ghost-muted"><Ellipsis /></IconButton>} />
        ) : null}
        <Tooltip label={maximized ? 'Restore panel' : 'Maximize panel'} keys={keysFor('panel.maximize')}>
          <IconButton label={maximized ? 'Restore panel' : 'Maximize panel'} size="sm" variant="ghost-muted" onClick={() => actions.toggleMaximizePanel()}>
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        </Tooltip>
        <Tooltip label="Close panel" keys={keysFor('panel.toggle')}>
          <IconButton label="Close panel" size="sm" variant="ghost-muted" onClick={() => actions.closePanel()}><X /></IconButton>
        </Tooltip>
      </div>
      <div role="tabpanel" id={`panel-panel-${tab}`} aria-labelledby={`panel-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
        {views[tab]}
      </div>
    </>
  );
}
