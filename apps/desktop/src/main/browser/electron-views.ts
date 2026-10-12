import { WebContentsView, session, type BrowserWindow, type WebContents } from 'electron';
import { BROWSER, BROWSER_THROTTLE } from '@idx/protocol/config';
import type { DeviceMode, DevToolsMode, ThrottleId } from '../../shared/bridge';
import type { Rect } from '../windows/bounds';
import type { ViewCallbacks, ViewHandle, ViewHost } from './browser-manager';
import { browserKeyAction } from './browser-keys';
import { isPageNavigationAllowed, isPageOpenableUrl } from './url';

interface Native { page: WebContentsView; devtools: WebContentsView | null }
const nativeViews = new WeakMap<ViewHandle, Native>();
const hardenedPartitions = new Set<string>();
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen']);

function hardenPartition(partition: string): void {
  if (hardenedPartitions.has(partition)) return; // Electron allows one handler per session
  hardenedPartitions.add(partition);
  session.fromPartition(partition).setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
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
  };
}

const uaFor = (d: DeviceMode): string =>
  d.id.startsWith('android') ? BROWSER.userAgent.android : d.id.startsWith('ipad') ? BROWSER.userAgent.ipad : BROWSER.userAgent.ios;

export function createElectronView(partition: string, cb: ViewCallbacks): ViewHandle {
  hardenPartition(partition);
  const page = new WebContentsView({
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const native: Native = { page, devtools: null };
  const wc = page.webContents;
  const debug = cdp(wc);
  let device: DeviceMode | null = null;
  let throttle: ThrottleId = 'none';
  let zoom = 1;
  const fail = (): void => cb.onChange();

  wc.on('did-navigate', (_e, url) => { cb.onNavigated(url); cb.onChange(); });
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => { if (isMainFrame) cb.onNavigated(url); cb.onChange(); });
  wc.on('page-title-updated', () => cb.onChange());
  wc.on('did-start-loading', () => cb.onChange());
  wc.on('did-stop-loading', () => cb.onChange());
  wc.on('did-fail-load', () => cb.onChange());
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
  wc.on('devtools-closed', () => cb.onDevToolsClosed());
  wc.on('will-navigate', (event) => { if (!isPageNavigationAllowed(wc.getURL(), event.url)) event.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => {
    if (isPageOpenableUrl(url)) cb.onOpenUrl(url);
    return { action: 'deny' };
  });

  const applyDevice = async (scale: number): Promise<void> => {
    if (!device) {
      if (!debug.attached()) return;
      await debug.send('Emulation.clearDeviceMetricsOverride');
      await debug.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await debug.send('Emulation.setEmitTouchEventsForMouse', { enabled: false });
      await debug.send('Emulation.setUserAgentOverride', { userAgent: '' });
      return;
    }
    const d = device;
    await debug.send('Emulation.setDeviceMetricsOverride', {
      width: d.width, height: d.height, deviceScaleFactor: d.dpr, mobile: d.mobile, scale,
      screenWidth: d.width, screenHeight: d.height,
      screenOrientation: d.rotated ? { type: 'landscapePrimary', angle: BROWSER.landscapeAngle } : { type: 'portraitPrimary', angle: 0 },
    });
    await debug.send('Emulation.setTouchEmulationEnabled', { enabled: d.touch, maxTouchPoints: d.touch ? 5 : 1 });
    await debug.send('Emulation.setEmitTouchEventsForMouse', { enabled: d.touch, configuration: d.mobile ? 'mobile' : 'desktop' });
    await debug.send('Emulation.setUserAgentOverride', { userAgent: d.mobile ? uaFor(d) : '' });
  };

  const handle: ViewHandle = {
    load: (url) => { wc.loadURL(url).catch(fail); },
    url: () => wc.getURL(),
    title: () => wc.getTitle(),
    loading: () => wc.isLoading(),
    canGoBack: () => wc.navigationHistory.canGoBack(),
    canGoForward: () => wc.navigationHistory.canGoForward(),
    goBack: () => wc.navigationHistory.goBack(),
    goForward: () => wc.navigationHistory.goForward(),
    reload: () => wc.reload(),
    hardReload: () => wc.reloadIgnoringCache(),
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
      return (await wc.capturePage()).toPNG();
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
    setZoom: (f) => { zoom = f; if (!wc.isDestroyed()) wc.setZoomFactor(f); },
    find: (text, forward, next) => { if (text) wc.findInPage(text, { forward, findNext: !next }); },
    stopFind: () => { if (!wc.isDestroyed()) wc.stopFindInPage('clearSelection'); },
    setDevice: (d, scale) => {
      device = d;
      void applyDevice(scale).catch(fail);
    },
    setThrottle: (id) => {
      throttle = id;
      const p = BROWSER_THROTTLE.find((x) => x.id === id) ?? BROWSER_THROTTLE[0];
      if (id === 'none' && !debug.attached()) return;
      void debug.send('Network.enable')
        .then(() => debug.send('Network.emulateNetworkConditions', {
          offline: p.offline, latency: p.latency, downloadThroughput: p.down, uploadThroughput: p.up,
        }))
        .catch(fail);
    },
    setDevTools: (mode: DevToolsMode | null) => {
      if (wc.isDestroyed()) return;
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      if (native.devtools) { native.devtools.webContents.close(); native.devtools = null; }
      if (mode === 'bottom') {
        // Docked DevTools of a WebContentsView: a second view hosts them (Electron's docked modes are for a window's own page).
        native.devtools = new WebContentsView();
        wc.setDevToolsWebContents(native.devtools.webContents);
        wc.openDevTools({ mode: 'detach', activate: false });
      } else if (mode === 'detach') {
        wc.openDevTools({ mode: 'detach', title: wc.getTitle() || wc.getURL() });
      }
    },
    destroy: () => {
      if (native.devtools && !native.devtools.webContents.isDestroyed()) native.devtools.webContents.close();
      if (!wc.isDestroyed()) wc.close();
    },
  };
  void throttle;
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
