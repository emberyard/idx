import { X } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { IconButton } from './Button';
import { MiddleText } from './MiddleText';
import { rovingTab } from './tablist';
import { Tooltip } from './Tooltip';

/**
 * ticket 1338: ONE tab of a pane's tab row (Browser and Opened draw the same one): icon, a name that truncates, and a close button that shows
 * on the tab in front and on hover / keyboard focus (elsewhere it keeps its room, so the tabs never shift). `closeAlways` shows it on every
 * tab. The row around it is the caller's (`role="tablist"`, roving arrows, overflow); everything else on the wrapper (drag, middle click,
 * context menu, data attributes) passes through.
 */
export function PaneTab({ domId, tabId, selected, icon, label, cut = 'end', tip, onSelect, closeLabel, closeKeys, onClose, closeAlways = false, tabAttrs, className, ...wrapper }: {
  /** The tab button's DOM id (a tabpanel can point at it). */
  domId: string;
  /** What the row's roving keys read back (`data-tab-id`). */
  tabId: string;
  selected: boolean;
  icon: ReactNode;
  label: ReactNode;
  /** How a name too long for the tab is cut: at the end (a page title) or in the middle (a file name: its start and extension both show). */
  cut?: 'end' | 'middle';
  /** Kit tooltip on the tab's name (the full name or path when the label is cut). */
  tip?: string;
  onSelect(): void;
  closeLabel: string;
  closeKeys?: string;
  onClose(): void;
  closeAlways?: boolean;
  /** Extra attributes on the tab button itself (`data-*`, a focus target). */
  tabAttrs?: Record<string, string | number | boolean | undefined>;
} & Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'>) {
  // ticket 1338: a tab is as wide as its icon, whole name and close button, up to `browser-tab-max`; when the row is short every tab shrinks
  // evenly down to `browser-tab-min` (the row moves the rest under "All tabs N"). The name never stretches the tab past its own width.
  const name = cut === 'middle' && typeof label === 'string' ? <MiddleText text={label} /> : <span className="block truncate">{label}</span>;
  const button = (
    <button type="button" role="tab" id={domId} data-tab-id={tabId} aria-selected={selected} tabIndex={selected ? 0 : -1} onClick={onSelect} {...tabAttrs}
      className="idx-tab min-w-0 flex-auto text-left">{name}</button>
  );
  return (
    <div {...wrapper}
      className={cn('group flex h-7 min-w-browser-tab-min max-w-browser-tab-max shrink items-center gap-1 rounded-md pl-2 text-sm', selected ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:text-foreground', className)}>
      {icon}
      {tip ? <Tooltip label={tip} side="bottom" className="min-w-0 flex-auto">{button}</Tooltip> : button}
      <Tooltip label={closeLabel} {...(selected && closeKeys ? { keys: closeKeys } : {})}>
        <IconButton label={closeLabel} tabIndex={-1} size="xs" variant="quiet" data-tab-close={tabId}
          className={cn('shrink-0', !closeAlways && !selected && 'invisible group-hover:visible group-focus-within:visible')} onClick={onClose}><X /></IconButton>
      </Tooltip>
    </div>
  );
}

/**
 * ticket 1338: the row that holds `PaneTab`s: a tablist whose arrow keys (and Home / End) bring the next tab to the front and focus it, the
 * same in the Browser and Opened panes. `onActivate` gets the tab's `tabId`.
 */
export function PaneTabList({ label, onActivate, className, children }: { label: string; onActivate(tabId: string): void; className?: string; children: ReactNode }) {
  return (
    <div role="tablist" aria-label={label} className={cn('flex min-w-0 flex-1 items-center gap-1', className)}
      onKeyDown={(e) => {
        const tab = rovingTab(e.nativeEvent);
        if (!tab) return;
        const id = tab.dataset.tabId;
        if (id) onActivate(id);
        tab.focus();
      }}>
      {children}
    </div>
  );
}
