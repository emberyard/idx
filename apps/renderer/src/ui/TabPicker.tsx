import { X } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Button, IconButton } from './Button';
import { Chip } from './Chip';
import { Tooltip } from './Tooltip';
import { Input } from './Input';
import { Kbd } from './Kbd';
import { MiddleText } from './MiddleText';
import { Popover } from './Popover';
import { Reveal, revealGroup } from './Reveal';

/** One row of the list: a tab's name, a second line (its path or address), its icon and the group it is listed under. */
export interface PickerTab { id: string; label: string; detail: string; icon: ReactNode; group: string; current: boolean }

/** The words the list uses (each pane passes its own). */
export interface PickerCopy {
  allTabs(n: number): string; allTabsLabel: string; search: string; noMatch: string; closeOthers: string; closeAll: string; closeTab(label: string): string;
}

/**
 * ticket 657, shared by ticket 1338: every tab of a pane in one searchable list (the "All tabs N" chip, shown when some tabs do not fit). Groups
 * are listed in `groups` order (a group with no rows is left out; a lone group has no heading). ↑↓ move, Enter goes to the tab, ⌘⌫ closes the
 * highlighted one; the footer closes many. The Browser pane and the Opened pane both use it.
 */
export function TabPicker({ tabs, groups, copy, keys, open, onOpenChange, onSelect, onClose, onCloseMany, showButton, compact = false, testId = 'all-tabs', listTestId = 'tab-picker' }: {
  tabs: readonly PickerTab[];
  groups: readonly string[];
  copy: PickerCopy;
  /** The key that opens the list, shown beside the search field. */
  keys?: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSelect(id: string): void;
  onClose(id: string): void;
  onCloseMany(which: 'others' | 'all', pivot: string): void;
  /** The strip shows the chip only when some tabs do not fit; a key can open the list either way. */
  showButton: boolean;
  /** ticket 1352: the chip shows only its count (its words in the tooltip), to give its room to a lone tab in front. */
  compact?: boolean;
  testId?: string;
  listTestId?: string;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return tabs.filter((t) => { const hay = `${t.label} ${t.detail}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
  }, [tabs, query]);
  const ordered = useMemo(() => groups.flatMap((g) => shown.filter((t) => t.group === g)), [shown, groups]);
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => { if (open) { setQuery(''); setActive(tabs.find((t) => t.current)?.id ?? tabs[0]?.id ?? null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) requestAnimationFrame(() => input.current?.focus()); }, [open]);
  useEffect(() => { if (active !== null && !ordered.some((t) => t.id === active)) setActive(ordered[0]?.id ?? null); }, [ordered, active]);
  useEffect(() => { if (active) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' }); }, [active, listId]);

  const focusTrigger = () => (trigger.current?.querySelector<HTMLElement>('button') ?? trigger.current)?.focus();
  const go = (id: string) => { onSelect(id); onOpenChange(false); focusTrigger(); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const i = ordered.findIndex((t) => t.id === active);
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(ordered[(i + 1) % Math.max(ordered.length, 1)]?.id ?? null); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(ordered[(i - 1 + ordered.length) % Math.max(ordered.length, 1)]?.id ?? null); }
    else if (e.key === 'Enter') { e.preventDefault(); if (active) go(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onOpenChange(false); focusTrigger(); }
    else if (e.key === 'Backspace' && e.metaKey && active) { e.preventDefault(); onClose(active); }
  };
  const pivot = active ?? tabs.find((t) => t.current)?.id ?? '';
  const listed = groups.map((g) => [g, ordered.filter((t) => t.group === g)] as const).filter(([, l]) => l.length > 0);
  return (
    <>
      {showButton ? (
        <span ref={(el) => { trigger.current = el; }} data-strip-tail className="flex shrink-0">
          {compact ? (
            <Tooltip label={copy.allTabs(tabs.length)} side="bottom">
              <Chip variant="value" size="sm" label={String(tabs.length)} haspopup="dialog" expanded={open} ariaLabel={copy.allTabsLabel} onClick={() => onOpenChange(!open)} testId={testId} />
            </Tooltip>
          ) : <Chip variant="value" size="sm" label={copy.allTabs(tabs.length)} haspopup="dialog" expanded={open} ariaLabel={copy.allTabsLabel} onClick={() => onOpenChange(!open)} testId={testId} />}
        </span>
      ) : <span ref={(el) => { trigger.current = el; }} aria-hidden data-all-tabs-anchor className="ml-auto block size-px shrink-0" />}
      <Popover open={open} onOpenChange={onOpenChange} anchorRef={trigger} label={copy.allTabsLabel} side="bottom" align="end" initialFocusRef={input} className="flex w-tab-picker flex-col overflow-hidden text-sm">
          <div data-testid={listTestId} className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-border p-1.5">
              <Input size="sm" ref={input} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} placeholder={copy.search} aria-label={copy.search}
                role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={active ? `${listId}-${active}` : undefined} className="min-w-0 flex-1" />
              {keys ? <Kbd keys={keys} /> : null}
            </div>
            <div id={listId} role="listbox" aria-label={copy.allTabsLabel} className="min-h-0 flex-1 overflow-y-auto p-1">
              {ordered.length === 0 ? <p role="status" className="px-3 py-4 text-center text-muted-foreground">{copy.noMatch}</p> : null}
              {listed.map(([name, list]) => (
                <div key={name} role="group" aria-label={name}>
                  {listed.length > 1 ? <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{name}</div> : null}
                  {list.map((t) => (
                    <div key={t.id} id={`${listId}-${t.id}`} role="option" aria-selected={t.id === active} data-picker-tab={t.id} data-current={t.current || undefined}
                      {...revealGroup(t.id === active)}
                      onMouseMove={() => t.id !== active && setActive(t.id)} onMouseDown={(e) => e.preventDefault()} onClick={() => go(t.id)}
                      className="flex min-h-menu-item cursor-default items-center gap-2 rounded-sm px-2 py-1 aria-selected:bg-overlay-selected">
                      {t.icon}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className={cn('truncate', t.current && 'font-medium')}>{t.label}</span>
                        <MiddleText text={t.detail} className="text-xs text-muted-foreground" />
                      </span>
                      {/* ticket 1345: the kit reveal (shown on the highlighted row, on hover or focus, opacity only, with the leave delay). */}
                      <Reveal className="flex shrink-0 items-center">
                        <IconButton label={copy.closeTab(t.label)} size="xs" variant="quiet" data-picker-close={t.id} className="shrink-0"
                          onClick={(e) => { e.stopPropagation(); onClose(t.id); }}><X /></IconButton>
                      </Reveal>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1 border-t border-border p-1.5">
              <Button size="xs" variant="ghost" disabled={tabs.length < 2} onClick={() => onCloseMany('others', pivot)}>{copy.closeOthers}</Button>
              <Button size="xs" variant="ghost" disabled={tabs.length === 0} onClick={() => { onCloseMany('all', pivot); onOpenChange(false); }}>{copy.closeAll}</Button>
            </div>
          </div>
      </Popover>
    </>
  );
}
