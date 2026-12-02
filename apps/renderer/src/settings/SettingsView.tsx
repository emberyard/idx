import { ChevronLeft, Ellipsis, Search } from 'lucide-react';
import { LAYOUT, SETTINGS_NAV } from '#config';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { devFlavor } from '../lib/devMarker';
import { useEdgeFadeY } from '../lib/useEdgeFade';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useWindowSize } from '../lib/useWindowSize';
import { useActions, useIdx } from '../store/context';
import type { SettingsSection } from '../store/store';
import { Button, DropdownMenu, FoldToggle, IconButton, Kbd, Tooltip, Truncate, useOverlayStore, Card as KitCard } from '../ui';
import { cn } from '../lib/cn';
import { SidebarToggle } from '../shell/TopBar';
import { useShell } from '../shell/AppShell';
import { TrafficInset } from '../lib/useTrafficInset';
import { defaultLook, lookById, lookFits, useSettingsLook, visibleLooks } from './look';
import type { LookId, SettingsLookItem } from '@idx/protocol/config-settings-look';
import { PAGES } from './pages';
import { LimitsPage } from './pages/limits';
import { HostSettingsProvider, PageContext, PageTitleContext, SettingsFilterContext, type SettingsFilter } from './row';
import { StackContext } from './row/context';
import { HeadSlotContext } from './pages/headSlot';
import { useRevealOnPage, useSettingReveal } from './reveal';
import { pageLabel } from './settingsIndex';
import { SettingsNav, useBackLabel } from './SettingsNav';
import { SettingsSearch, SettingsSearchResults } from './SettingsSearch';
import { useSettingsSearch } from './searchStore';
import { useSettingsReset } from './SettingsReset';

/** Is the keyboard in a place that owns Esc itself (a text field, a menu, a dialog)? */
const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLElement && !t.closest('[data-settings-search]') && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));

function filterFor(spec: SettingsLookItem, page: SettingsSection): SettingsFilter | null {
  if (page === spec.section) {
    if (spec.only) return { only: spec.only };
    if (spec.except) return { except: spec.except };
  }
  return null;
}

function revealPages(section: SettingsSection, lens: LookId | null): readonly string[] {
  if (!lens || !lookFits(lens, section)) return [section];
  if (lens === 'limits') return ['notifications', 'general'];
  const spec = lookById(lens);
  return [spec.section, ...(spec.also ?? [])];
}

function lookTitle(section: SettingsSection, lens: LookId | null): string {
  if (lens && lookFits(lens, section)) return lookById(lens).label;
  return pageLabel(section);
}

function Filtered({ page, filter, children }: { page: SettingsSection; filter: SettingsFilter | null; children: ReactNode }) {
  return (
    <SettingsFilterContext.Provider value={filter}>
      <PageContext.Provider value={page}>{children}</PageContext.Provider>
    </SettingsFilterContext.Provider>
  );
}

/**
 * ticket 1327: a page drawn under another page's title that stays behind one row, named after it, until asked for: a click, a search result that
 * lands on it, or a link that opens that page by name. Closed, the page is not mounted, so it reads nothing.
 */
function AlsoFold({ page, asked, children }: { page: SettingsSection; asked: boolean; children: ReactNode }) {
  const wanted = useSettingReveal((s) => s.target?.page === page);
  const [open, setOpen] = useState(asked);
  useEffect(() => { if (asked || wanted) setOpen(true); }, [asked, wanted]);
  const id = useId();
  return (
    <div data-also-fold={page} className="flex flex-col gap-7">
      <FoldToggle open={open} controls={id} data-also-toggle={page} onToggle={() => setOpen(!open)} className="w-full text-left"><span>{pageLabel(page)}</span></FoldToggle>
      {open ? <div id={id} className="flex flex-col gap-7">{children}</div> : null}
    </div>
  );
}

function LookBodies({ section }: { section: SettingsSection }) {
  const active = useSettingsLook((s) => s.active);
  const lens = useSettingsLook((s) => (active ? s.lens : null));
  if (lens === 'limits' && lookFits(lens, section)) return <Filtered page="notifications" filter={null}><LimitsPage /></Filtered>;
  const spec = lens && lookFits(lens, section) ? lookById(lens) : null;
  if (!spec) {
    const Body = PAGES[section] ?? PAGES.general;
    return <Filtered page={section} filter={null}><Body /></Filtered>;
  }
  const pages: SettingsSection[] = [spec.section, ...(spec.also ?? [])];
  return (
    <>
      {pages.map((id, i) => {
        const Body = PAGES[id];
        const body = <Filtered key={id} page={id} filter={filterFor(spec, id)}><Body /></Filtered>;
        return i > 0 && spec.alsoClosed ? <AlsoFold key={id} page={id} asked={section === id}>{body}</AlsoFold> : body;
      })}
    </>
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
  const items = visibleLooks(devFlavor());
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
    <div ref={outer} onScroll={fade.onScroll} data-fade={fade.fade === 'none' ? undefined : fade.fade} className="scrollbar-gutter-stable edge-fade-y @container h-full min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
      <div ref={page} data-settings-layout={stack ? 'stack' : 'split'} data-testid="settings-column" style={{ maxWidth: width >= LAYOUT.settingsLargeFrom ? LAYOUT.settingsColumnWidthLarge : LAYOUT.settingsColumnWidth }}
        className="mx-auto flex w-full min-w-0 flex-col gap-6 px-8 pt-7 pb-12">
        {topNav ? <TopNav section={section} /> : null}
        {listing ? <SettingsSearchResults /> : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h1 data-settings-page-title className="min-w-0 break-words section-title">{title}</h1>
              <div className="flex items-center gap-2">
                <div ref={setHeadSlot} data-testid="settings-head-actions" className="flex items-center gap-2" />
                <PageMenu section={section} title={title} />
              </div>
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

/**
 * ticket 1577: Settings is a page of the main window's content area, not a takeover. It draws over the work sheet (the shell passes it in as the
 * overlay of its content column), so the main sidebar stays as it was: same width, scroll and folds, and a click on a chat or project in it leaves
 * Settings for that chat. The section list is a column inside this page, with the search box on top; under `LAYOUT.settingsTopNavBelow` it is the
 * Select at the top of the page. The header is a normal content header: the way back ("Back to <where you were>", Esc), the title and the section.
 * Nothing behind it takes focus (the shell makes the page and its header inert), and the chat stays mounted, so Back finds it as it was.
 */
export function SettingsShell() {
  const { width } = useWindowSize();
  const topNav = width < LAYOUT.settingsTopNavBelow;
  const actions = useActions();
  const back = useBackLabel();
  const body = useRef<HTMLDivElement>(null);
  const section = useIdx((s) => s.settingsSection);
  const lens = useSettingsLook((s) => (s.active ? s.lens : null));
  const { wide, rail } = useShell();
  const sidebarDocked = useIdx((s) => wide && s.sidebarOpen);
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
  return (
    <div ref={body} tabIndex={-1} role="region" aria-label={SETTINGS_NAV.copy.title} data-settings-page data-settings-pane="content"
      className="absolute inset-0 layer-sticky flex min-h-0 min-w-0 flex-col bg-background text-foreground outline-none">
      <div data-settings-header className={cn('app-drag flex h-chat-header shrink-0 items-center gap-1 border-b border-border pr-3', besideButtons ? 'traffic-row pl-0' : 'pl-3')}>
        {besideButtons ? <TrafficInset /> : null}
        {besideButtons ? <SidebarToggle /> : null}
        <Tooltip label={back} keys="esc" side="bottom">
          <Button look="text" variant="quiet" size="sm" data-testid="settings-back" aria-label={back} className="app-no-drag min-w-0 shrink" onClick={() => actions.closeSettings()}>
            <ChevronLeft aria-hidden /><Truncate text={back} />
          </Button>
        </Tooltip>
        <span aria-hidden className="shrink-0 type-ui text-foreground-strong">{SETTINGS_NAV.copy.title}</span>
        <span aria-hidden className="shrink-0 type-ui text-subtle-foreground">/</span>
        <span data-testid="settings-header-section" aria-hidden className="min-w-0 truncate type-ui text-subtle-foreground">{lookTitle(section, lens)}</span>
        <span className="app-no-drag ml-auto flex shrink-0 items-center gap-2">
          <Kbd keys="esc" className="hidden md:inline-flex" />
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        {topNav ? null : (
          <div data-settings-nav-slot className="w-settings-nav shrink-0 overflow-y-auto border-e border-border bg-sidebar">
            <SettingsNav />
          </div>
        )}
        <SettingsView />
      </div>
    </div>
  );
}
