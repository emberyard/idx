import { liveReorder } from '../lib/liveReorder';
import { BROWSER_LOAD, BROWSER_THROTTLE, keysFor, LIST_CAPS, OPEN_LINKS } from '#config';
import { looksLikeSignIn, siteOf } from '../links/classify';
import { useLinkMenuEntries } from '../links/LinkParts';
import { markLoginWarned, shouldWarnLogin } from '../links/loginWarning';
import {
  ArrowLeft, ArrowRight, Bug, Camera, Ellipsis, ExternalLink, Globe, PanelBottom, PictureInPicture2, Plus, RotateCw, Smartphone, X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Bounds, type BrowserState, type BrowserTab, preload } from '../host/preload';
import { cn } from '../lib/cn';
import { poppedElsewhere } from '../store/selectors';
import { useActions, useIdx } from '../store/context';
import { type PanelCloseResult, registerPanelCloser } from '../store/closeFocused';
import { Button, DropdownMenu, EmptyState, IconButton, Input, type MenuEntry, Tooltip, toast } from '../ui';
import { BrowserConsoleDrawer } from './BrowserViewConsole';
import { BrowserDeviceBar, presetMode } from './BrowserViewDevice';
import { BrowserFindBar } from './BrowserViewFind';
import { BrowserStartPage } from './BrowserViewStart';
import { BrowserViewError } from './BrowserViewError';
import { addressTag } from './addressInfo';
import { useDevServers } from './devServer';
import { NativeViewHost } from './NativeViewHost';
import { plural } from '../lib/format';
import { splitTabs, TabOverflowMenu } from '../ui/TabOverflow';

/** ticket 341: the drag payload of a browser tab (its project and id: a drop from another project's strip does nothing). */
const TAB_MIME = 'application/x-idx-browser-tab';
/** The insertion line while a tab is dragged over another: a thin bar at its left or right edge (tokens only). */
const TAB_DROP = 'relative data-[drop=before]:before:absolute data-[drop=before]:before:-left-1 data-[drop=before]:before:inset-y-0.5 data-[drop=before]:before:w-0.5 data-[drop=before]:before:rounded-full data-[drop=before]:before:bg-ring '
  + 'data-[drop=after]:after:absolute data-[drop=after]:after:-right-1 data-[drop=after]:after:inset-y-0.5 data-[drop=after]:after:w-0.5 data-[drop=after]:after:rounded-full data-[drop=after]:after:bg-ring';

export function normalizeUrl(input: string): string {
  const v = input.trim();
  if (/^[a-z][\w+.-]*:\/\//i.test(v)) return v;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(v)) return `http://${v}`;
  return `https://${v}`;
}
/** Address field input → what main navigates to: URLs as URLs, everything else a search (main builds the search URL). */
/** Ticket 524: `/abs/path`, `~/path` and `file:` go to main as typed (it makes the file:/// URL); they are never a host. */
const LOCAL_PATH_RE = /^(file:|~(\/|$)|\/(?!\/))/i;
const toAddress = (v: string): string => (LOCAL_PATH_RE.test(v.trim()) || /\s/.test(v.trim()) || !/[.:]/.test(v) ? v.trim() : normalizeUrl(v));
const EMPTY: BrowserState = { tabs: [], canGoBack: false, canGoForward: false, loading: false, recent: [] };

/** A tab's name in the strip and the "N more" menu: title, else the URL without its scheme. */
const browserTabLabel = (t: BrowserTab): string => t.title || (t.url ? t.url.replace(/^https?:\/\//, '') : 'New tab');

function Favicon({ tab }: { tab: BrowserTab }) {
  return tab.favicon
    ? <img src={tab.favicon} alt="" aria-hidden className="size-icon-sm shrink-0 rounded-sm" />
    : <Globe aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />;
}

/**
 * ticket 65 Browser panel: a testing browser per project. Tabs with favicons and titles, a start page (dev servers, recent
 * URLs, address/search), history, hard reload, device toolbar (presets, W×H, rotate, DPR, touch), DevTools docked or
 * in a window, zoom, find in page, console badge and drawer, network throttling, screenshots (visible / full page) to
 * the chat, copy URL, open in the default browser or Chrome, and pop-out into its own window (ticket 7 view model).
 * `tabId` set = a popped-out view window showing just that tab.
 */
export function BrowserView({ projectId, tabId: onlyTab }: { projectId: string; tabId?: string }) {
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
  // Ticket 524: the bar always shows the real address, also while the panel explains why the page did not load.
  const shownUrl = active?.error?.url ?? active?.url ?? '';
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
    toast({ title: OPEN_LINKS.copy.loginWarning, tone: 'warning', action: { label: OPEN_LINKS.copy.loginWarningAction, onClick: () => { if (active) void api.command(active.id, { type: 'openIn', app: 'default' }); } } });
  }, [pageUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  const popped = useIdx((s) => (active && !onlyTab ? poppedElsewhere(s, { kind: 'browser', projectId, ref: { tabId: active.id } }) : null));

  const open = useCallback((input: string) => {
    const url = toAddress(input);
    if (active) api.navigateTab(active.id, url);
    else api.newTab(projectId, url);
  }, [active, api, projectId]);
  const cmd = useCallback((c: Parameters<typeof api.command>[1]) => { if (active) void api.command(active.id, c); }, [active, api]);
  const openFind = useCallback(() => { setFindOpen(true); setFindNonce((n) => n + 1); }, []);
  const toggleDevice = useCallback(() => { if (active) cmd({ type: 'device', device: active.device ? null : presetMode('iphone') }); }, [active, cmd]);

  // Keys pressed while the page itself has focus come from main (it takes them before the page and the app menu).
  useEffect(() => api.onUi((e) => {
    if (e.projectId !== projectId || e.tabId !== active?.id) return;
    if (e.action === 'find') openFind();
    else if (e.action === 'address') { addressRef.current?.focus(); addressRef.current?.select(); }
    else if (e.action === 'device') toggleDevice();
    // ticket 53: ⌘W in the page closes this tab (the panel's focus chain); a pop-out window closes itself.
    else if (e.action === 'close') { if (onlyTab) preload().closeThisWindow(); else void actions.closeFocused('panel'); }
  }), [api, projectId, active?.id, openFind, toggleDevice, onlyTab, actions]);
  // ticket 53: ⌘W with the panel in focus closes the tab in front (⌘⇧T reopens its URL); the last one takes the panel along.
  const closeActive = useRef<() => Promise<PanelCloseResult>>(async () => 'none');
  closeActive.current = async () => {
    if (!active || popped) return 'none';
    api.closeTab(projectId, active.id);
    actions.noteClosed({ kind: 'browser', projectId, url: active.url });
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
  const copyUrl = async () => {
    if (!shownUrl) return;
    try { await navigator.clipboard.writeText(shownUrl); toast({ title: BROWSER_LOAD.copy.copied, tone: 'success' }); } catch { toast({ title: BROWSER_LOAD.copy.copyFailed, tone: 'warning' }); }
  };
  const popOut = () => { if (active && !onlyTab) void actions.popOut({ kind: 'browser', projectId, ref: { tabId: active.id } }); };
  const place = useCallback((b: Bounds | null) => {
    if (onlyTab) api.placeTab(onlyTab, b);
    else if (b) api.setBounds(projectId, b);
    else api.hide(projectId);
  }, [api, onlyTab, projectId]);

  const failure = active?.error ?? null;
  const page = !!active && (active.url !== '' || !!failure);
  const showNative = page && !popped && !failure;
  const tag = addressTag(shownUrl, failure?.kind ?? null);
  // ticket 87: the start page has no address field of its own; a new tab (or an empty panel) puts the caret in the
  // toolbar's address bar, as the start page's own field used to.
  const startShown = known && (!active || !page);
  useEffect(() => { if (startShown) addressRef.current?.focus(); }, [startShown, active?.id]);
  const throttleLabel = BROWSER_THROTTLE.find((t) => t.id === (active?.throttle ?? 'none'))?.label ?? '';
  const more: MenuEntry[] = useMemo(() => !active ? [] : [
    { kind: 'label', id: 'zoom-label', label: `Zoom ${Math.round(active.zoom * 100)}%` },
    { kind: 'item', id: 'zoom-in', label: 'Zoom in', keys: keysFor('browser.zoomIn'), keepOpen: true, onSelect: () => cmd({ type: 'zoom', dir: 'in' }) },
    { kind: 'item', id: 'zoom-out', label: 'Zoom out', keys: keysFor('browser.zoomOut'), keepOpen: true, onSelect: () => cmd({ type: 'zoom', dir: 'out' }) },
    { kind: 'item', id: 'zoom-reset', label: 'Actual size', keys: keysFor('browser.zoomReset'), onSelect: () => cmd({ type: 'zoom', dir: 'reset' }) },
    { kind: 'separator', id: 's1' },
    { kind: 'item', id: 'find', label: 'Find in page…', keys: keysFor('browser.find'), disabled: !page, onSelect: openFind },
    { kind: 'item', id: 'hard', label: 'Hard reload', keys: keysFor('browser.hardReload'), disabled: !page, onSelect: () => cmd({ type: 'hardReload' }) },
    { kind: 'separator', id: 's2' },
    { kind: 'label', id: 'net', label: `Network: ${throttleLabel}` },
    ...BROWSER_THROTTLE.map((t): MenuEntry => ({ kind: 'item', id: `net-${t.id}`, label: t.label, checked: active.throttle === t.id, onSelect: () => cmd({ type: 'throttle', id: t.id }) })),
    { kind: 'separator', id: 's3' },
    { kind: 'item', id: 'copy', label: 'Copy address', disabled: !page, onSelect: () => void copyUrl() },
    { kind: 'item', id: 'ext', label: 'Open in default browser', disabled: !page, onSelect: () => cmd({ type: 'openIn', app: 'default' }) },
    { kind: 'item', id: 'chrome', label: 'Open in Chrome', disabled: !page, onSelect: () => cmd({ type: 'openIn', app: 'chrome' }) },
    ...(onlyTab ? [] : [{ kind: 'item', id: 'pop', label: 'Pop out to new window', keys: keysFor('view.popOut'), onSelect: popOut } as MenuEntry]),
  ], [active, page, cmd, openFind, throttleLabel, onlyTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // ticket 76: many tabs = the first few in the strip (the active one always among them), the rest in "N more".
  const tabStrip = splitTabs(state.tabs, active?.id, LIST_CAPS.tabStrip);
  // ticket 341: drag a tab to put it before or after another (main keeps the order per project, saved with the project's tabs).
  const [dropAt, setDropAt] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const sideOf = (e: React.DragEvent): 'before' | 'after' => { const r = e.currentTarget.getBoundingClientRect(); return e.clientX < r.left + r.width / 2 ? 'before' : 'after'; };
  return (
    <div data-testid="browser-view" className="flex min-h-0 flex-1 flex-col">
      {onlyTab ? null : (
        <div role="tablist" aria-label="Browser tabs" className="flex items-center gap-1 overflow-x-auto px-2 pt-2">
          {tabStrip.visible.map((t) => (
            <div key={t.id} draggable data-browser-tab={t.id} data-drop={dropAt?.id === t.id ? dropAt.side : undefined}
              onDragStart={(e) => {
                e.dataTransfer.setData(TAB_MIME, JSON.stringify({ projectId, id: t.id })); e.dataTransfer.effectAllowed = 'move';
                // ticket 415: the other tabs slide aside while this one is dragged.
                liveReorder.begin({ items: () => [...(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-browser-tab]') ?? [])], ids: (el) => el.dataset.browserTab ?? '', draggedId: t.id, axis: 'x' });
              }}
              onDragOver={(e) => { if (!e.dataTransfer.types.includes(TAB_MIME)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropAt({ id: t.id, side: sideOf(e) }); }}
              onDragLeave={() => setDropAt((d) => (d?.id === t.id ? null : d))}
              onDragEnd={() => setDropAt(null)}
              onDrop={(e) => {
                setDropAt(null);
                const raw = e.dataTransfer.getData(TAB_MIME);
                if (!raw) return;
                e.preventDefault();
                const from = JSON.parse(raw) as { projectId?: string; id?: string };
                if (from.projectId !== projectId || !from.id || from.id === t.id) return;
                api.moveTab(projectId, from.id, (liveReorder.moved() ? liveReorder.result() : null) ?? (sideOf(e) === 'before' ? { before: t.id } : { after: t.id }));
              }}
              className={cn('flex h-control-xs min-w-0 items-center gap-1 rounded-md pl-2 text-xs', TAB_DROP, t.active ? 'bg-hover text-foreground' : 'text-muted-foreground')}>
              <Favicon tab={t} />
              <button type="button" role="tab" data-tab-id={t.id} aria-selected={t.active} onClick={() => api.selectTab(projectId, t.id)}
                className="max-w-browser-tab-max truncate">{browserTabLabel(t)}</button>
              <IconButton label={`Close ${t.title || t.url || 'new tab'}`} size="xs" variant="ghost-muted" onClick={() => api.closeTab(projectId, t.id)}><X /></IconButton>
            </div>
          ))}
          <TabOverflowMenu label="More browser tabs" tabs={tabStrip.overflow.map((t) => ({ id: t.id, label: browserTabLabel(t) }))} onSelect={(id) => api.selectTab(projectId, id)} />
          <IconButton label="New tab" size="xs" variant="ghost-muted" onClick={() => api.newTab(projectId)}><Plus /></IconButton>
        </div>
      )}
      <form className="flex flex-wrap items-center gap-1 p-2" onSubmit={(e) => { e.preventDefault(); if (address.trim()) open(address); }}>
        <Tooltip label="Back" keys={keysFor('browser.back')}>
          <IconButton label="Back" size="sm" variant="ghost-muted" disabled={!active?.canGoBack} onClick={() => active && api.backTab(active.id)}><ArrowLeft /></IconButton>
        </Tooltip>
        <Tooltip label="Forward" keys={keysFor('browser.forward')}>
          <IconButton label="Forward" size="sm" variant="ghost-muted" disabled={!active?.canGoForward} onClick={() => active && api.forwardTab(active.id)}><ArrowRight /></IconButton>
        </Tooltip>
        <Tooltip label="Reload (⇧-click: hard reload)" keys={keysFor('browser.reload')}>
          <IconButton label="Reload" size="sm" variant="ghost-muted" disabled={!page}
            onClick={(e) => { if (!active) return; if (e.shiftKey) cmd({ type: 'hardReload' }); else api.reloadTab(active.id); }}>
            <RotateCw className={cn(active?.isLoading && 'animate-pulse-status')} />
          </IconButton>
        </Tooltip>
        {tag ? (
          <span data-address-tag={tag} title={BROWSER_LOAD.labelHelp[tag]}
            className={cn('shrink-0 rounded-sm px-1.5 py-0.5 text-2xs', tag === 'insecure' ? 'bg-warning-surface text-warning-foreground' : 'bg-hover text-muted-foreground')}>
            {BROWSER_LOAD.labels[tag]}
          </span>
        ) : null}
        <Input ref={addressRef} aria-label="Address" className="w-auto min-w-24 flex-1 basis-40" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Search or enter address"
          onFocus={(e) => e.currentTarget.select()} onContextMenu={(e) => { if (page) { e.preventDefault(); setAddressMenu(true); } }} />
        {addressMenu ? <DropdownMenu label="Address" entries={addressEntries} anchorRef={addressRef} open={addressMenu} onOpenChange={setAddressMenu} /> : null}
        <Tooltip label={OPEN_LINKS.copy.panelOpenButton}>
          <IconButton label={OPEN_LINKS.copy.panelOpenButton} size="sm" variant="ghost-muted" disabled={!page} onClick={() => cmd({ type: 'openIn', app: 'default' })}><ExternalLink /></IconButton>
        </Tooltip>
        {active && active.zoom !== 1 ? (
          <Button size="xs" variant="ghost" aria-label="Reset zoom" onClick={() => cmd({ type: 'zoom', dir: 'reset' })}>{Math.round(active.zoom * 100)}%</Button>
        ) : null}
        <Tooltip label="Device toolbar" keys={keysFor('browser.device')}>
          <IconButton label="Device toolbar" size="sm" variant={active?.device ? 'secondary' : 'ghost-muted'} aria-pressed={!!active?.device} disabled={!active} onClick={toggleDevice}><Smartphone /></IconButton>
        </Tooltip>
        <Tooltip label="Console">
          <Button size="sm" variant={consoleOpen ? 'secondary' : 'ghost-muted'} aria-label={`Console: ${plural(active?.errors ?? 0, 'error')}, ${plural(active?.warnings ?? 0, 'warning')}`} aria-pressed={consoleOpen}
            disabled={!active} onClick={() => setConsoleOpen((o) => !o)} className="gap-1 px-1.5">
            <PanelBottom aria-hidden />
            {active?.errors ? <span data-testid="console-errors" className="rounded-sm bg-error-surface px-1 text-2xs tabular-nums text-error-foreground">{active.errors}</span> : null}
            {active?.warnings ? <span data-testid="console-warnings" className="rounded-sm bg-warning-surface px-1 text-2xs tabular-nums text-warning-foreground">{active.warnings}</span> : null}
          </Button>
        </Tooltip>
        <DropdownMenu label="Developer tools" align="end" entries={[
          { kind: 'item', id: 'dt-bottom', label: 'Docked at the bottom', keys: keysFor('browser.devtools'), checked: active?.devtools === 'bottom', disabled: !page, onSelect: () => cmd({ type: 'devtools', mode: 'bottom' }) },
          { kind: 'item', id: 'dt-window', label: 'In a separate window', checked: active?.devtools === 'detach', disabled: !page, onSelect: () => cmd({ type: 'devtools', mode: 'detach' }) },
          { kind: 'item', id: 'dt-close', label: 'Close developer tools', disabled: !active?.devtools, onSelect: () => cmd({ type: 'devtools', mode: null }) },
        ]} trigger={(p) => <IconButton {...p} label="Developer tools" size="sm" variant={active?.devtools ? 'secondary' : 'ghost-muted'} disabled={!page}><Bug /></IconButton>} />
        <DropdownMenu label="Screenshot" align="end" entries={[
          { kind: 'item', id: 'shot', label: 'Attach visible page to chat', onSelect: () => void attach(false) },
          { kind: 'item', id: 'shot-full', label: 'Attach full page to chat', onSelect: () => void attach(true) },
        ]} trigger={(p) => <IconButton {...p} label="Attach page screenshot to chat" size="sm" variant="ghost-muted" disabled={!page}><Camera /></IconButton>} />
        {onlyTab ? null : (
          <Tooltip label="Pop out to new window" keys={keysFor('view.popOut')}>
            <IconButton label="Pop out browser tab" size="sm" variant="ghost-muted" disabled={!active || !!popped} onClick={popOut}><PictureInPicture2 /></IconButton>
          </Tooltip>
        )}
        <DropdownMenu label="More browser actions" align="end" entries={more}
          trigger={(p) => <IconButton {...p} label="More browser actions" size="sm" variant="ghost-muted" disabled={!active}><Ellipsis /></IconButton>} />
      </form>
      {active?.device ? <BrowserDeviceBar device={active.device} onChange={(d) => cmd({ type: 'device', device: d })} /> : null}
      {findOpen && active && page ? (
        <BrowserFindBar tab={active} focusNonce={findNonce}
          onFind={(text, forward, next) => cmd({ type: 'find', text, forward, next })}
          onClose={() => { setFindOpen(false); cmd({ type: 'stopFind' }); }} />
      ) : null}
      {/* The native view's box always fills the rest of the panel; the start page and the popped-out note sit on it. */}
      <div data-testid="browser-body" className={cn('relative flex min-h-0 flex-1 flex-col', active?.device && 'bg-well')}>
        {/* Keyed by project + tab: a change unmounts the old host, whose cleanup hides the OLD placement (v0.1.6). */}
        {showNative ? <NativeViewHost key={`${projectId}:${active.id}`} place={place} /> : null}
        {!active || !page ? (
          <BrowserStartPage servers={servers} recent={state.recent} onOpen={open} />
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
      {consoleOpen && active ? <BrowserConsoleDrawer tab={active} onClose={() => setConsoleOpen(false)} /> : null}
    </div>
  );
}
