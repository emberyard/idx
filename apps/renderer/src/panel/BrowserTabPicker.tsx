import { BROWSER_LOAD, keysFor } from '#config';
import { ChevronDown, FileText, X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BrowserTab } from '../host/preload';
import { cn } from '../lib/cn';
import { Button, IconButton, Kbd, Portal, useFloating, useOverlayRegistration } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { usePresence } from '../ui/presence';
import { isFileTab, matchesTab, tabDetail, tabLabel } from './browserTabs';

const T = BROWSER_LOAD.tabs;
const NEW_TAB = BROWSER_LOAD.bar.newTab;

/** ticket 657: a file (report) tab shows a page icon; a site its favicon, else a globe. */
export function TabIcon({ tab }: { tab: BrowserTab }) {
  if (isFileTab(tab)) return <FileText aria-hidden data-tab-kind="file" className="size-icon-sm shrink-0 text-muted-foreground" />;
  return tab.favicon
    ? <img src={tab.favicon} alt="" aria-hidden data-tab-kind="site" className="size-icon-sm shrink-0 rounded-sm" />
    : <BrandIcon id="browser" size="icon-sm" data-tab-kind="site" className="text-muted-foreground" />;
}

/**
 * ticket 657: every Browser tab of the project in one searchable list (the "All tabs N" button and ⌘⇧A). Files and sites
 * are listed apart; ↑↓ move, Enter goes to the tab, ⌘⌫ closes the highlighted one; the footer closes many (with Undo).
 */
export function BrowserTabPicker({ tabs, open, onOpenChange, onSelect, onClose, onCloseMany, projectPath, showButton }: {
  tabs: readonly BrowserTab[];
  open: boolean;
  onOpenChange(open: boolean): void;
  onSelect(id: string): void;
  onClose(id: string): void;
  onCloseMany(which: 'others' | 'all', pivot: string): void;
  projectPath: string | null;
  /** The strip shows the button only when some tabs do not fit; the key opens the list either way. */
  showButton: boolean;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const { mounted, closing } = usePresence(open);
  const pos = useFloating(trigger, box, mounted, { side: 'bottom', align: 'end' });
  useOverlayRegistration(open, box);
  const shown = useMemo(() => tabs.filter((t) => matchesTab(t, query, NEW_TAB, projectPath)), [tabs, query, projectPath]);
  // Reports (local files) first, then sites; each in strip order.
  const ordered = useMemo(() => [...shown.filter(isFileTab), ...shown.filter((t) => !isFileTab(t))], [shown]);
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => { if (open) { setQuery(''); setActive(tabs.find((t) => t.active)?.id ?? tabs[0]?.id ?? null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) requestAnimationFrame(() => input.current?.focus()); }, [open]);
  useEffect(() => { if (active !== null && !ordered.some((t) => t.id === active)) setActive(ordered[0]?.id ?? null); }, [ordered, active]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !trigger.current?.contains(t)) onOpenChange(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, onOpenChange]);
  useEffect(() => { if (active) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' }); }, [active, listId]);

  const go = (id: string) => { onSelect(id); onOpenChange(false); trigger.current?.focus(); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const i = ordered.findIndex((t) => t.id === active);
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(ordered[(i + 1) % Math.max(ordered.length, 1)]?.id ?? null); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(ordered[(i - 1 + ordered.length) % Math.max(ordered.length, 1)]?.id ?? null); }
    else if (e.key === 'Enter') { e.preventDefault(); if (active) go(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onOpenChange(false); trigger.current?.focus(); }
    else if (e.key === 'Backspace' && e.metaKey && active) { e.preventDefault(); onClose(active); }
  };
  const pivot = active ?? tabs.find((t) => t.active)?.id ?? '';
  const groups: Array<[string, BrowserTab[]]> = [[T.reports, ordered.filter(isFileTab)], [T.sites, ordered.filter((t) => !isFileTab(t))]];
  const keys = keysFor('browser.allTabs');
  return (
    <>
      {showButton ? (
        <span data-strip-tail className="flex shrink-0">
          <button ref={(el) => { trigger.current = el; }} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={T.allTabsLabel} data-all-tabs
            title={T.allTabsLabel} onClick={() => onOpenChange(!open)}
            className="flex h-control-xs shrink-0 items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground transition-quick hover:bg-hover hover:text-foreground">
            {T.allTabs(tabs.length)}<ChevronDown aria-hidden className="size-icon-sm" />
          </button>
        </span>
      ) : <span ref={(el) => { trigger.current = el; }} aria-hidden data-all-tabs-anchor className="ml-auto block size-px shrink-0" />}
      {mounted ? (
        <Portal>
          <div ref={box} role="dialog" aria-label={T.allTabsLabel} data-closing={closing || undefined} data-testid="browser-tab-picker"
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, maxWidth: pos?.maxWidth, visibility: pos ? 'visible' : 'hidden' }}
            className="app-no-drag fixed z-50 flex w-tab-picker animate-popup-in flex-col overflow-hidden rounded-lg border border-border bg-popover text-sm shadow-menu data-[closing]:pointer-events-none data-[closing]:animate-popup-out">
            <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
              <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} placeholder={T.search} aria-label={T.search}
                role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={active ? `${listId}-${active}` : undefined}
                className="min-w-0 flex-1 bg-transparent px-1 py-1 outline-none placeholder:text-muted-foreground" />
              {keys ? <Kbd keys={keys} /> : null}
            </div>
            <div id={listId} role="listbox" aria-label={T.allTabsLabel} className="min-h-0 flex-1 overflow-y-auto p-1">
              {ordered.length === 0 ? <p role="status" className="px-3 py-4 text-center text-muted-foreground">{T.noMatch}</p> : null}
              {groups.map(([name, list]) => (list.length === 0 ? null : (
                <div key={name} role="group" aria-label={name}>
                  <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{name}</div>
                  {list.map((t) => {
                    const label = tabLabel(t, NEW_TAB);
                    return (
                      <div key={t.id} id={`${listId}-${t.id}`} role="option" aria-selected={t.id === active} data-picker-tab={t.id} data-current={t.active || undefined}
                        onMouseMove={() => t.id !== active && setActive(t.id)} onMouseDown={(e) => e.preventDefault()} onClick={() => go(t.id)}
                        className="group flex min-h-menu-item cursor-default items-center gap-2 rounded-sm px-2 py-1 aria-selected:bg-tab-active">
                        <TabIcon tab={t} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className={cn('truncate', t.active && 'font-medium')}>{label}</span>
                          <span className="truncate text-xs text-muted-foreground">{tabDetail(t, projectPath)}</span>
                        </span>
                        <IconButton label={BROWSER_LOAD.bar.closeTab(label)} size="xs" variant="ghost-muted" data-picker-close={t.id}
                          className={cn('shrink-0', t.id !== active && 'invisible group-hover:visible')}
                          onClick={(e) => { e.stopPropagation(); onClose(t.id); }}><X /></IconButton>
                      </div>
                    );
                  })}
                </div>
              )))}
            </div>
            <div className="flex flex-wrap items-center gap-1 border-t border-border p-1.5">
              <Button size="xs" variant="ghost" disabled={tabs.length < 2} onClick={() => onCloseMany('others', pivot)}>{T.closeOthers}</Button>
              <Button size="xs" variant="ghost" disabled={tabs.length === 0} onClick={() => { onCloseMany('all', pivot); onOpenChange(false); }}>{T.closeAll}</Button>
            </div>
          </div>
        </Portal>
      ) : null}
    </>
  );
}
