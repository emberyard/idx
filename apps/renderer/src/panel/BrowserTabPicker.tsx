import { BROWSER_LOAD, keysFor } from '#config';
import { FileText } from 'lucide-react';
import { useMemo } from 'react';
import type { BrowserTab } from '../host/preload';
import { BrandIcon } from '../ui/BrandIcon';
import { type PickerCopy, type PickerTab, TabPicker } from '../ui/TabPicker';
import { isFileTab, tabDetail, tabLabel } from './browserTabs';

const T = BROWSER_LOAD.tabs;
const NEW_TAB = BROWSER_LOAD.bar.newTab;

/** ticket 657: a file (report) tab shows a page icon; a site its favicon, else a globe. */
export function TabIcon({ tab }: { tab: BrowserTab }) {
  if (isFileTab(tab)) return <FileText aria-hidden data-tab-kind="file" className="size-icon-sm shrink-0 text-muted-foreground" />;
  return tab.favicon
    ? <img src={tab.favicon} alt="" aria-hidden data-tab-kind="site" className="size-icon-sm shrink-0 rounded-sm" />
    : <BrandIcon id="browser" size="icon-sm" data-tab-kind="site" className="text-muted-foreground" />;
}

const COPY: PickerCopy = { allTabs: T.allTabs, allTabsLabel: T.allTabsLabel, search: T.search, noMatch: T.noMatch, closeOthers: T.closeOthers, closeAll: T.closeAll, closeTab: BROWSER_LOAD.bar.closeTab };

/**
 * ticket 657: every Browser tab of the project in one searchable list (the "All tabs N" button and ⌘⇧A). Files (reports) and sites are listed
 * apart. Ticket 1338: the list itself is the kit's `TabPicker`, shared with the Opened pane.
 */
export function BrowserTabPicker({ tabs, open, onOpenChange, onSelect, onClose, onCloseMany, projectPath, showButton, compact = false }: {
  tabs: readonly BrowserTab[];
  open: boolean;
  onOpenChange(open: boolean): void;
  onSelect(id: string): void;
  onClose(id: string): void;
  onCloseMany(which: 'others' | 'all', pivot: string): void;
  projectPath: string | null;
  /** The strip shows the button only when some tabs do not fit; the key opens the list either way. */
  showButton: boolean;
  /** ticket 1352: the chip shows only its count, so a lone tab in front keeps a readable name. */
  compact?: boolean;
}) {
  const rows = useMemo(() => tabs.map((t): PickerTab => ({ id: t.id, label: tabLabel(t, NEW_TAB), detail: tabDetail(t, projectPath), icon: <TabIcon tab={t} />, group: isFileTab(t) ? T.reports : T.sites, current: t.active })), [tabs, projectPath]);
  return (
    <TabPicker tabs={rows} groups={[T.reports, T.sites]} copy={COPY} keys={keysFor('browser.allTabs')} open={open} onOpenChange={onOpenChange} onSelect={onSelect} onClose={onClose}
      onCloseMany={onCloseMany} showButton={showButton} compact={compact} listTestId="browser-tab-picker" />
  );
}
