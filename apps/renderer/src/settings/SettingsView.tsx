import { ChevronLeft, Search } from 'lucide-react';
import { LAYOUT, SETTINGS_NAV } from '#config';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import type { SettingsSection } from '../store/store';
import { Button, DropdownMenu, IconButton, Kbd, Tooltip, Truncate, useOverlayStore, Card as KitCard } from '../ui';
import { cn } from '../lib/cn';
import { useShell } from '../shell/AppShell';
import { defaultLook, lookById, lookFits, useSettingsLook, visibleLooks } from './look';
import type { LookId } from '@idx/protocol/config-settings-look';
import { PAGES } from './pages';
import { HostSettingsProvider, MoreRow, PageContext, PageTitleContext } from './row';
import { StackContext } from './row/context';
import { HeadSlotContext } from './pages/headSlot';
import { useRevealOnPage } from './reveal';
import { pageLabel } from './settingsIndex';
import { SettingsNav, useBackWords } from './SettingsNav';
import { SettingsSearch, SettingsSearchResults } from './SettingsSearch';
import { useSettingsSearch } from './searchStore';

/** Is the keyboard in a place that owns Esc itself (a text field, a menu, a dialog)? */
const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLElement && !t.closest('[data-settings-search]') && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));

function revealPages(section: SettingsSection, lens: LookId | null): readonly string[] {
  if (!lens || !lookFits(lens, section)) return [section];
  const spec = lookById(lens);
  return [spec.section, ...(spec.also ?? [])];
}

function lookTitle(section: SettingsSection, lens: LookId | null): string {
  if (lens && lookFits(lens, section)) return lookById(lens).label;
  return pageLabel(section);
}

/** The stored pages of the list row that is showing, one under the other, with the one "More settings" row after the last. */
function LookBodies({ section }: { section: SettingsSection }) {
  const active = useSettingsLook((s) => s.active);
  const lens = useSettingsLook((s) => (active ? s.lens : null));
  const sub = useIdx((s) => s.settingsSub);
  const spec = lens && lookFits(lens, section) ? lookById(lens) : null;
  // Third-party notices is a view of its own inside About.
  const pages: SettingsSection[] = sub === 'notices' && section === 'about' ? ['about'] : spec ? [spec.section, ...(spec.also ?? [])] : [PAGES[section] ? section : 'general'];
  return (
    <MoreRow key={lens ?? section} page={pages[0]!}>
      {pages.map((id) => {
        const Body = PAGES[id];
        return <PageContext.Provider key={id} value={id}><Body /></PageContext.Provider>;
      })}
    </MoreRow>
  );
}

/**
 * The 1024 fallback: under `LAYOUT.settingsTopNavBelow` there is no sidebar slot for the list, so it becomes a row at the top of the column: a Select with
 * the current page and every other page, and a search icon that opens the search field in place.
 */
function TopNav({ section }: { section: SettingsSection }) {
  const actions = useActions();
  const [searching, setSearching] = useState(false);
  const active = useSettingsLook((s) => s.active);
  const lens = useSettingsLook((s) => s.lens);
  const title = active && lookFits(lens, section) && lens ? lookById(lens).label : pageLabel(section);
  const current = active && lookFits(lens, section) && lens ? lens : defaultLook(section);
  const items = visibleLooks();
  return (
    <div data-testid="settings-top-nav" className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <DropdownMenu label={SETTINGS_NAV.copy.topNavLabel} align="start"
          entries={items.map((item) => ({ kind: 'item' as const, id: item.id, label: item.label, checked: item.id === current, onSelect: () => { useSettingsLook.getState().set(item.id); actions.openSettings(item.section); } }))}
          trigger={(p) => <Button {...p} variant="secondary" size="sm" aria-label={`${SETTINGS_NAV.copy.topNavLabel}: ${title}`} className="min-w-0 max-w-full shrink justify-between overflow-hidden"><Truncate text={title} /><span aria-hidden className="shrink-0">▾</span></Button>} />
        <IconButton label={SETTINGS_NAV.copy.searchOpen} size="sm" variant="quiet" aria-pressed={searching} onClick={() => { setSearching(!searching); useSettingsSearch.getState().clear(); }}><Search aria-hidden /></IconButton>
      </div>
      {searching ? <KitCard size="sm" className="p-2"><SettingsSearch /></KitCard> : null}
    </div>
  );
}

/**
 * ticket 1165: Settings is one column, centred, with the page's title and its buttons, then its sections. No group tabs, no wide mode. Esc, ⌘W and Back leave it for the
 * view it was opened from. A page the search opened scrolls to its row, ringed.
 */
/** The page area of Settings (the only place a page is shown). */
export function SettingsView() {
  const section = useIdx((s) => s.settingsSection);
  const actions = useActions();
  const sub = useIdx((s) => s.settingsSub);
  const active = useSettingsLook((s) => s.active);
  const lens = useSettingsLook((s) => (active ? s.lens : null));
  const title = sub === 'notices' && section === 'about' ? 'Third-party notices' : lookTitle(section, lens);
  const page = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  const fade = useEdgeFadeY(outer);
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);
  const stack = useNarrowerThan(page, LAYOUT.settingsSplitMinWidth);
  const listing = useSettingsSearch((s) => s.query.trim().length > 0 && !s.picked);
  const { width } = useWindowSize();
  const topNav = width < LAYOUT.settingsTopNavBelow;
  useRevealOnPage(page, outer, revealPages(section, lens));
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
    <div ref={outer} data-settings-scroller onScroll={fade.onScroll} data-fade={fade.fade === 'none' ? undefined : fade.fade} className="scrollbar-gutter-stable edge-fade-y @container h-full min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
      <div ref={page} data-page-column data-settings-layout={stack ? 'stack' : 'split'} data-testid="settings-column" style={{ maxWidth: width >= LAYOUT.settingsLargeFrom ? LAYOUT.settingsColumnWidthLarge : LAYOUT.settingsColumnWidth }}
        className="mx-auto box-content flex min-w-0 flex-col gap-6 px-8 pt-6 pb-12">
        {topNav ? <TopNav section={section} /> : null}
        {listing ? <SettingsSearchResults /> : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h1 data-settings-page-title className="min-w-0 break-words section-title">{title}</h1>
              <div ref={setHeadSlot} data-testid="settings-head-actions" className="flex items-center gap-2" />
            </div>
            <StackContext.Provider value={stack}>
              <HeadSlotContext.Provider value={headSlot}>
                <PageTitleContext.Provider value={title}>
                  <HostSettingsProvider><LookBodies section={section} /></HostSettingsProvider>
                </PageTitleContext.Provider>
              </HeadSlotContext.Provider>
            </StackContext.Provider>
          </>
        )}
      </div>
    </div>
  );
}

/** True while the list stands in the sidebar's place; until then the page draws it itself, so it is never nowhere. */
const useListHost = create<{ hosted: boolean }>(() => ({ hosted: false }));

/** Whether the sidebar has room for the list: a docked sidebar, on a window wide enough for a list at all. */
function useSidebarRoom(): boolean {
  const { wide } = useShell();
  const { width } = useWindowSize();
  return useIdx((s) => wide && s.sidebarOpen) && width >= LAYOUT.settingsTopNavBelow;
}

/** The way back: the words say where to ("Back to chat"); the hover names the chat. */
function WayBack() {
  const actions = useActions();
  const { label, full } = useBackWords();
  return (
    <Tooltip label={full} keys="esc" side="bottom" className="min-w-0 flex-1">
      <Button look="text" variant="ghost" size="sm" data-testid="settings-back" aria-label={label} className="app-no-drag w-full min-w-0 justify-start gap-2 [&_svg]:size-icon-status!" onClick={() => actions.closeSettings()}>
        <ChevronLeft aria-hidden /><Truncate text={label} /><Kbd keys="esc" className="ml-auto border-0 bg-transparent text-subtle-foreground" />
      </Button>
    </Tooltip>
  );
}

/**
 * ticket 2036: what the sidebar shows while Settings is open: the way back, search and the sections. The project sidebar stays mounted under it
 * (its scroll and folds keep). Nothing where the page draws the list itself.
 */
export function SettingsSidebar() {
  const room = useSidebarRoom();
  useLayoutEffect(() => {
    if (!room) return undefined;
    useListHost.setState({ hosted: true });
    return () => useListHost.setState({ hosted: false });
  }, [room]);
  if (!room) return null;
  return (
    <div data-settings-nav-slot className="absolute inset-0 layer-raised flex flex-col overflow-y-auto border-e border-sidebar-border bg-sidebar">
      <div className="flex shrink-0 items-center px-2"><WayBack /></div>
      <SettingsNav />
    </div>
  );
}

/**
 * ticket 1577: Settings is a page of the main window's content area, not a takeover. It draws over the work sheet (the shell passes it in as the
 * overlay of its content column). ticket 2036: the section list takes the docked sidebar's place (`SettingsSidebar`), else it is a column inside this
 * page; under `LAYOUT.settingsTopNavBelow` it is the Select at the top of the page. The way back heads the list; the page names itself once, below.
 * Nothing behind it takes focus (the shell makes the page and its header inert), and the chat stays mounted, so Back finds it as it was.
 */
export function SettingsShell() {
  const { width } = useWindowSize();
  const topNav = width < LAYOUT.settingsTopNavBelow;
  const body = useRef<HTMLDivElement>(null);
  const section = useIdx((s) => s.settingsSection);
  const { wide, rail } = useShell();
  const sidebarDocked = useIdx((s) => wide && s.sidebarOpen);
  // ticket 2036: with a docked sidebar the section list stands in its place (`SettingsSidebar`), so the page is the page alone.
  const inSidebar = useListHost((s) => s.hosted);
  // The header sits beside the window buttons only while no sidebar (or rail) holds them; then it keeps the toggle and the buttons' row height.
  const besideButtons = !sidebarDocked && !rail;
  useLayoutEffect(() => {
    const was = useSettingsLook.getState().active;
    useSettingsLook.getState().setActive(true);
    const lens = useSettingsLook.getState().lens;
    // A lens left by a closed Settings is dropped. A lens set while Settings is open is kept when it still matches.
    if (!was || !lookFits(lens, section)) useSettingsLook.getState().set(defaultLook(section));
  }, [section]);
  useEffect(() => () => useSettingsLook.getState().clear(), []);
  // Focus starts on the page body, so opening Settings shows no focus ring and no tooltip on the way back; Tab goes to search.
  useEffect(() => { body.current?.focus({ preventScroll: true }); }, []);
  const wayBack = <WayBack />;
  return (
    <div ref={body} tabIndex={-1} role="region" aria-label={SETTINGS_NAV.copy.title} data-settings-page data-settings-pane="content"
      className="absolute inset-0 layer-sticky flex min-h-0 min-w-0 flex-col bg-background text-foreground outline-none">
      {/* ticket 2036: the way back heads the section list. A header of its own is drawn only where the window buttons sit over the page, or there is no list column. */}
      {besideButtons || topNav ? (
        <div data-settings-header className={cn('app-drag flex h-chat-header shrink-0 items-center gap-1 border-b border-border pr-3', besideButtons ? 'traffic-row' : 'pl-3')} style={besideButtons ? { paddingLeft: 'var(--chrome-w)' } : undefined}>
          <div data-flip-deep="left" className="flex min-w-0 items-center gap-1">{wayBack}</div>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        {topNav || inSidebar ? null : (
          <div data-settings-nav-slot data-flip-deep="left" className="flex w-settings-nav shrink-0 flex-col overflow-y-auto border-e border-border bg-sidebar">
            {besideButtons ? null : <div data-settings-header className="app-drag flex shrink-0 items-center px-1 pt-2">{wayBack}</div>}
            <SettingsNav />
          </div>
        )}
        <SettingsView />
      </div>
    </div>
  );
}
