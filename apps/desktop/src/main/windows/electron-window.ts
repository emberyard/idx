import { BrowserWindow, screen, shell } from 'electron';
import { isSafeExternalUrl } from '../browser/url';
import { isTrustedRendererUrl } from '../ipc/trusted';
import type { RendererEntry } from '../paths';
import type { WindowFactory, WindowHandle } from './window-manager';
import { buildWindowOptions } from './window-options';
import { IPC } from '../../shared/ipc';
import { placeWindowButtons, windowButtonsShown } from './window-buttons';
import { finalTitles } from './window-title';
import { installMediaPermission } from './media-permission';

export function createElectronWindowFactory(o: {
  preloadPath: string;
  renderer: RendererEntry;
  background: () => string;
  /** IDX-52: native title before the page sets its own. */
  title?: string;
  /** IDX-7 scratch instances (dev only): windows are never shown; CDP drives and captures them. */
  hidden?: boolean;
}): WindowFactory & { browserWindow(windowId: string): BrowserWindow | undefined } {
  const wins = new Map<string, BrowserWindow>();
  // IDX-159: the page's own title per window; the native title is the deduped, cut version (window-title.ts).
  const pageTitles = new Map<string, string>();
  const retitle = (): void => {
    const titles = finalTitles([...pageTitles].filter(([id]) => wins.has(id)).map(([id, title]) => ({ id, title })));
    for (const [id, t] of titles) { const w = wins.get(id); if (w && !w.isDestroyed() && w.getTitle() !== t) w.setTitle(t); }
  };
  return {
    create(windowId, bounds, kind) {
      const opts = buildWindowOptions({ bounds, preloadPath: o.preloadPath, windowId, backgroundColor: o.background(), ...(o.title === undefined ? {} : { title: o.title }), ...(kind === 'view' ? { kind } : {}) });
      // A hidden window must still lay out and paint at its real size (CDP captures it).
      if (o.hidden) opts.webPreferences = { ...opts.webPreferences, backgroundThrottling: false };
      if (o.hidden) opts.paintWhenInitiallyHidden = true;
      const win = new BrowserWindow(opts);
      wins.set(windowId, win);
      // IDX-1259: the page learns when the native window buttons come and go (native full screen only; zoomed and tiled windows keep them).
      const buttonsChanged = (full: boolean): void => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(IPC.windowButtonsChanged, windowButtonsShown(process.platform, full)); };
      win.on('enter-full-screen', () => buttonsChanged(true));
      // Ticket 1576: leaving full screen gives the buttons back at the system spot; put them on the row's centre line again.
      win.on('leave-full-screen', () => { buttonsChanged(false); placeWindowButtons(process.platform, win); });
      win.once('ready-to-show', () => placeWindowButtons(process.platform, win));
      win.on('closed', () => { wins.delete(windowId); pageTitles.delete(windowId); retitle(); });
      const wc = win.webContents;
      // IDX-1268: the microphone for dictation, audio only, for the app's own page.
      installMediaPermission(wc.session, o.renderer);
      wc.on('page-title-updated', (event, title) => { event.preventDefault(); pageTitles.set(windowId, title); retitle(); });
      wc.on('will-navigate', (event) => {
        if (isTrustedRendererUrl(event.url, o.renderer)) return;
        event.preventDefault();
        if (isSafeExternalUrl(event.url)) void shell.openExternal(event.url);
      });
      wc.setWindowOpenHandler(({ url }) => {
        if (isSafeExternalUrl(url)) void shell.openExternal(url);
        return { action: 'deny' };
      });
      if (!o.hidden) win.once('ready-to-show', () => win.show());
      if (o.renderer.kind === 'url' || o.renderer.kind === 'scheme') void win.loadURL(o.renderer.url);
      else void win.loadFile(o.renderer.path);
      return toHandle(win, o.hidden === true);
    },
    displays() {
      const primary = screen.getPrimaryDisplay();
      return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => ({ id: d.id, area: { ...d.workArea } }));
    },
    workAreas() {
      const primary = screen.getPrimaryDisplay();
      return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => ({ ...d.workArea }));
    },
    displayOf(bounds) {
      const d = screen.getDisplayMatching(bounds);
      return { id: String(d.id), width: d.bounds.width, height: d.bounds.height };
    },
    browserWindow: (windowId) => wins.get(windowId),
  };
}

function toHandle(win: BrowserWindow, hidden: boolean): WindowHandle {
  return {
    nativeId: win.id,
    getBounds: () => win.getBounds(),
    setBounds: (b) => { if (!win.isDestroyed()) win.setBounds(b); },
    isDestroyed: () => win.isDestroyed(),
    isFocused: () => !win.isDestroyed() && win.isFocused(),
    getContentBounds: () => win.getContentBounds(),
    focus: () => {
      if (win.isDestroyed() || hidden) return; // a hidden scratch window is never shown (WindowManager logs the focus)
      if (win.isMinimized()) win.restore();
      win.focus();
    },
    close: () => { if (!win.isDestroyed()) win.close(); },
    // IDX-1710: the page process died while the window stays open (Electron leaves it blank); main reloads it.
    onPageGone: (cb) => { win.webContents.on('render-process-gone', (_e, details) => cb(details.reason, details.exitCode)); },
    onPageLoaded: (cb) => { win.webContents.on('did-finish-load', cb); },
    reload: () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.reload(); },
    send: (channel, payload) => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
    },
    on: (event, cb) => {
      if (event === 'bounds-changed') {
        win.on('resize', cb);
        win.on('move', cb);
        win.on('maximize', cb);
        win.on('unmaximize', cb);
        win.on('enter-full-screen', cb);
        win.on('leave-full-screen', cb);
      } else if (event === 'close') {
        win.on('close', cb);
      } else {
        win.on('closed', cb);
      }
    },
  };
}
