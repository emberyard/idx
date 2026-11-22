import { X } from 'lucide-react';
import { type HTMLAttributes, type ReactNode, useState } from 'react';
import { cn } from '../lib/cn';
import { IconButton } from './Button';
import { MiddleText } from './MiddleText';
import { TAB } from './tabFit';
import { rovingTab } from './tablist';
import { Tooltip } from './Tooltip';

/**
 * ticket 1338: ONE tab of a pane's tab row (Browser and Opened draw the same one): icon, name, close. The row gives each tab its `width`
 * (`tabFit.ts`: natural width within 96-220 px; the front tab keeps its width longest). The × sits in the tab in front; on the other tabs it
 * appears only on hover or keyboard focus, laid over the tab's right end on a solid fill, and the name is cut again to end before it, so no
 * letter is ever half covered. A name too long is cut at the end (a page title) or in the middle (a file name). The row around it is the
 * caller's; everything else on the wrapper (drag, middle click, context menu, data attributes) passes through.
 */
export function PaneTab({ domId, tabId, selected, icon, label, cut = 'end', width, tip, onSelect, closeLabel, closeKeys, onClose, tabAttrs, className, style, onPointerEnter, onPointerLeave, onFocus, onBlur, ...wrapper }: {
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
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const overlay = !selected && (hover || focused);
  const reserve = overlay ? TAB.close : 0;
  const name = cut === 'middle'
    ? <MiddleText text={label} reserve={reserve} />
    : <span className="block truncate" style={reserve ? { paddingRight: reserve } : undefined}>{label}</span>;
  const button = (
    <button type="button" role="tab" id={domId} data-tab-id={tabId} aria-selected={selected} tabIndex={selected ? 0 : -1} onClick={onSelect} {...tabAttrs}
      className="idx-tab min-w-0 flex-1 text-left">{name}</button>
  );
  const close = (
    <Tooltip label={closeLabel} {...(selected && closeKeys ? { keys: closeKeys } : {})} className={cn(!selected && 'absolute inset-y-0 right-0 items-center rounded-md bg-sidebar')}>
      <IconButton label={closeLabel} tabIndex={-1} size="xs" variant="quiet" data-tab-close={tabId} className="shrink-0" onClick={onClose}><X /></IconButton>
    </Tooltip>
  );
  return (
    <div {...wrapper}
      style={width ? { ...style, width } : style}
      onPointerEnter={(e) => { setHover(true); onPointerEnter?.(e); }} onPointerLeave={(e) => { setHover(false); onPointerLeave?.(e); }}
      onFocus={(e) => { setFocused(true); onFocus?.(e); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false); onBlur?.(e); }}
      className={cn('group relative flex h-7 min-w-browser-tab-min max-w-browser-tab-max shrink-0 items-center gap-1 rounded-md pl-2 text-sm', !selected && 'pr-2',
        selected ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:text-foreground', className)}>
      {icon}
      {tip ? <Tooltip label={tip} side="bottom" className="min-w-0 flex-1">{button}</Tooltip> : button}
      {selected || overlay ? close : null}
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
