import { dragEndAsClick, dragSlop } from '../lib/clickSlop';
import { liveReorder } from '../lib/liveReorder';
import { usePrefs } from '../theme/prefs';
import { ANNOTATE, BROWSER_ATTACH, BROWSER_LOAD, formatPageContext, BROWSER_THROTTLE, keysFor, LIST_CAPS, OPEN_LINKS } from '#config';
import { looksLikeSignIn, siteOf } from '../links/classify';
import { useLinkMenuEntries } from '../links/LinkParts';
import { markLoginWarned, shouldWarnLogin } from '../links/loginWarning';
import {
  ArrowLeft, ArrowRight, Bug, Crosshair, Ellipsis, FileText, PictureInPicture2, Plus, RotateCw, Square, TriangleAlert, X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Bounds, type BrowserState, type BrowserTab, preload } from '../host/preload';
import { cn } from '../lib/cn';
import { noteOpen } from '../store/frecency';
import { poppedElsewhere } from '../store/selectors';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { type PanelCloseResult, registerPanelCloser } from '../store/closeFocused';
import { Button, DropdownMenu, EmptyState, IconButton, Input, type MenuEntry, menuModel, Tooltip, toast } from '../ui';
import { rovingTab } from '../ui/tablist';
import { useTabClose } from '../ui/TabCloseMenu';
import { useRegisterPopOut } from './panelPopOut';
import { BrowserConsoleDrawer } from './BrowserViewConsole';
import { BrowserAnnotateBar, BrowserAnnotateList } from './BrowserAnnotate';
import { useAnnotate } from './useAnnotate';
import { useLab } from '../store/labs';
import { BrowserDeviceBar, presetMode } from './BrowserViewDevice';
import { BrowserFindBar } from './BrowserViewFind';
import { BrowserStartPage } from './BrowserViewStart';
import { BrowserViewError } from './BrowserViewError';
import { addressTag, pathOfFileUrl } from './addressInfo';
import { useDevServers } from './devServer';
import { NativeViewHost } from './NativeViewHost';
import { useBrowserReports } from './BrowserReports';
import { type BrowserMode, keepSeenFront, pageJustAsked, type SeenFront, takeSeenFront } from './reportsModel';
import { splitTabs, tabsToShow, useStripRoom } from '../ui/TabOverflow';
import { matchShortcut, SHORTCUTS } from '../keys/shortcuts';
import { BrowserTabPicker, TabIcon } from './BrowserTabPicker';
import { BrowserSideTabs } from './BrowserSideTabs';
import { PaneTab, PaneTabList } from '../ui/PaneTab';
import { measureText, TAB, tabTextWidth, useTabFont, useTabWidths } from '../ui/tabFit';
import { GroupTabs, useCloseGroupWhenEmpty, useGroup } from './GroupSlot';
import { useBrowserLayout } from './browserLayout';
import { type CloseMany, fileNameOf, folderOf, tabLabel, tabsToClose } from './browserTabs';

/** ticket 341: the drag payload of a browser tab (its project and id: a drop from another project's strip does nothing). */
const TAB_MIME = 'application/x-idx-browser-tab';
/** The insertion line while a tab is dragged over another: a thin bar at its left or right edge (tokens only). */
const TAB_DROP = 'relative data-[drop=before]:before:absolute data-[drop=before]:before:-left-1 data-[drop=before]:before:inset-y-0.5 data-[drop=before]:before:w-0.5 data-[drop=before]:before:rounded-full data-[drop=before]:before:bg-ring '
  + 'data-[drop=after]:after:absolute data-[drop=after]:after:-right-1 data-[drop=after]:after:inset-y-0.5 data-[drop=after]:after:w-0.5 data-[drop=after]:after:rounded-full data-[drop=after]:after:bg-ring';

/** Address field input → what main navigates to. Main decides (Chrome's omnibox): URLs, hosts, localhost and paths navigate, anything else is searched; blocked schemes are refused. */
const toAddress = (v: string): string => v.trim();
const EMPTY: BrowserState = { tabs: [], canGoBack: false, canGoForward: false, loading: false, recent: [] };

/** ticket 631: a browser tab's least width in CSS px (the `browser-tab-min` token), for the measured fit. */

/** ticket 657: a tab's name in the strip and the All tabs list: title, else the file's name, else the site. */
const browserTabLabel = (t: BrowserTab): string => tabLabel(t, BROWSER_LOAD.bar.newTab);
const TABS = BROWSER_LOAD.tabs;
/** ticket 659: the project whose Browser this window showed last (its width memory is applied when that changes). */
const lastShownProject = new WeakMap<object, string>();

/**
 * ticket 65 Browser panel: a testing browser per project. Tabs with favicons and titles, a start page (dev servers, recent
 * URLs, address/search), history, hard reload, device toolbar (presets, W×H, rotate, DPR, touch), DevTools docked or
 * in a window, zoom, find in page, console badge and drawer, network throttling, screenshots (visible / full page) to
 * the chat, copy URL, open in the default browser or Chrome, and pop-out into its own window (ticket 7 view model).
 * `tabId` set = a popped-out view window showing just that tab.
 */
export function BrowserView({ projectId, tabId: onlyTab, kind = 'sites' }: { projectId: string; tabId?: string; /** ticket 1247: the Browser tab shows sites, the Reports tab shows reports. */ kind?: BrowserMode }) {
  const api = preload().browser;
  const [state, setState] = useState<BrowserState>(EMPTY);
  /** ticket 87: main has told us this project's tabs (until then the start page is a placeholder, not a new tab). */
  const [known, setKnown] = useState(false);
  // A different project: its own tabs only (never a frame of the previous project's page).
  useEffect(() => {
    setState(EMPTY);
    setKnown(false);
    return api.onState(projectId, (next) => { setState(next); setKnown(true); });
  }, [api, projectId]);
  const active = (onlyTab ? state.tabs.find((t) => t.id === onlyTab) : state.tabs.find((t) => t.active)) ?? null;
  const [address, setAddress] = useState('');
  // ticket 527: a file:// address reads as its decoded path until the field is focused (then the full URL is there to edit or copy).
  const [addressFocused, setAddressFocused] = useState(false);
  // Select the whole address once the full URL is in the field (before any typing lands).
  useLayoutEffect(() => { if (addressFocused) addressRef.current?.select(); }, [addressFocused]);
  // Ticket 524: the bar always shows the real address, also while the panel explains why the page did not load.
  const shownUrl = active?.error?.url ?? active?.url ?? '';
  // ticket 539: a page that loaded (not a failed one) counts as an open of its address (a no-op unless Labs ▸ Frecency is on).
  const loadedUrl = active && !active.error ? active.url : '';
  useEffect(() => { if (loadedUrl) noteOpen('url', loadedUrl, projectId); }, [loadedUrl, projectId]);
  useEffect(() => setAddress(shownUrl), [shownUrl, active?.id]);
  const actions = useActions();
  const servers = useDevServers(projectId);
  const [findOpen, setFindOpen] = useState(false);
  const [findNonce, setFindNonce] = useState(0);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const addressRef = useRef<HTMLInputElement>(null);
  // ticket 294: right-click on the address: open it in my browser, copy, "always open this site…".
  const [addressMenu, setAddressMenu] = useState(false);
  const addressEntries = useLinkMenuEntries(active?.url ?? '', undefined).filter((e) => e.id !== 'panel');
  // ticket 294: a page that looks like a sign-in is warned about once per site (embedded browsers are a poor place to sign in).
  const pageUrl = active?.url ?? '';
  useEffect(() => {
    if (!pageUrl || !looksLikeSignIn(pageUrl)) return;
    const site = siteOf(pageUrl);
    if (!site || !shouldWarnLogin(site)) return;
    markLoginWarned(site);
    toast({ title: OPEN_LINKS.copy.loginWarning, tone: 'attn', action: { label: OPEN_LINKS.copy.loginWarningAction, onClick: () => { if (active) void api.command(active.id, { type: 'openIn', app: 'default' }); } } });
  }, [pageUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  const popped = useIdx((s) => (active && !onlyTab ? poppedElsewhere(s, { kind: 'browser', projectId, ref: { tabId: active.id } }) : null));
  // ticket 516: Annotate (Labs). Off for a page that did not load, a popped-out tab and a page that is not web or a local file.
  const annotateLab = useLab(ANNOTATE.labId).allows({ projectId });
  const annotate = useAnnotate(projectId, active, annotateLab && !!active && !active.error && !popped);
  const annotateOpen = annotate.comments.filter((c) => c.status === 'open').length;
  // ticket 658: Reports (local HTML files, a list beside the page) and Sites (the short tab row). Lives in BrowserReports.tsx.
  const rep = useBrowserReports(projectId, state.tabs, active, api);
  // ticket 1247: a browser is a browser. Opening the Browser or Reports tab brings a page of its kind to the front; a page of the other kind
  // coming to the front while the tab is open (a report opened from the chat, a link in a report to a website) moves to the other tab.
  // A tab that merely came to the front because the one before it closed does not move the panel; this tab shows its own empty state.
  // ticket 1331: put straight back by a re-tile, the tab carries on from what it had seen: that is not "opened".
  const seen = useRef<SeenFront | null>(null);
  const seenTaken = useRef(false);
  if (!seenTaken.current) { seenTaken.current = true; seen.current = onlyTab ? null : takeSeenFront(projectId, kind); }
  useEffect(() => () => { if (!onlyTab) keepSeenFront(projectId, seen.current); }, [projectId, onlyTab]);
  useEffect(() => {
    if (onlyTab || !known) return;
    const key = active ? `${active.id}|${active.error?.url ?? active.url}` : '';
    const prev = seen.current;
    const first = prev?.kind !== kind;
    const closed = !!prev && [...prev.ids].some((id) => !state.tabs.some((t) => t.id === id));
    const fresh = !!active && !first && prev?.key !== key && !closed;
    seen.current = { kind, key, ids: new Set(state.tabs.map((t) => t.id)) };
    if (!active || rep.mode === kind) return;
    // ticket 1331: a page that was just asked for is on its way: this tab does not bring another one forward (or open an empty New tab) meanwhile.
    if (first) { if (!pageJustAsked(projectId)) rep.switchTo(kind); }
    else if (fresh) actions.openPanel(rep.mode === 'reports' ? 'reports' : 'browser');
  }, [kind, known, active, rep, onlyTab, actions, state.tabs]);
  const otherKind = !onlyTab && !!active && rep.mode !== kind;
  const store = useIdxStore();
  const projectPath = useIdx((s) => s.projects[projectId]?.path ?? null);
  // ticket 657: the All tabs list (button and ⌘⇧A) and the tab right-click menu.
  const [pickerOpen, setPickerOpen] = useState(false);
  // ⌘⇧A while this panel shows its tabs (a 'browser' key: the app-wide handler leaves it to the panel; main forwards it from the page).
  useEffect(() => {
    if (onlyTab) return;
    const keys = SHORTCUTS.find((x) => x.id === 'browser.allTabs')?.keys ?? [];
    const onKey = (e: KeyboardEvent) => { if (keys.some((k) => matchShortcut(e, k))) { e.preventDefault(); setPickerOpen(true); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onlyTab]);
  /** ticket 657: the newest closed Browser tab of this project that ⌘⇧T would also bring back (its entry is taken off the stack). */
  const lastClosed = useIdx((s) => [...s.closedTabs].reverse().find((e) => e.kind === 'browser' && e.projectId === projectId) ?? null);
  const reopenClosed = () => {
    const list = store.getState().closedTabs;
    const at = list.lastIndexOf(lastClosed as (typeof list)[number]);
    if (!lastClosed || lastClosed.kind !== 'browser' || at < 0) return;
    store.setState({ closedTabs: [...list.slice(0, at), ...list.slice(at + 1)] });
    api.newTab(projectId, lastClosed.url || undefined);
  };
  const closeOne = (t: BrowserTab) => {
    api.closeTab(projectId, t.id);
    actions.noteClosed({ kind: 'browser', projectId, url: t.error?.url ?? t.url });
  };
  /**
   * ticket 657 (598): Close other tabs / tabs to the right / all tabs. Each closed tab goes on the ⌘⇧T stack, and one Undo
   * brings them all back (in their order) and puts you back on the tab you were on.
   */
  // ticket 658: the tab menu acts on the tab row it was opened from (Sites); All tabs acts on every tab (`from` = state.tabs).
  const closeMany = (which: CloseMany, pivot: string, from: readonly BrowserTab[] = state.tabs) => closeTabs(tabsToClose(from, pivot, which));
  /** ticket 1374: the shared tab menu's close-many lands here too (each tab through `api.closeTab`, as its ×). */
  const closeTabs = (gone: readonly BrowserTab[]) => {
    if (gone.length === 0) return;
    const before = state.tabs.find((t) => t.active)?.id ?? null;
    const order = state.tabs.map((t) => t.id);
    const entries = gone.map((t) => ({ kind: 'browser' as const, projectId, url: t.error?.url ?? t.url }));
    for (const t of gone) api.closeTab(projectId, t.id);
    for (const e of entries) actions.noteClosed(e);
    toast({
      title: TABS.closedMany(gone.length), tone: 'neutral',
      action: {
        label: TABS.undo,
        onClick: () => {
          store.setState((st) => ({ closedTabs: st.closedTabs.filter((e) => !entries.includes(e as (typeof entries)[number])) }));
          void undoClose(gone.map((t) => t.id), entries.map((e) => e.url), order, before);
        },
      },
    });
  };
  /**
   * ticket 659: Undo puts each tab back where it was: reopened last to first, each just before the tab that followed it
   * (a tab still open, or one already brought back). Then you are on the tab you were on.
   */
  const undoClose = async (ids: string[], urls: string[], order: string[], before: string | null) => {
    const gone = new Set(ids);
    const back = new Map<string, string>();
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = await api.openTab(projectId, urls[i] || undefined);
      if (!id) continue;
      back.set(ids[i]!, id);
      const next = order.slice(order.indexOf(ids[i]!) + 1).map((x) => back.get(x) ?? (gone.has(x) ? null : x)).find((x): x is string => !!x);
      if (next) api.moveTab(projectId, id, { before: next });
    }
    if (before && !gone.has(before)) api.selectTab(projectId, before);
  };
  // ticket 659: site tabs down the side and full width, remembered per project (this viewer).
  const sideTabsOn = useBrowserLayout((s) => !!s.byProject[projectId]?.sideTabs);
  const sideWidth = useBrowserLayout((s) => s.byProject[projectId]?.sideWidth);
  useEffect(() => {
    if (onlyTab) return undefined;
    // On coming to another project (not on every return to the Browser tab), its own width: full only if it was left full.
    if (lastShownProject.get(store) !== projectId) {
      lastShownProject.set(store, projectId);
      const want = useBrowserLayout.getState().byProject[projectId]?.full ?? false;
      const now = store.getState();
      if (now.rightPanel.open && now.panelMaximized !== want) store.setState({ panelMaximized: want });
    }
    return store.subscribe((st, prev) => {
      if (st.panelMaximized !== prev.panelMaximized && st.rightPanel.open && prev.rightPanel.open && st.activeProjectId === projectId) useBrowserLayout.getState().set(projectId, { full: st.panelMaximized });
    });
  }, [projectId, onlyTab, store]);
  // ticket 1374 (657): the shared tab closing actions on the Sites row (strip or side list): right-click, the ⋯ control, middle click, ⌥⌘W.
  // Closing a page loses nothing (a half-filled form is not counted), so closing many never asks; one Undo brings them all back.
  const tabClose = useTabClose({
    tabs: rep.siteTabs, front: active?.id ?? null, noun: { one: 'tab', many: 'tabs' }, closeKeys: keysFor('close.focused'), moreTestId: 'browser-tabs-more',
    closeOne: (id) => { const t = state.tabs.find((x) => x.id === id); if (t) closeOne(t); },
    closeMany: (ids) => closeTabs(rep.siteTabs.filter((t) => ids.includes(t.id))),
    extra: lastClosed ? [{ kind: 'item', id: 'reopen', label: TABS.reopen, keys: keysFor('tab.reopen'), onSelect: reopenClosed }] : [],
  });

  const open = useCallback((input: string) => {
    const url = toAddress(input);
    if (active) api.navigateTab(active.id, url);
    else api.newTab(projectId, url);
  }, [active, api, projectId]);
  const cmd = useCallback((c: Parameters<typeof api.command>[1]) => { if (active) void api.command(active.id, c); }, [active, api]);
  const annotateToggle = useRef<() => void>(() => {});
  annotateToggle.current = () => { if (annotate.pageKey) annotate.toggle(); };
  // ⌥⌘A with the panel's toolbar in focus (main forwards it from the page).
  useEffect(() => {
    if (!annotateLab) return;
    const keys = SHORTCUTS.find((x) => x.id === 'browser.annotate')?.keys ?? [];
    const onKey = (e: KeyboardEvent) => { if (keys.some((k) => matchShortcut(e, k))) { e.preventDefault(); annotateToggle.current(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [annotateLab]);
  const openFind = useCallback(() => { setFindOpen(true); setFindNonce((n) => n + 1); }, []);
  const toggleDevice = useCallback(() => { if (active) cmd({ type: 'device', device: active.device ? null : presetMode('iphone') }); }, [active, cmd]);

  // Keys pressed while the page itself has focus come from main (it takes them before the page and the app menu).
  useEffect(() => api.onUi((e) => {
    if (e.projectId !== projectId || e.tabId !== active?.id) return;
    // Pane groups: the Browser and Reports views of a project can both be mounted and share the tab in front. A toggle is answered only by
    // the view that shows that page (two answers turned ⌘⇧J into on-then-off); All tabs opens the list in whichever view draws it.
    if (otherKind && (e.action === 'maximize' || e.action === 'annotate')) return;
    if (e.action === 'find') openFind();
    else if (e.action === 'address') { addressRef.current?.focus(); addressRef.current?.select(); }
    else if (e.action === 'device') toggleDevice();
    else if (e.action === 'allTabs') { if (!onlyTab) setPickerOpen(true); }
    else if (e.action === 'annotate') { if (annotateLab) annotateToggle.current(); }
    else if (e.action === 'maximize') { if (!onlyTab) actions.toggleMaximizePanel(); }
    // ticket 53: ⌘W in the page closes this tab (the panel's focus chain); a pop-out window closes itself.
    else if (e.action === 'close') { if (onlyTab) preload().closeThisWindow(); else void actions.closeFocused('panel'); }
  }), [api, projectId, active?.id, otherKind, openFind, toggleDevice, onlyTab, actions]);
  // ticket 53: ⌘W with the panel in focus closes the tab in front (⌘⇧T reopens its URL); the last one takes the panel along.
  const closeActive = useRef<() => Promise<PanelCloseResult>>(async () => 'none');
  closeActive.current = async () => {
    if (!active || popped) return 'none';
    api.closeTab(projectId, active.id);
    actions.noteClosed({ kind: 'browser', projectId, url: active.error?.url ?? active.url });
    return state.tabs.length <= 1 ? 'last' : 'closed';
  };
  useEffect(() => (onlyTab ? undefined : registerPanelCloser('browser', () => closeActive.current())), [onlyTab]);
  useEffect(() => { if (!active?.find) setFindOpen((o) => o && !!active); }, [active]);

  const attach = async (full: boolean) => {
    if (!active) return;
    const path = full ? await api.captureFull(active.id) : await api.captureTab(active.id);
    if (path) actions.attachToComposer([path]);
    else toast({ title: "Couldn't capture the page", tone: 'warning' });
  };
  // ticket 559: one click adds the address, console errors, selected text (as text) and a screenshot (as an image) to the next message.
  const attachPage = async () => {
    if (!active || !page) return;
    try {
      const [entries, selection, shot] = await Promise.all([api.console(active.id), api.selection(active.id), api.captureTab(active.id)]);
      const loadError = active.error ? `${active.error.kind}${active.error.detail ? `: ${active.error.detail}` : ''}` : null;
      actions.mentionInComposer(formatPageContext({
        url: active.url, title: active.title, console: entries, selection, loadError, maxErrors: usePrefs.getState().browserAttachErrors, hasScreenshot: !!shot,
      }));
      if (shot) actions.attachToComposer([shot]);
      else toast({ title: BROWSER_ATTACH.copy.shotFailed, tone: 'warning' });
    } catch {
      toast({ title: BROWSER_ATTACH.copy.failed, tone: 'warning' });
    }
  };
  const copyUrl = async () => {
    if (!shownUrl) return;
    try { await navigator.clipboard.writeText(shownUrl); toast({ title: BROWSER_LOAD.copy.copied, tone: 'success' }); } catch { toast({ title: BROWSER_LOAD.copy.copyFailed, tone: 'warning' }); }
  };
  const popOut = () => { if (active && !onlyTab) void actions.popOut({ kind: 'browser', projectId, ref: { tabId: active.id } }); };
  useRegisterPopOut('browser', active && !onlyTab && !popped ? popOut : null);
  const place = useCallback((b: Bounds | null) => {
    if (onlyTab) api.placeTab(onlyTab, b);
    else if (b) api.setBounds(projectId, b);
    else api.hide(projectId);
  }, [api, onlyTab, projectId]);

  const failure = active?.error ?? null;
  const loading = !!active?.isLoading && !failure;
  const readable = (v: string): string => pathOfFileUrl(v) ?? v;
  const page = !!active && (active.url !== '' || !!failure);
  const showNative = page && !popped && !failure && !otherKind;
  // ticket 1247: the Reports tab with no report in front is its list, the whole body (no address bar, no page).
  const reportsOnly = kind === 'reports' && !onlyTab && (!active || otherKind || !page);
  // In a group the header carries the tabs, one page or many, so the tab row never folds away.
  const group = useGroup();
  const grouped = !!group?.slot;
  useCloseGroupWhenEmpty(kind === 'sites' && !onlyTab ? rep.siteTabs.length : 1);
  // With the tabs down the side the top row would hold only New tab: it folds away the same way.
  const oneRow = kind === 'sites' && !onlyTab && (rep.siteTabs.length <= 1 || sideTabsOn) && !grouped;
  const tag = addressTag(shownUrl, failure?.kind ?? null);
  const fileShown = tag === 'file' && !addressFocused && fileNameOf(shownUrl) !== null;
  // ticket 87: the start page has no address field of its own; a new tab (or an empty panel) puts the caret in the
  // toolbar's address bar, as the start page's own field used to.
  const startShown = known && (!active || !page);
  useEffect(() => { if (startShown) addressRef.current?.focus(); }, [startShown, active?.id]);
  const throttleLabel = BROWSER_THROTTLE.find((t) => t.id === (active?.throttle ?? 'none'))?.label ?? '';
  const bar = BROWSER_LOAD.bar;
  // ticket 639: the panel menus follow the menu model (rows that cannot work now are left out, one line per row).
  const more: MenuEntry[] = useMemo(() => !active ? [] : menuModel([
    { kind: 'label', id: 'zoom-label', label: `Zoom ${Math.round(active.zoom * 100)}%` },
    { kind: 'item', id: 'zoom-in', label: 'Zoom in', keys: keysFor('browser.zoomIn'), keepOpen: true, onSelect: () => cmd({ type: 'zoom', dir: 'in' }) },
    { kind: 'item', id: 'zoom-out', label: 'Zoom out', keys: keysFor('browser.zoomOut'), keepOpen: true, onSelect: () => cmd({ type: 'zoom', dir: 'out' }) },
    { kind: 'item', id: 'zoom-reset', label: 'Actual size', keys: keysFor('browser.zoomReset'), onSelect: () => cmd({ type: 'zoom', dir: 'reset' }) },
    // Site tabs on top or down the side: a view setting, so a ticked row here (it sat where the first tab belongs, and was gone with one tab).
    ...(kind === 'sites' && !onlyTab ? [{ kind: 'separator' as const, id: 's0' }, { kind: 'item' as const, id: 'side-tabs', label: TABS.sideTabs, checked: sideTabsOn, onSelect: () => useBrowserLayout.getState().set(projectId, { sideTabs: !sideTabsOn }) }] : []),
    { kind: 'separator', id: 's1' },
    { kind: 'item', id: 'find', label: 'Find in page…', keys: keysFor('browser.find'), disabled: !page, onSelect: openFind },
    { kind: 'item', id: 'hard', label: bar.hardReload, keys: keysFor('browser.hardReload'), disabled: !page, onSelect: () => cmd({ type: 'hardReload' }) },
    { kind: 'separator', id: 's3' },
    { kind: 'item', id: 'shot', label: BROWSER_ATTACH.copy.shotVisible, disabled: !page, onSelect: () => void attach(false) },
    { kind: 'item', id: 'shot-full', label: BROWSER_ATTACH.copy.shotFull, disabled: !page, onSelect: () => void attach(true) },
    ...(annotateLab ? [{ kind: 'item' as const, id: 'annotate-list', label: ANNOTATE.copy.openList, ...(annotateOpen > 0 ? { description: ANNOTATE.copy.countBadge(annotateOpen) } : {}), checked: annotate.listOpen, disabled: !annotate.pageKey, onSelect: annotate.toggleList }] : []),
    { kind: 'separator', id: 's4' },
    { kind: 'item', id: 'open-default', label: OPEN_LINKS.copy.panelOpenButton, disabled: !page, onSelect: () => cmd({ type: 'openIn', app: 'default' }) },
    { kind: 'item', id: 'attach', label: BROWSER_ATTACH.copy.action, disabled: !page, onSelect: () => void attachPage() },
    { kind: 'item', id: 'copy', label: bar.copyAddress, disabled: !page, onSelect: () => void copyUrl() },
    { kind: 'item', id: 'chrome', label: bar.openChrome, disabled: !page, onSelect: () => cmd({ type: 'openIn', app: 'chrome' }) },
    // ticket 639 (ticket 530): Pop out is the panel header's, the same place on every tab.
  ]), [active, page, cmd, openFind, annotateLab, annotateOpen, annotate.listOpen, annotate.pageKey, kind, onlyTab, sideTabsOn, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  // ticket 527: Developer menu = Console (with counts), Device toolbar, DevTools docked / window, Network.
  const problems = (active?.errors ?? 0) + (active?.warnings ?? 0);
  const developer: MenuEntry[] = useMemo(() => menuModel([
    { kind: 'item', id: 'dev-console', label: bar.console, ...(problems > 0 ? { description: bar.consoleCounts(active?.errors ?? 0, active?.warnings ?? 0) } : {}), checked: consoleOpen, disabled: !active, onSelect: () => setConsoleOpen((o) => !o) },
    { kind: 'item', id: 'dev-device', label: bar.device, keys: keysFor('browser.device'), checked: !!active?.device, disabled: !active, onSelect: toggleDevice },
    { kind: 'separator', id: 'dev-s1' },
    { kind: 'item', id: 'dt-bottom', label: bar.devtoolsDocked, keys: keysFor('browser.devtools'), checked: active?.devtools === 'bottom', disabled: !page, onSelect: () => cmd({ type: 'devtools', mode: 'bottom' }) },
    { kind: 'item', id: 'dt-window', label: bar.devtoolsWindow, checked: active?.devtools === 'detach', disabled: !page, onSelect: () => cmd({ type: 'devtools', mode: 'detach' }) },
    { kind: 'item', id: 'dt-close', label: bar.devtoolsClose, disabled: !active?.devtools, onSelect: () => cmd({ type: 'devtools', mode: null }) },
    { kind: 'separator', id: 'dev-s2' },
    { kind: 'label', id: 'net', label: `${bar.network}: ${throttleLabel}` },
    ...BROWSER_THROTTLE.map((t): MenuEntry => ({ kind: 'item', id: `net-${t.id}`, label: t.label, checked: (active?.throttle ?? 'none') === t.id, disabled: !active, onSelect: () => cmd({ type: 'throttle', id: t.id }) })),
  ]), [active, page, cmd, consoleOpen, problems, throttleLabel, toggleDevice]); // eslint-disable-line react-hooks/exhaustive-deps

  // ticket 76: many tabs = the first few in the strip (the active one always among them), the rest in "N more".
  // ticket 631: how many is MEASURED: a tab never shrinks below `browser-tab-min` (title readable, × away from the next tab).
  const stripRef = useRef<HTMLDivElement>(null);
  const strip = useStripRoom(stripRef);
  const sideTabs = sideTabsOn && kind === 'sites' && !onlyTab;
  const stripTabs = sideTabs ? [] : rep.siteTabs;
  const chipShown = useRef(false);
  const tabFont = useTabFont(stripRef.current, stripTabs.length);
  // ticket 1352: the room is measured with the chip as it is drawn. While it is compact, the count of tabs that fit is still worked out with the
  // full "All tabs N" chip's room, so shrinking it never makes room for a second tab (which would bring the full chip back: a loop).
  const compactChip = useRef(false);
  const chipExtra = compactChip.current ? Math.max(0, Math.ceil(measureText(BROWSER_LOAD.tabs.allTabs(state.tabs.length), tabFont) - measureText(String(state.tabs.length), tabFont))) : 0;
  const fullChipRoom = strip.room > 0 ? Math.max(1, strip.room - chipExtra) : strip.room;
  const tabStrip = splitTabs(stripTabs, active?.id, tabsToShow(stripTabs.length, fullChipRoom, TAB.min, TAB.gap, LIST_CAPS.tabStrip, chipShown.current));
  chipShown.current = tabStrip.overflow.length > 0 && !sideTabs;
  // ticket 1352: one tab in front and the rest behind "All tabs N": when that tab would keep fewer than `loneTabMinChars` of its name ("Qua…" at
  // 1728 with four panes), the chip shrinks to its count and the tab takes its room.
  const loneName = chipShown.current && tabStrip.visible.length === 1 ? browserTabLabel(tabStrip.visible[0]!) : '';
  const compact = loneName !== '' && fullChipRoom > 0
    && tabTextWidth(Math.min(fullChipRoom, TAB.max), true) < measureText(loneName.slice(0, BROWSER_LOAD.tabs.loneTabMinChars), tabFont);
  compactChip.current = compact;
  // ticket 1338: each shown tab gets its width (its whole title when there is room, up to the max); the tab in front keeps its width longest.
  const tabWidths = useTabWidths(tabStrip.visible.map(browserTabLabel), tabStrip.visible.findIndex((t) => t.id === active?.id), strip.room, tabFont);
  // ticket 341: drag a tab to put it before or after another (main keeps the order per project, saved with the project's tabs).
  const [dropAt, setDropAt] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const sideOf = (e: React.DragEvent): 'before' | 'after' => { const r = e.currentTarget.getBoundingClientRect(); return e.clientX < r.left + r.width / 2 ? 'before' : 'after'; };
  // ticket 657: All tabs (button when the strip overflows, and ⌘⇧A in either mode) lists every tab of the project.
  const allTabs = (showButton: boolean, small = false) => (
    <BrowserTabPicker tabs={state.tabs} open={pickerOpen} onOpenChange={setPickerOpen} showButton={showButton} compact={small} projectPath={projectPath}
      onSelect={(id) => api.selectTab(projectId, id)} onClose={(id) => { const t = state.tabs.find((x) => x.id === id); if (t) closeOne(t); }} onCloseMany={(which, pivot) => closeMany(which, pivot)} />
  );
  // ticket 659: site tabs on top (the strip) or down the side (a list), remembered per project; switched from the More menu.
  const stripNode = (
    <>
        {/* ticket 659: the strip stays mounted (hidden in Reports) so its measured room is right the moment Sites shows. */}
        <div ref={stripRef} hidden={kind === 'reports' || undefined} className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto" {...tabClose.stripProps}>
        <PaneTabList label={bar.tabs} onActivate={(id) => api.selectTab(projectId, id)}>
          {tabStrip.visible.map((t, i) => (
            <PaneTab key={t.id} draggable data-browser-tab={t.id} data-drop={dropAt?.id === t.id ? dropAt.side : undefined}
              title={readable(t.error?.url ?? t.url) || undefined}
              // ticket 657 / ticket 1374: right-click and a middle click (⌘⇧T brings it back) go through the shared tab menu on the row.
              {...tabClose.tabAttrs(t.id)}
              onDragStart={(e) => {
                dragSlop.begin(e); // ticket 603: a press that wobbled into a drag still selects the tab
                e.dataTransfer.setData(TAB_MIME, JSON.stringify({ projectId, id: t.id })); e.dataTransfer.effectAllowed = 'move';
                // ticket 415: the other tabs slide aside while this one is dragged.
                liveReorder.begin({ items: () => [...(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-browser-tab]') ?? [])], ids: (el) => el.dataset.browserTab ?? '', draggedId: t.id, axis: 'x' });
              }}
              onDragOver={(e) => { if (!e.dataTransfer.types.includes(TAB_MIME)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropAt({ id: t.id, side: sideOf(e) }); }}
              onDragLeave={() => setDropAt((d) => (d?.id === t.id ? null : d))}
              onDrag={(e) => dragSlop.note(e)}
              onDragEnd={(e) => { setDropAt(null); dragEndAsClick(e, e.currentTarget.querySelector<HTMLElement>('[role="tab"]')); }}
              onDrop={(e) => {
                setDropAt(null);
                const raw = e.dataTransfer.getData(TAB_MIME);
                if (!raw) return;
                e.preventDefault();
                const from = JSON.parse(raw) as { projectId?: string; id?: string };
                if (from.projectId !== projectId || !from.id || from.id === t.id || !dragSlop.far()) return;
                api.moveTab(projectId, from.id, (liveReorder.moved() ? liveReorder.result() : null) ?? (sideOf(e) === 'before' ? { before: t.id } : { after: t.id }));
              }}
              className={TAB_DROP}
              domId={`browser-tab-${t.id}`} tabId={t.id} selected={t.active} icon={<TabIcon tab={t} />} label={browserTabLabel(t)} onSelect={() => api.selectTab(projectId, t.id)}
              // ticket 631, 1338: × on the tab in front; on the others only on hover / keyboard focus, over the tab's end (PaneTab).
              closeLabel={bar.closeTab(t.title || t.url || bar.newTab.toLowerCase())} closeKeys={keysFor('close.focused')} onClose={() => closeOne(t)} width={tabWidths?.[i]} />
          ))}
        </PaneTabList>
          {kind === 'sites' ? allTabs(!sideTabs && tabStrip.overflow.length > 0, compact) : null}
          {kind === 'sites' && !sideTabs ? tabClose.more : null}
          <span data-strip-tail className="flex shrink-0"><Tooltip label={bar.newTab} keys={keysFor('session.new')}><IconButton label={bar.newTab} size="xs" variant="quiet" onClick={() => api.newTab(projectId)}><Plus /></IconButton></Tooltip></span>
        </div>
    </>
  );
  return (
    <div data-testid="browser-view" className="flex min-h-0 flex-1 flex-col" data-tab-close-scope={onlyTab ? undefined : tabClose.scope}>
      {onlyTab ? null : tabClose.overlay}
      {onlyTab ? null : grouped ? <GroupTabs>{stripNode}</GroupTabs> : (
        // ticket 1247 r2: one control row when there is one page or none: the tab row (with nothing to switch between) folds away and its New tab
        // button joins the address row. A second page brings the row back.
        <div data-testid="browser-tabrow" hidden={reportsOnly || oneRow || undefined} className="flex items-center gap-2 px-2 pt-2">
        {kind === 'sites' ? null : (
          // ticket 657 + 658: in Reports mode the tab row is hidden, but All tabs (⌘⇧A) still lists every tab, Reports and Sites apart.
          <div className="flex min-w-0 flex-1 items-center">{allTabs(false)}</div>
        )}
        {stripNode}
        </div>
      )}
      <form hidden={reportsOnly || undefined} className="relative flex flex-nowrap items-center gap-1 p-2" onSubmit={(e) => { e.preventDefault(); if (address.trim()) open(address); }}>
        <Tooltip label={bar.back} keys={keysFor('browser.back')}>
          <IconButton label={bar.back} size="sm" variant="quiet" disabled={!active?.canGoBack} onClick={() => active && api.backTab(active.id)}><ArrowLeft /></IconButton>
        </Tooltip>
        <Tooltip label={bar.forward} keys={keysFor('browser.forward')}>
          <IconButton label={bar.forward} size="sm" variant="quiet" disabled={!active?.canGoForward} onClick={() => active && api.forwardTab(active.id)}><ArrowRight /></IconButton>
        </Tooltip>
        {loading ? (
          <Tooltip label={bar.stop} keys={keysFor('browser.reload')}>
            <IconButton label={bar.stop} size="sm" variant="quiet" onClick={() => cmd({ type: 'stop' })}><Square className="fill-current" /></IconButton>
          </Tooltip>
        ) : (
          <Tooltip label={bar.reloadHint} keys={keysFor('browser.reload')}>
            <IconButton label={bar.reload} size="sm" variant="quiet" disabled={!page}
              onClick={(e) => { if (!active) return; if (e.shiftKey) cmd({ type: 'hardReload' }); else api.reloadTab(active.id); }}>
              <RotateCw />
            </IconButton>
          </Tooltip>
        )}
        {/* ticket 657: a local file has no word chip; its page icon sits in the field (the words stay for screen readers). */}
        {tag && tag !== 'file' ? (
          <Tooltip bare label={BROWSER_LOAD.labelHelp[tag]}>
          <span data-address-tag={tag} aria-description={BROWSER_LOAD.labelHelp[tag]}
            className={cn('max-w-address-tag shrink truncate rounded-sm px-1.5 py-0.5 text-xs', tag === 'insecure' ? 'bg-overlay-hover text-foreground' : 'bg-hover text-muted-foreground')}>
            {tag === 'insecure' ? <TriangleAlert aria-hidden className="mr-0.5 inline size-icon-sm align-text-bottom" /> : null}{BROWSER_LOAD.labels[tag]}
          </span>
          </Tooltip>
        ) : null}
        {/* ticket 760: the slot shrinks (min-w-0, width auto so it can). Clip it: the input's intrinsic width
            otherwise paints over the next button once the bar is at the panel minimum (Annotate, ships On). */}
        <div className="relative flex min-w-0 flex-1 basis-16 overflow-hidden">
          <Tooltip bare label={addressFocused ? '' : fileShown ? `${address}\n${TABS.fileHelp}` : address}>
          <Input ref={addressRef} aria-label={bar.address} aria-description={address} className={cn('w-auto min-w-0 flex-1', fileShown && 'pl-8 text-transparent')} value={addressFocused ? address : readable(address)} onChange={(e) => setAddress(e.target.value)} placeholder={bar.addressPlaceholder}
            onFocus={() => setAddressFocused(true)} onBlur={() => setAddressFocused(false)}
            onContextMenu={(e) => { if (page) { e.preventDefault(); setAddressMenu(true); } }} />
          </Tooltip>
          {fileShown ? (
            // ticket 657: the file's name always shows; the folder (relative to the project) gives way first. Click = edit the full address.
            <div aria-hidden data-address-display className="pointer-events-none absolute inset-0 flex min-w-0 items-center gap-1.5 pl-2 pr-2 text-sm">
              <span data-address-tag="file" className="flex shrink-0"><FileText className="size-icon-sm text-muted-foreground" /><span className="sr-only">{BROWSER_LOAD.labels.file}</span></span>
              <span className="flex min-w-0">
                <span className="min-w-0 truncate text-muted-foreground [direction:rtl]"><bdi>{folderOf(shownUrl, projectPath) ?? ''}</bdi></span>
                <span className="shrink-0 font-medium text-foreground">{fileNameOf(shownUrl)}</span>
              </span>
            </div>
          ) : null}
        </div>
        {addressMenu ? <DropdownMenu label="Address" entries={addressEntries} anchorRef={addressRef} open={addressMenu} onOpenChange={setAddressMenu} /> : null}

        {annotateLab ? (
          <Tooltip label={ANNOTATE.copy.help} keys={keysFor('browser.annotate')}>
            <IconButton label={annotate.on ? ANNOTATE.copy.actionOn : ANNOTATE.copy.action} size="sm" className="relative" aria-pressed={annotate.on}
              variant={annotate.on ? 'secondary' : 'quiet'} disabled={!annotate.pageKey} onClick={annotate.toggle}>
              <Crosshair />
              {annotateOpen > 0 ? <span data-testid="annotate-count" aria-label={ANNOTATE.copy.countBadge(annotateOpen)} className="absolute -right-0.5 -top-0.5 rounded-full bg-hover px-1 type-caption text-foreground">{annotateOpen}</span> : null}
            </IconButton>
          </Tooltip>
        ) : null}
        <DropdownMenu label={bar.developer} align="end" entries={developer}
          trigger={(p) => (
            <Tooltip label={bar.developer} keys={keysFor('browser.devtools')}>
              <IconButton {...p} label={active?.errors ? `${bar.developer}: ${bar.consoleCounts(active.errors, active.warnings)}` : bar.developer} size="sm" className="relative"
                variant={active?.devtools || consoleOpen || active?.device ? 'secondary' : 'quiet'} disabled={!active}>
                <Bug />
                {active?.errors ? <span data-testid="console-errors" className="absolute -right-0.5 -top-0.5 rounded-full bg-danger-surface px-1 type-caption text-danger-text">{active.errors}</span> : null}
              </IconButton>
            </Tooltip>
          )} />
        <DropdownMenu label={bar.more} align="end" openOn="first" entries={more}
          trigger={(p) => <Tooltip label={bar.more}><IconButton {...p} label={bar.more} size="sm" variant="quiet" disabled={!active}><Ellipsis /></IconButton></Tooltip>} />
        {oneRow ? <Tooltip label={bar.newTab} keys={keysFor('session.new')}><IconButton label={bar.newTab} size="sm" variant="quiet" data-new-tab-inline onClick={() => api.newTab(projectId)}><Plus /></IconButton></Tooltip> : null}
        {loading ? <div role="progressbar" aria-label={bar.loading} data-testid="browser-progress" className="absolute inset-x-0 bottom-0 h-0.5 animate-pulse-status bg-ring" /> : null}
      </form>
      {active?.device ? <BrowserDeviceBar device={active.device} onChange={(d) => cmd({ type: 'device', device: d })} /> : null}
      {annotateLab && annotate.on && active && page ? <BrowserAnnotateBar a={annotate} /> : null}
      {findOpen && active && page ? (
        <BrowserFindBar tab={active} focusNonce={findNonce}
          onFind={(text, forward, next) => cmd({ type: 'find', text, forward, next })}
          onClose={() => { setFindOpen(false); cmd({ type: 'stopFind' }); }} />
      ) : null}
      {/* The native view's box always fills the rest of the panel; the start page and the popped-out note sit on it. */}
      {reportsOnly ? <div data-testid="reports-body" className="flex min-h-0 flex-1">{rep.list(true)}</div> : (
      <div className="flex min-h-0 flex-1">{onlyTab || kind !== 'reports' ? null : rep.list(false)}
      {sideTabs ? (
        <BrowserSideTabs tabs={rep.siteTabs} onSelect={(id) => api.selectTab(projectId, id)} onClose={closeOne} onNew={() => api.newTab(projectId)}
          onMenu={(e, id) => tabClose.openMenu(id, e.currentTarget)} tail={tabClose.more}
          width={sideWidth} onWidth={(w) => useBrowserLayout.getState().set(projectId, { sideWidth: w ?? undefined })} onResizing={actions.setResizing} />
      ) : null}
      <div data-testid="browser-body" className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col', active?.device && 'bg-well')}>
        {/* Keyed by project + tab: a change unmounts the old host, whose cleanup hides the OLD placement (v0.1.6). */}
        {showNative ? <NativeViewHost key={`${projectId}:${active.id}`} layoutKey={active.device ? `${active.device.width}x${active.device.height}${active.device.rotated ? 'r' : ''}` : ''} place={place} snapshot={() => api.snapshot(active.id)} /> : null}
        {!active || !page || otherKind ? (
          <BrowserStartPage projectId={projectId} servers={servers} recent={state.recent} onOpen={open} onClearRecent={() => api.clearRecent(projectId)} onTypeAddress={() => addressRef.current?.focus()} />
        ) : failure && !popped ? (
          <BrowserViewError error={failure} onRetry={() => api.navigateTab(active.id, failure.url)} onCopy={() => void copyUrl()}
            onOpenExternal={() => cmd({ type: 'openIn', app: 'default' })} onReveal={(path) => void preload().revealInFinder(path)} />
        ) : popped ? (
          <div className="absolute inset-0 flex items-center justify-center bg-background">
            <EmptyState icon={PictureInPicture2} title="This tab is open in its own window"
              action={(
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => void preload().views.focus(popped.id)}>Go there</Button>
                  <Button size="sm" onClick={() => void actions.dockBack(popped.id)}>Dock back</Button>
                </div>
              )} />
          </div>
        ) : null}
      </div>
      </div>
      )}
      {annotateLab && annotate.listOpen && active && page ? <BrowserAnnotateList a={annotate} onClose={annotate.closeList} /> : null}
      {consoleOpen && active ? <BrowserConsoleDrawer tab={active} onClose={() => setConsoleOpen(false)} /> : null}
    </div>
  );
}
