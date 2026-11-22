import { X } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { IconButton } from './Button';
import { MiddleText } from './MiddleText';
import { Reveal, revealGroup } from './Reveal';
import { rovingTab } from './tablist';
import { Tooltip } from './Tooltip';

/**
 * ticket 1338: ONE tab of a pane's tab row (Browser and Opened draw the same one): icon, name, close. The row gives each tab its `width`
 * (`tabFit.ts`: natural width within 96-220 px; the front tab keeps its width longest). The × sits in the tab in front; on the other tabs it is
 * the kit hover reveal (ticket 1341, `ui/Reveal`): shown at once on hover or keyboard focus inside the tab, and after the pointer leaves it waits
 * the reveal leave delay before fading, so it is still there when the pointer reaches it. The name and the × share a two-column grid: at rest the
 * name takes both columns (no empty gap where the hidden × is); while the × shows the name ends before it (`data-reveal-narrow`, widening back
 * only after the × has faded), so no letter is ever under it. A name too long is cut at the end (a page title) or in the middle (a file name).
 * The row around it is the caller's; everything else on the wrapper (drag, middle click, context menu, data attributes) passes through.
 */
export function PaneTab({ domId, tabId, selected, icon, label, cut = 'end', width, tip, onSelect, closeLabel, closeKeys, onClose, tabAttrs, className, style, ...wrapper }: {
  /** The tab button's DOM id (a tabpanel can point at it). */
  domId: string;
  /** What the row's roving keys read back (`data-tab-id`). */
  tabId: string;
  selected: boolean;
  icon: ReactNode;
  label: string;
  /** How a name too long for the tab is cut: at the end (a page title) or in the middle (a file name: its start and extension both show). */
  cut?: 'end' | 'middle';
  /** The width the row gives this tab (px); until measured, the tab takes its natural width within the token bounds. */
  width?: number | undefined;
  /** Kit tooltip on the tab's name (the full name or path when the label is cut). */
  tip?: string;
  onSelect(): void;
  closeLabel: string;
  closeKeys?: string;
  onClose(): void;
  /** Extra attributes on the tab button itself (`data-*`, a focus target). */
  tabAttrs?: Record<string, string | number | boolean | undefined>;
} & Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'>) {
  const name = cut === 'middle'
    ? <MiddleText text={label} />
    : <span className="block truncate">{label}</span>;
  const button = (
    <button type="button" role="tab" id={domId} data-tab-id={tabId} aria-selected={selected} tabIndex={selected ? 0 : -1} onClick={onSelect} {...tabAttrs}
      className="idx-tab min-w-0 flex-1 text-left">{name}</button>
  );
  return (
    <div {...wrapper} {...(selected ? {} : revealGroup())} data-pane-tab={tabId}
      style={width ? { ...style, width } : style}
      // ticket 1345: the floor and the cap never exceed the tab list's own width, so a lone tab in a narrow strip cuts its name instead of running
      // out of the list under the "All tabs" chip (the strip already moves the tabs that do not fit there).
      className={cn('relative flex h-7 min-w-[min(var(--spacing-browser-tab-min),100%)] max-w-[min(var(--spacing-browser-tab-max),100%)] shrink-0 items-center gap-1 rounded-md pl-2 text-sm', !selected && 'pr-2',
        selected ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:text-foreground', className)}>
      {icon}
      <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1">
        <span {...(selected ? {} : { 'data-reveal-narrow': '' })} className={cn('row-start-1 flex min-w-0', selected && 'col-start-1')}>
          {tip ? <Tooltip label={tip} side="bottom" className="min-w-0 flex-1">{button}</Tooltip> : button}
        </span>
        {/* Not in front: the × keeps its place (opacity only) and reaches over the tab's right padding, so it ends where the front tab's does. */}
        <Reveal shown={selected} className={cn('col-start-2 row-start-1 flex items-center', !selected && '-mr-2')}>
          <Tooltip label={closeLabel} {...(selected && closeKeys ? { keys: closeKeys } : {})}>
            <IconButton label={closeLabel} tabIndex={-1} size="xs" variant="quiet" data-tab-close={tabId} className="shrink-0" onClick={onClose}><X /></IconButton>
          </Tooltip>
        </Reveal>
      </span>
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
