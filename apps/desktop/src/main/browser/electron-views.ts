import { BrowserWindow, WebContentsView, nativeImage, session, type WebContents } from 'electron';
import { ENV_HIDE_WINDOWS, LOCAL_PAGE, VIEW_WINDOW } from '@idx/protocol/config-desktop';
import { ANNOTATE, BROWSER, BROWSER_ATTACH, BROWSER_LOAD, BROWSER_THROTTLE } from '@idx/protocol/config';
import { PANES_DRIVE } from '@idx/protocol/config-panes';
import type { DeviceMode, DevToolsMode, ThrottleId } from '../../shared/bridge';
import type { Rect } from '../windows/bounds';
import type { ViewCallbacks, ViewHandle, ViewHost } from './browser-manager';
import { browserKeyAction } from './browser-keys';
import { presentedFrameAvailable } from './presented-frame';
import { BLANK_PAGE_SCRIPT } from './load-error';
import { isPageNavigationAllowed, isPageOpenableUrl } from './url';
import { join } from 'node:path';
import {
  frameNavigationRefused, installPageProtocol, isCrossFolderNavigation, isLocalPageUrl, loadUrlFor, markCrossFolderLoad, ownerLoadUrlFor, pageNavigationFor, restoredLoadUrlFor,
  shownUrlOf, takeCrossFolderLoad,
} from './page-protocol';
import { PAGE_CLICK_CHANNEL, PAGE_STRIP_CHANNEL } from '../../shared/page-addresses';
import { isRefusedRedirect, localTargetOf } from './page-scheme';

/**
 * IDX-1359 (review finding 4): the pane's preload. It runs in an ISOLATED world (sandbox + contextIsolation: the page's script cannot reach
 * or change it), in every frame (nodeIntegrationInSubFrames only makes preloads run in frames; sandboxed, no frame gets Node), and does
 * something only on an idx-page:// document: it maps file:// addresses a script sets at run time (a frame, image, media, stylesheet or
 * link built from a JSON list) to the router host. Chromium refuses those inside the page, before any main-process hook sees a request
 * (measured for IDX-1357: no webRequest, will-frame-navigate, did-fail-load or protocol handler, file: included, ever sees one), so there is
 * no main-process route; the isolated world is the closest place that cannot be tampered with. It exposes nothing to the page.
 */
const PAGE_PRELOAD = join(import.meta.dirname, '../preload/page-addresses.cjs');

interface Native { page: WebContentsView; devtools: WebContentsView | null; devtoolsWindow: BrowserWindow | null }
const nativeViews = new WeakMap<ViewHandle, Native>();
const livePages = new Map<WebContents, WebContentsView>();
/** Dev live checks: each page's URL, real zoom factor, whether a CDP session is attached, and its native bounds (window DIP). */
export function debugPages(): Array<{ url: string; zoom: number; debugger: boolean; bounds: Rect }> {
  return [...livePages].filter(([w]) => !w.isDestroyed()).map(([w, v]) => ({ url: shownUrlOf(w.getURL()), zoom: w.getZoomFactor(), debugger: w.debugger.isAttached(), bounds: v.getBounds() }));
}
/** IDX-556: a frozen still of a view as drawn now (JPEG keeps the IPC small; at screen resolution it reads as the page). */
/** A hidden owner has no presented frame. capturePage waits on one and never returns; callers use CDP instead. */
function ownerPresents(wc: WebContents): boolean {
  return BrowserWindow.getAllWindows().some((w) => {
    if (w.isDestroyed() || !w.isVisible()) return false;
    if (w.webContents === wc) return true;
    return (w.contentView.children ?? []).some((child) => child instanceof WebContentsView && child.webContents === wc);
  });
}

async function still(wc: WebContents): Promise<string> {
  if (!presentedFrameAvailable(ownerPresents(wc))) return '';
  const img = await wc.capturePage();
  return img.isEmpty() ? '' : `data:image/jpeg;base64,${img.toJPEG(BROWSER.snapshotJpegQuality).toString('base64')}`;
}
const hardenedPartitions = new Set<string>();
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen']);

function hardenPartition(partition: string): void {
  if (hardenedPartitions.has(partition)) return; // Electron allows one handler per session
  hardenedPartitions.add(partition);
  const s = session.fromPartition(partition);
  s.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  installPageProtocol(s); // IDX-1333: local HTML pages load from their own folder only, never as file://
}

/** CDP over `webContents.debugger` (device emulation, throttling, full-page capture). Attached on first use. */
function cdp(wc: WebContents) {
  const ensure = (): boolean => {
    if (wc.isDestroyed()) return false;
    if (!wc.debugger.isAttached()) {
      try { wc.debugger.attach('1.3'); } catch { return false; }
    }
    return true;
  };
  return {
    send: async (method: string, params?: unknown): Promise<unknown> => (ensure() ? wc.debugger.sendCommand(method, params) : undefined),
    attached: () => !wc.isDestroyed() && wc.debugger.isAttached(),
    /** With nothing emulated the session goes: an attached emulation session pins the layout (page zoom stops working). */
    detach: () => { if (!wc.isDestroyed() && wc.debugger.isAttached()) { try { wc.debugger.detach(); } catch { /* already gone */ } } },
  };
}

/** The UA family follows the preset a device started from ('custom-android' keeps Android). */
const uaFor = (d: DeviceMode): string =>
  d.id.includes('android') ? BROWSER.userAgent.android : d.id.includes('ipad') ? BROWSER.userAgent.ipad : BROWSER.userAgent.ios;

export function createElectronView(partition: string, cb: ViewCallbacks, opts: { pdf?: boolean } = {}): ViewHandle {
  hardenPartition(partition);
  const page = new WebContentsView({
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, preload: PAGE_PRELOAD, nodeIntegrationInSubFrames: true,
      ...(opts.pdf ? { plugins: true } : {}) }, // Chromium's own PDF viewer is the one plugin there is
  });
  const native: Native = { page, devtools: null, devtoolsWindow: null };
  const wc = page.webContents;
  const debug = cdp(wc);
  livePages.set(wc, page);
  wc.once('destroyed', () => livePages.delete(wc));
  let device: DeviceMode | null = null;
  let throttle: ThrottleId = 'none';
  let zoom = 1;
  const fail = (): void => cb.onChange();

  // IDX-1333: a local page loads as idx-page://; the tab (address bar, history, reports) keeps its file:// address.
  wc.on('did-navigate', (_e, url) => { cb.onNavigated(shownUrlOf(url)); cb.onChange(); });
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => { if (isMainFrame) cb.onNavigated(shownUrlOf(url)); cb.onChange(); });
  wc.on('page-title-updated', () => cb.onChange());
  wc.on('did-start-loading', () => cb.onChange());
  wc.on('did-stop-loading', () => cb.onChange());
  // Ticket 1863: without this a dead page is a blank panel. A clean exit is not a crash.
  wc.on('render-process-gone', (_e, details) => { if (details.reason !== 'clean-exit') cb.onCrashed(); });
  // A failed load can still "finish" (Chromium commits an error page): that page is the failure, never judged empty.
  let failedLoad = false;
  wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (isMainFrame) { if (!BROWSER_LOAD.ignoredCodes.includes(code)) failedLoad = true; cb.onLoadFailed(code, description, shownUrlOf(url)); }
    cb.onChange();
  });
  // Ticket 524: a new main-frame navigation clears the last failure; a page that finishes loading with nothing on it is reported.
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument && !/^chrome-error:/i.test(e.url)) { failedLoad = false; cb.onLoadStart(); } });
  let blankTimer: ReturnType<typeof setTimeout> | null = null;
  const stopBlankCheck = (): void => { if (blankTimer) { clearTimeout(blankTimer); blankTimer = null; } };
  wc.on('did-start-loading', stopBlankCheck);
  wc.on('did-finish-load', () => {
    stopBlankCheck();
    const url = wc.getURL();
    if (failedLoad || !/^(https?|file|idx-page):/i.test(url)) return;
    blankTimer = setTimeout(() => {
      blankTimer = null;
      if (wc.isDestroyed() || wc.isLoading() || wc.getURL() !== url) return;
      // Run the probe now. requestAnimationFrame never fires on a page that is not painting, so a blank
      // page would never be reported. The script itself forces layout (offsetHeight before innerText), so
      // text that is already there is not judged empty. Anything but true clears a blank latched too early.
      void wc.executeJavaScriptInIsolatedWorld(BROWSER_LOAD.blankWorldId, [{ code: BLANK_PAGE_SCRIPT }])
        .then((blank: unknown) => {
          if (wc.isDestroyed() || wc.getURL() !== url) return;
          if (blank === true) { if (!wc.isLoading()) cb.onBlank(url); return; }
          cb.onNotBlank?.(url);
        })
        .catch((err: unknown) => { console.error('blank check failed', String(err)); });
    }, BROWSER_LOAD.blankCheckDelayMs);
  });
  wc.once('destroyed', stopBlankCheck);
  // Zoom is per tab, not per origin (Chrome's default is per origin; a testing browser wants it to stay put).
  wc.on('did-finish-load', () => { if (wc.getZoomFactor() !== zoom) wc.setZoomFactor(zoom); });
  wc.on('console-message', (e) => {
    const lvl = e.level;
    if (lvl !== 'error' && lvl !== 'warning' && lvl !== 'info' && lvl !== 'debug') return;
    cb.onConsole({ level: lvl, message: String(e.message).slice(0, BROWSER.consoleMessageMaxChars), source: e.sourceId, line: e.lineNumber, at: Date.now() });
  });
  wc.on('page-favicon-updated', (_e, favicons) => {
    const url = favicons.find((u) => /^(https?|data):/i.test(u));
    if (!url) { cb.onFavicon(null); return; }
    if (url.startsWith('data:')) { cb.onFavicon(url.length <= BROWSER.faviconMaxBytes ? url : null); return; }
    void wc.session.fetch(url).then(async (r) => {
      if (!r.ok) return cb.onFavicon(null);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > BROWSER.faviconMaxBytes) return cb.onFavicon(null);
      const type = (r.headers.get('content-type') ?? 'image/x-icon').split(';')[0]!.trim();
      if (!/^image\//.test(type)) return cb.onFavicon(null);
      cb.onFavicon(`data:${type};base64,${buf.toString('base64')}`);
    }).catch(() => cb.onFavicon(null));
  });
  wc.on('found-in-page', (_e, r) => { cb.onFound({ active: r.activeMatchOrdinal, matches: r.matches }); });
  wc.on('before-input-event', (event, input) => {
    const action = browserKeyAction(input);
    if (!action) return;
    event.preventDefault(); // neither the page nor the app menu (⌘F would open the transcript's find) gets it
    cb.onKey(action);
  });
  // Closed for real only if no DevTools are open a tick later: switching docked ↔ window closes the old ones first
  // (and tearing down the docked view fires its own close), which is not the user closing DevTools.
  let switchedAt = 0;
  wc.on('devtools-closed', () => { if (Date.now() - switchedAt > BROWSER.devtoolsSwitchGraceMs) cb.onDevToolsClosed(); });
  // IDX-1359 (review finding 2): a redirect into idx-page:// is refused unless the URL it redirects from is idx-page:// itself (the scheme's
  // own redirect to a file's folder), for the main frame and every frame. The session refuses the same request too (page-protocol).
  const navAt = new Map<number | string, string>();
  const frameKey = (f: { frameTreeNodeId: number } | null | undefined, main: boolean): number | string => {
    try { return f?.frameTreeNodeId ?? (main ? 'main' : 'sub'); } catch { return main ? 'main' : 'sub'; } // a disposed frame throws
  };
  wc.on('did-start-navigation', (e) => { if (!e.isSameDocument) navAt.set(frameKey(e.frame, e.isMainFrame), e.url); });
  wc.on('will-redirect', (e) => {
    const k = frameKey(e.frame, e.isMainFrame);
    if (isRefusedRedirect(navAt.get(k), e.url)) { e.preventDefault(); return; }
    navAt.set(k, e.url);
  });
  // IDX-1360 (L2-1): real link clicks the pane preload saw (Electron's will-navigate says nothing about a gesture). Kept a moment, used once.
  const clicks: Array<{ url: string; at: number }> = [];
  wc.ipc.on(PAGE_CLICK_CHANNEL, (e, url: unknown) => {
    let fromLocal = false;
    try { fromLocal = isLocalPageUrl(e.senderFrame?.url ?? '') || /^about:/.test(e.senderFrame?.url ?? ''); } catch { /* frame gone */ }
    if (!fromLocal || typeof url !== 'string' || url.length > LOCAL_PAGE.clickUrlMaxChars) return;
    clicks.push({ url, at: Date.now() });
    if (clicks.length > LOCAL_PAGE.clickKeep) clicks.shift();
  });
  const takeClick = (url: string): boolean => {
    const now = Date.now();
    const i = clicks.findIndex((c) => c.url === url && now - c.at <= LOCAL_PAGE.clickValidMs);
    if (i === -1) return false;
    clicks.splice(i, 1);
    return true;
  };
  /** The click message and the navigation travel apart: wait a little for one that has not arrived yet. */
  const clickedFor = async (url: string): Promise<boolean> => {
    for (let waited = 0; ; waited += LOCAL_PAGE.clickPollMs) {
      if (takeClick(url)) return true;
      if (waited >= LOCAL_PAGE.clickWaitMs) return false;
      await new Promise((r) => setTimeout(r, LOCAL_PAGE.clickPollMs));
    }
  };
  wc.on('will-navigate', (event) => {
    const from = wc.getURL();
    // IDX-1360 (L2-1): a local page moving the tab to ANOTHER folder's page. Refused without a real click on a link to that address;
    // with one, the view loads it itself, its query and hash kept only inside the same top-level tree. Refused, the tab stays put
    // (nothing commits, so the address keeps showing the page's file://, L2-5). Its own folder's pages are unchanged.
    if (event.isMainFrame && isCrossFolderNavigation(from, event.url)) {
      event.preventDefault();
      const to = event.url;
      void clickedFor(to)
        .then((clicked) => pageNavigationFor(from, to, clicked))
        .then((r) => { if (r !== 'refuse' && r !== 'same' && !wc.isDestroyed() && wc.getURL() === from) { markCrossFolderLoad(wc.id, r); wc.loadURL(r).catch(fail); } })
        .catch(fail);
      return;
    }
    // A local page's own links (relative, same scheme) stay in the scheme; nothing else may navigate into it.
    if (isLocalPageUrl(event.url)) { if (!isLocalPageUrl(from)) event.preventDefault(); return; }
    if (!isPageNavigationAllowed(shownUrlOf(from), event.url)) { event.preventDefault(); return; }
    // IDX-1333: a link to another local page loads it through the scheme too (scoped to that page's folder), never as file://.
    const via = loadUrlFor(event.url);
    if (via !== event.url) { event.preventDefault(); wc.loadURL(via).catch(fail); }
  });
  // IDX-1360 (the rule; L3-1): a frame is judged from the page that holds it and the page that asked. Another folder's page never gets a
  // query or hash a page chose (this hook cannot rewrite one, so such a load is refused), and the embed rule applies from the holder.
  wc.on('will-frame-navigate', (e) => {
    if (e.isMainFrame) return;
    let parentUrl: string | null = null;
    let initiatorUrl: string | null = null;
    try { parentUrl = e.frame?.parent?.url ?? null; } catch { /* frame gone */ }
    try { initiatorUrl = e.initiator?.url ?? null; } catch { /* frame gone */ }
    if (frameNavigationRefused(parentUrl, initiatorUrl, e.url)) e.preventDefault();
  });
  // IDX-1360 (the rule; L3-3): each local document's preload asks, before the page's own script, whether a page of another folder caused
  // this load; if so it drops the address's query and hash and clears window.name.
  wc.ipc.on(PAGE_STRIP_CHANNEL, (e, url: unknown) => {
    let local = false;
    try { local = isLocalPageUrl(e.senderFrame?.url ?? ''); } catch { /* frame gone */ }
    e.returnValue = local && typeof url === 'string' && url.length <= LOCAL_PAGE.clickUrlMaxChars && takeCrossFolderLoad(wc.id, url);
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (isPageOpenableUrl(url)) cb.onOpenUrl(url);
    // IDX-1360: a real click on a target=_blank link to a local page (the design explorer's "open ↗") opens it in this tab, under the
    // same rules as a clicked link (another folder: query and hash only inside the same tree). Without a real click nothing opens.
    else if (isLocalPageUrl(wc.getURL()) && localTargetOf(url) !== null) {
      const from = wc.getURL();
      void clickedFor(url)
        .then((clicked) => (clicked ? pageNavigationFor(from, url, true) : 'refuse'))
        .then((r) => {
          if (r === 'refuse' || wc.isDestroyed() || wc.getURL() !== from) return;
          if (r !== 'same') markCrossFolderLoad(wc.id, r);
          wc.loadURL(r === 'same' ? loadUrlFor(url) : r).catch(fail);
        })
        .catch(fail);
    }
    return { action: 'deny' };
  });

  let lastScale = 1;
  let deviceKey = '';
  /** One CDP step: a failure is logged into the tab's change, never aborts the steps after it. */
  const step = async (method: string, params?: unknown): Promise<void> => { try { await debug.send(method, params); } catch { /* next step still runs */ } };
  const applyDevice = async (scale: number): Promise<void> => {
    lastScale = scale;
    if (!device) {
      if (!debug.attached()) return;
      await step('Emulation.clearDeviceMetricsOverride');
      await step('Emulation.setTouchEmulationEnabled', { enabled: false });
      await step('Emulation.setEmitTouchEventsForMouse', { enabled: false });
      if (!wc.isDestroyed()) wc.setUserAgent(wc.session.getUserAgent());
      // Nothing emulated: drop the session (an emulation session left attached stops page zoom from re-laying out).
      if (throttle === 'none') debug.detach();
      if (!wc.isDestroyed()) wc.setZoomFactor(zoom);
      return;
    }
    const d = device;
    // Page zoom in device mode, as browser zoom does it: fewer CSS px across, more device px per CSS px.
    const w = Math.round(d.width / zoom);
    const h = Math.round(d.height / zoom);
    await step('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: d.dpr * zoom, mobile: d.mobile, scale: scale * zoom,
      screenWidth: w, screenHeight: h,
      screenOrientation: d.rotated ? { type: 'landscapePrimary', angle: BROWSER.landscapeAngle } : { type: 'portraitPrimary', angle: 0 },
    });
    await step('Emulation.setTouchEmulationEnabled', { enabled: d.touch, maxTouchPoints: d.touch ? BROWSER.maxTouchPoints : 1 });
    await step('Emulation.setEmitTouchEventsForMouse', { enabled: d.touch, configuration: d.mobile ? 'mobile' : 'desktop' });
    if (!wc.isDestroyed()) wc.setUserAgent(d.mobile ? uaFor(d) : wc.session.getUserAgent());
  };
  // A navigation can reset emulation state: re-apply the device after every load.
  wc.on('did-finish-load', () => { if (device) void applyDevice(lastScale); });

  const handle: ViewHandle = {
    // IDX-1360 (L3-4): a restored tab a page navigated to loads as the page left it, never as the owner's own load: no query or hash, and
    // its folder does not become one the owner opened (rule b).
    load: (url, opts) => {
      if (opts?.byPage) { const via = restoredLoadUrlFor(url); markCrossFolderLoad(wc.id, via); wc.loadURL(via).catch(fail); return; }
      wc.loadURL(ownerLoadUrlFor(url)).catch(fail);
    },
    url: () => shownUrlOf(wc.getURL()),
    title: () => wc.getTitle(),
    loading: () => wc.isLoading(),
    canGoBack: () => wc.navigationHistory.canGoBack(),
    canGoForward: () => wc.navigationHistory.canGoForward(),
    goBack: () => wc.navigationHistory.goBack(),
    goForward: () => wc.navigationHistory.goForward(),
    reload: () => wc.reload(),
    hardReload: () => wc.reloadIgnoringCache(),
    stop: () => wc.stop(),
    // IDX-559: read in the isolated world, so a page that replaces window.getSelection cannot change what is attached.
    selection: async () => {
      const r: unknown = await wc.executeJavaScriptInIsolatedWorld(BROWSER_LOAD.blankWorldId, [{ code: 'String(window.getSelection() || "")' }]);
      return typeof r === 'string' ? r.slice(0, BROWSER_ATTACH.selectionChars * 2) : '';
    },
    // IDX-516: the Annotate script lives in its own isolated world (shares the DOM, not the page's variables).
    annotate: async (code) => String(await wc.executeJavaScriptInIsolatedWorld(ANNOTATE.worldId, [{ code }])),
    run: async (code) => String(await wc.executeJavaScriptInIsolatedWorld(PANES_DRIVE.worldId, [{ code }])),
    captureRect: async (v) => {
      const full = nativeImage.createFromBuffer(await handle.capture());
      const size = full.getSize();
      const k = v.vw > 0 ? size.width / v.vw : 1; // image pixels per CSS px (device pixel ratio, page zoom and device mode all fold in)
      const pad = ANNOTATE.limits.cropPadPx;
      const x = Math.max(0, Math.floor((v.x - pad) * k)), y = Math.max(0, Math.floor((v.y - pad) * k));
      const w = Math.min(size.width - x, Math.ceil((v.w + 2 * pad) * k)), h = Math.min(size.height - y, Math.ceil((v.h + 2 * pad) * k));
      if (w <= 0 || h <= 0) throw new Error('nothing to crop');
      let img = full.crop({ x, y, width: w, height: h });
      const longest = Math.max(w, h);
      if (longest > ANNOTATE.limits.cropMaxPx) img = img.resize({ width: Math.round((w * ANNOTATE.limits.cropMaxPx) / longest), quality: 'good' });
      return img.toPNG();
    },
    setBounds: (r: Rect, dt: Rect | null) => {
      page.setBounds(r);
      if (native.devtools && dt) native.devtools.setBounds(dt);
    },
    capture: async () => {
      // Device mode: the page at the device's own resolution (the panel shows it scaled down to fit).
      if (device) {
        const shot = await debug.send('Page.captureScreenshot', { format: 'png' }) as { data: string } | undefined;
        if (shot?.data) return Buffer.from(shot.data, 'base64');
      }
      if (presentedFrameAvailable(ownerPresents(wc))) {
        const img = await wc.capturePage();
        if (!img.isEmpty()) return img.toPNG();
      }
      // Hidden or not yet presented: CDP renders a frame (same fallback as snapshot).
      const wasAttached = debug.attached();
      const shot = await debug.send('Page.captureScreenshot', { format: 'png' }) as { data?: string } | undefined;
      if (!wasAttached && throttle === 'none') debug.detach();
      if (!shot?.data) throw new Error('capture failed');
      return Buffer.from(shot.data, 'base64');
    },
    snapshot: async () => {
      const dt = native.devtools && !native.devtools.webContents.isDestroyed() ? native.devtools.webContents : null;
      // Device emulation does not present a frame capturePage can copy, and capturePage then never returns
      // (the overlay stays blank). CDP renders one. The box is still the centred page (IDX-1139).
      if (device) {
        const wasAttached = debug.attached();
        const shot = await debug.send('Page.captureScreenshot', { format: 'jpeg', quality: BROWSER.snapshotJpegQuality }).catch(() => undefined) as { data?: string } | undefined;
        if (!wasAttached && throttle === 'none') debug.detach();
        const d = dt ? await still(dt).catch(() => '') : '';
        return { page: shot?.data ? `data:image/jpeg;base64,${shot.data}` : '', devtools: d || null };
      }
      const [p, d] = await Promise.all([still(wc).catch(() => ''), dt ? still(dt).catch(() => '') : Promise.resolve('')]);
      if (p) return { page: p, devtools: d || null };
      // No presented frame to copy (window hidden or fully covered: "display surface not available"): Chromium renders one for CDP.
      const wasAttached = debug.attached();
      const shot = await debug.send('Page.captureScreenshot', { format: 'jpeg', quality: BROWSER.snapshotJpegQuality }).catch(() => undefined) as { data?: string } | undefined;
      if (!wasAttached && !device && throttle === 'none') debug.detach(); // nothing emulated: leave no session behind (page zoom)
      return { page: shot?.data ? `data:image/jpeg;base64,${shot.data}` : '', devtools: d || null };
    },
    captureFull: async () => {
      const m = await debug.send('Page.getLayoutMetrics') as { cssContentSize?: { width: number; height: number } } | undefined;
      const w = Math.ceil(m?.cssContentSize?.width ?? 0);
      const h = Math.min(Math.ceil(m?.cssContentSize?.height ?? 0), BROWSER.fullPageMaxHeight);
      if (w <= 0 || h <= 0) return (await wc.capturePage()).toPNG();
      const shot = await debug.send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 },
      }) as { data: string } | undefined;
      if (!shot?.data) throw new Error('full-page capture failed');
      return Buffer.from(shot.data, 'base64');
    },
    setZoom: (f) => {
      zoom = f;
      if (wc.isDestroyed()) return;
      wc.setZoomFactor(f);
      // Under device emulation the zoom only lays out again once the metrics are re-sent.
      if (device) void applyDevice(lastScale);
    },
    find: (text, forward, next) => { if (text) wc.findInPage(text, { forward, findNext: !next }); },
    stopFind: () => { if (!wc.isDestroyed()) wc.stopFindInPage('clearSelection'); },
    setDevice: (d, scale) => {
      const key = d ? `${d.width}x${d.height}@${d.dpr}${d.mobile ? 'm' : ''}${d.touch ? 't' : ''}` : '';
      const changed = key !== deviceKey;
      deviceKey = key;
      device = d;
      // A new device mode reloads the page once it is applied (like Chrome's device mode): the mobile user agent and
      // touch only take effect on load, and leaving mobile emulation otherwise leaves the page stuck at its old
      // layout (page zoom then stops re-laying out). A fit-only change (panel resized) never reloads.
      const reload = changed && /^https?:/i.test(wc.getURL()) && !wc.isLoading();
      void applyDevice(scale).then(() => { if (reload && !wc.isDestroyed()) wc.reload(); }).catch(fail);
    },
    setThrottle: (id) => {
      throttle = id;
      const p = BROWSER_THROTTLE.find((x) => x.id === id) ?? BROWSER_THROTTLE[0];
      if (id === 'none' && !debug.attached()) return;
      void debug.send('Network.enable')
        .then(() => debug.send('Network.emulateNetworkConditions', {
          offline: p.offline, latency: p.latency, downloadThroughput: p.down, uploadThroughput: p.up,
        }))
        .then(() => { if (id === 'none' && !device) debug.detach(); })
        .catch(fail);
    },
    setDevTools: (mode: DevToolsMode | null) => {
      if (wc.isDestroyed()) return;
      switchedAt = Date.now();
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      if (native.devtools) { native.devtools.webContents.close(); native.devtools = null; }
      if (native.devtoolsWindow) { const w = native.devtoolsWindow; native.devtoolsWindow = null; if (!w.isDestroyed()) w.destroy(); }
      // Both modes host DevTools in a WebContents we own (Electron's own modes are for a window's page, and once a
      // page's DevTools were bound to a custom host they cannot fall back to Electron's window): docked = a view under
      // the page, window = our own window.
      if (mode === 'bottom') {
        native.devtools = new WebContentsView();
        wc.setDevToolsWebContents(native.devtools.webContents);
        wc.openDevTools({ mode: 'detach', activate: false });
      } else if (mode === 'detach') {
        const w = new BrowserWindow({
          ...VIEW_WINDOW.defaultSize, title: `DevTools — ${wc.getTitle() || wc.getURL()}`,
          show: process.env[ENV_HIDE_WINDOWS] !== '1',
        });
        native.devtoolsWindow = w;
        // The user closing the window closes DevTools (reported once DevTools are really gone).
        w.on('closed', () => {
          if (native.devtoolsWindow !== w) return; // we closed it ourselves (switch / close)
          native.devtoolsWindow = null;
          if (!wc.isDestroyed() && wc.isDevToolsOpened()) wc.closeDevTools();
          cb.onDevToolsClosed();
        });
        wc.setDevToolsWebContents(w.webContents);
        wc.openDevTools({ mode: 'detach' });
      }
    },
    destroy: () => {
      if (native.devtools && !native.devtools.webContents.isDestroyed()) native.devtools.webContents.close();
      if (native.devtoolsWindow && !native.devtoolsWindow.isDestroyed()) native.devtoolsWindow.destroy();
      if (!wc.isDestroyed()) wc.close();
    },
  };
  nativeViews.set(handle, native);
  return handle;
}

export function windowViewHost(win: BrowserWindow): ViewHost {
  return {
    attach: (h) => {
      const n = nativeViews.get(h);
      if (!n || win.isDestroyed()) return;
      win.contentView.addChildView(n.page);
      if (n.devtools) win.contentView.addChildView(n.devtools);
    },
    detach: (h) => {
      const n = nativeViews.get(h);
      if (!n || win.isDestroyed()) return;
      win.contentView.removeChildView(n.page);
      if (n.devtools) win.contentView.removeChildView(n.devtools);
    },
    contentSize: () => { const b = win.getContentBounds(); return { width: b.width, height: b.height }; },
    zoomFactor: () => win.webContents.getZoomFactor(),
  };
}
