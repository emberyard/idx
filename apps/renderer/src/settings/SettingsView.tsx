import { ChevronDown, Ellipsis, Search } from 'lucide-react';
import { LAYOUT, SETTINGS_NAV } from '#config';
import { useEffect, useRef, useState } from 'react';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { SETTINGS_ANCHOR_CLASS } from '../lib/windowFit';
import { Button, DropdownMenu, IconButton, Truncate, useOverlayStore, Card as KitCard } from '../ui';
import { cn } from '../lib/cn';
import { PAGES } from './pages';
import { HostSettingsProvider, PageContext } from './row';
import { StackContext } from './row/context';
import { HeadSlotContext } from './pages/headSlot';
import { useRevealOnPage } from './reveal';
import { pageLabel, PAGE_LIST } from './settingsIndex';
import { SettingsNav } from './SettingsNav';
import { SettingsSearch, SettingsSearchResults } from './SettingsSearch';
import { useSettingsSearch } from './searchStore';
import { useSettingsReset } from './SettingsReset';

/** Is the keyboard in a place that owns Esc itself (a text field, a menu, a dialog)? */
const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));

/**
 * The 1024 fallback: under `LAYOUT.settingsTopNavBelow` there is no sidebar slot for the list, so it becomes a row at the top of the column: a Select with
 * the current page and every other page, and a search icon that opens the search field in place.
 */
function TopNav({ section }: { section: string }) {
  const actions = useActions();
  const [searching, setSearching] = useState(false);
  return (
    <div data-testid="settings-top-nav" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <DropdownMenu label={SETTINGS_NAV.copy.topNavLabel} align="start"
          entries={PAGE_LIST.map((p) => ({ kind: 'item' as const, id: p.id, label: p.label, checked: p.id === section, onSelect: () => actions.openSettings(p.id) }))}
          trigger={(p) => (
            <Button {...p} variant="secondary" size="sm" aria-label={`${SETTINGS_NAV.copy.topNavLabel}: ${pageLabel(section as never)}`} className="min-w-0 max-w-full flex-1 shrink justify-between overflow-hidden">
              <Truncate text={pageLabel(section as never)} />
              <span aria-hidden className="shrink-0">▾</span>
            </Button>
          )} />
        <IconButton label={SETTINGS_NAV.copy.searchOpen} size="sm" variant="quiet" aria-pressed={searching} onClick={() => { setSearching(!searching); useSettingsSearch.getState().clear(); }}><Search aria-hidden /></IconButton>
      </div>
      {searching ? <KitCard size="sm" className="p-2"><SettingsSearch /></KitCard> : null}
    </div>
  );
}

/** The page's ⋯ menu: Reset this page…, only while something in it differs from its default. */
function PageMenu({ section, title }: { section: string; title: string }) {
  const reset = useSettingsReset(section, title);
  if (reset.count === 0) return null;
  return (
    <>
      <DropdownMenu label={SETTINGS_NAV.copy.pageMenu} align="end"
        entries={[{ kind: 'item', id: 'reset-page', label: SETTINGS_NAV.copy.resetPage, onSelect: reset.open }]}
        trigger={(p) => <IconButton {...p} label={SETTINGS_NAV.copy.pageMenu} size="sm" variant="quiet" data-testid="settings-reset"><Ellipsis aria-hidden /></IconButton>} />
      {reset.dialog}
    </>
  );
}

/**
 * ticket 1165: Settings is one 760 column, centred, with the page's title and ⋯ menu, then its sections. No group tabs, no wide mode. Esc, ⌘W and Back leave it for the
 * view it was opened from. A page the search opened scrolls to its row, ringed.
 */
export function SettingsView({ inDialog = false }: { inDialog?: boolean } = {}) {
  const section = useIdx((s) => s.settingsSection);
  const actions = useActions();
  const Body = PAGES[section] ?? PAGES.general;
  const sub = useIdx((s) => s.settingsSub);
  const title = sub === 'notices' && section === 'about' ? 'Third-party notices' : pageLabel(section);
  const page = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);
  const stack = useNarrowerThan(page, LAYOUT.settingsSplitMinWidth);
  const listing = useSettingsSearch((s) => s.query.trim().length > 0 && !s.picked);
  const { width } = useWindowSize();
  const topNav = width < LAYOUT.settingsTopNavBelow;
  useRevealOnPage(page, outer, section);
  // Esc goes back, unless something in front owns it: a text field, a menu or a dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return;
      if (isTyping(e.target) || useOverlayStore.getState().count > 0) return;
      e.preventDefault();
      actions.closeSettings();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions]);
  return (
    <div ref={outer} className={cn('@container min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain', inDialog ? 'h-full px-0' : 'h-0 px-gutter')}>
      <div ref={page} data-settings-layout={stack ? 'stack' : 'split'} data-testid="settings-column" style={inDialog ? undefined : { maxWidth: LAYOUT.settingsColumnWidth }}
        className={cn('flex min-w-0 flex-col gap-8 pb-12', inDialog ? 'w-full px-6 pt-6' : cn(SETTINGS_ANCHOR_CLASS, 'pt-8'))}>
        {topNav ? <TopNav section={section} /> : null}
        {listing ? <SettingsSearchResults /> : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h1 className="min-w-0 break-words page-title">{title}</h1>
              <div className="flex items-center gap-2">
                <div ref={setHeadSlot} data-testid="settings-head-actions" className="flex items-center gap-2" />
                <PageMenu section={section} title={title} />
              </div>
            </div>
            <PageContext.Provider value={section}>
              <StackContext.Provider value={stack}>
                <HeadSlotContext.Provider value={headSlot}>
                  <HostSettingsProvider><Body /></HostSettingsProvider>
                </HeadSlotContext.Provider>
              </StackContext.Provider>
            </PageContext.Provider>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Change 24: Settings is a centred dialog (settings-dialog wide, settings-dialog-h tall, settings-nav wide, radius xl, scrim).
 * The page, its search and its ten entries are unchanged. Esc and Back still leave it.
 */
export function SettingsShell() {
  const { width } = useWindowSize();
  const topNav = width < LAYOUT.settingsTopNavBelow;
  return (
    <div data-settings-scrim className="dialog-backdrop app-no-drag fixed inset-0 z-40 flex items-center justify-center px-6 py-8">
      <div data-settings-dialog className="flex h-settings-dialog-h max-h-[calc(100dvh-4rem)] min-h-0 w-settings-dialog max-w-full overflow-hidden border border-border text-foreground shadow-dialog">
        {topNav ? null : (
          <div className="w-settings-nav shrink-0 overflow-y-auto border-e border-border">
            <SettingsNav plain />
          </div>
        )}
        <SettingsView inDialog />
      </div>
    </div>
  );
}
