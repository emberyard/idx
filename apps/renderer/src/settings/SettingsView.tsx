import { ChevronDown, Ellipsis, Search, X } from 'lucide-react';
import { LAYOUT, SETTINGS_NAV } from '#config';
import { useEffect, useRef, useState } from 'react';
import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import { Button, Dialog, DropdownMenu, IconButton, Tooltip, useOverlayStore, Card as KitCard } from '../ui';
import { PAGES } from './pages';
import { HostSettingsProvider, PageContext } from './row';
import { StackContext } from './row/context';
import { HeadSlotContext } from './pages/headSlot';
import { useRevealOnPage } from './reveal';
import { pageLabel, PAGE_LIST } from './settingsIndex';
import { SettingsNav, useBackLabel } from './SettingsNav';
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
          trigger={(p) => <Button {...p} variant="secondary" size="sm" aria-label={`${SETTINGS_NAV.copy.topNavLabel}: ${pageLabel(section as never)}`} className="min-w-40 justify-between">{pageLabel(section as never)}<span aria-hidden>▾</span></Button>} />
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
/** The page area of the Settings dialog (ticket 1259: the only place a page is shown). */
export function SettingsView(_props: { inDialog?: boolean } = {}) {
  const section = useIdx((s) => s.settingsSection);
  const actions = useActions();
  const Body = PAGES[section] ?? PAGES.general;
  const sub = useIdx((s) => s.settingsSub);
  const title = sub === 'notices' && section === 'about' ? 'Third-party notices' : pageLabel(section);
  const page = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  const fade = useEdgeFadeY(outer);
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
    <div ref={outer} onScroll={fade.onScroll} data-fade={fade.fade === 'none' ? undefined : fade.fade} className="scrollbar-gutter-stable edge-fade-y @container h-full min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div ref={page} data-settings-layout={stack ? 'stack' : 'split'} data-testid="settings-column" style={{ maxWidth: width >= LAYOUT.settingsLargeFrom ? LAYOUT.settingsColumnWidthLarge : LAYOUT.settingsColumnWidth }}
        className="mx-auto flex w-full flex-col gap-6 px-8 pt-7 pb-12">
        {topNav ? <TopNav section={section} /> : null}
        {listing ? <SettingsSearchResults /> : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h1 data-settings-page-title className="section-title">{title}</h1>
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
 * ticket 1259 (DESIGN-V3 §2): Settings is the kit Dialog at its `settings` size, about 1030 × 805 and never larger than the window less a margin.
 * A header names it and holds the one way back (the close button; Esc and a click outside do the same). The page list sits in a 213 px panel on
 * the left with the search box at its top; the page is on the dialog's page surface, its groups on raised cards.
 */
export function SettingsShell() {
  const { width } = useWindowSize();
  const topNav = width < LAYOUT.settingsTopNavBelow;
  const actions = useActions();
  const back = useBackLabel();
  const body = useRef<HTMLDivElement>(null);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) actions.closeSettings(); }} title={SETTINGS_NAV.copy.title} hideTitle size="settings" className="bg-background" initialFocusRef={body}>
      {/* Focus starts on the dialog body, so opening Settings shows no focus ring and no tooltip on the close button; Tab goes to search. */}
      <div ref={body} tabIndex={-1} data-settings-dialog data-settings-pane="dialog" className="flex min-h-0 flex-1 flex-col outline-none">
        <div data-settings-header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar pr-2 pl-5">
          <span aria-hidden className="type-ui text-foreground-strong">{SETTINGS_NAV.copy.title}</span>
          <Tooltip label={back} keys="esc" side="bottom">
            <IconButton label={back} size="sm" variant="quiet" data-testid="settings-back" onClick={() => actions.closeSettings()}><X aria-hidden /></IconButton>
          </Tooltip>
        </div>
        <div className="flex min-h-0 flex-1">
          {topNav ? null : (
            <div data-settings-nav-slot className="w-settings-nav shrink-0 overflow-y-auto border-e border-border bg-sidebar">
              <SettingsNav />
            </div>
          )}
          <SettingsView inDialog />
        </div>
      </div>
    </Dialog>
  );
}
