import { WebContentsView, session, type BrowserWindow } from 'electron';
import type { ViewCallbacks, ViewHandle, ViewHost } from './browser-manager';
import { isPageNavigationAllowed, isPageOpenableUrl } from './url';

const nativeViews = new WeakMap<ViewHandle, WebContentsView>();
const hardenedPartitions = new Set<string>();
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen']);

function hardenPartition(partition: string): void {
  if (hardenedPartitions.has(partition)) return; // Electron allows one handler per session
  hardenedPartitions.add(partition);
  session.fromPartition(partition).setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
}

export function createElectronView(partition: string, cb: ViewCallbacks): ViewHandle {
  hardenPartition(partition);
  const view = new WebContentsView({
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const wc = view.webContents;
  wc.on('did-navigate', () => cb.onChange());
  wc.on('did-navigate-in-page', () => cb.onChange());
  wc.on('page-title-updated', () => cb.onChange());
  wc.on('did-start-loading', () => cb.onChange());
  wc.on('did-stop-loading', () => cb.onChange());
  wc.on('did-fail-load', () => cb.onChange());
  wc.on('will-navigate', (event) => { if (!isPageNavigationAllowed(wc.getURL(), event.url)) event.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => {
    if (isPageOpenableUrl(url)) cb.onOpenUrl(url);
    return { action: 'deny' };
  });
  const handle: ViewHandle = {
    load: (url) => { wc.loadURL(url).catch(() => cb.onChange()); },
    url: () => wc.getURL(),
    title: () => wc.getTitle(),
    loading: () => wc.isLoading(),
    canGoBack: () => wc.navigationHistory.canGoBack(),
    canGoForward: () => wc.navigationHistory.canGoForward(),
    goBack: () => wc.navigationHistory.goBack(),
    goForward: () => wc.navigationHistory.goForward(),
    reload: () => wc.reload(),
    setBounds: (r) => view.setBounds(r),
    capture: async () => (await wc.capturePage()).toPNG(),
    destroy: () => { if (!wc.isDestroyed()) wc.close(); },
  };
  nativeViews.set(handle, view);
  return handle;
}

export function windowViewHost(win: BrowserWindow): ViewHost {
  return {
    attach: (h) => { const v = nativeViews.get(h); if (v && !win.isDestroyed()) win.contentView.addChildView(v); },
    detach: (h) => { const v = nativeViews.get(h); if (v && !win.isDestroyed()) win.contentView.removeChildView(v); },
    contentSize: () => { const b = win.getContentBounds(); return { width: b.width, height: b.height }; },
    zoomFactor: () => win.webContents.getZoomFactor(),
  };
}
