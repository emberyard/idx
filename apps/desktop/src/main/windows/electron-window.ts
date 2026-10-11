import { BrowserWindow, screen, shell } from 'electron';
import { isSafeExternalUrl } from '../browser/url';
import { isTrustedRendererUrl } from '../ipc/trusted';
import type { RendererEntry } from '../paths';
import type { WindowFactory, WindowHandle } from './window-manager';
import { buildWindowOptions } from './window-options';

export function createElectronWindowFactory(o: {
  preloadPath: string;
  renderer: RendererEntry;
  background: () => string;
  /** IDX-52: native title before the page sets its own. */
  title?: string;
}): WindowFactory & { browserWindow(windowId: string): BrowserWindow | undefined } {
  const wins = new Map<string, BrowserWindow>();
  return {
    create(windowId, bounds) {
      const win = new BrowserWindow(buildWindowOptions({ bounds, preloadPath: o.preloadPath, windowId, backgroundColor: o.background(), ...(o.title === undefined ? {} : { title: o.title }) }));
      wins.set(windowId, win);
      win.on('closed', () => { wins.delete(windowId); });
      const wc = win.webContents;
      wc.on('will-navigate', (event) => {
        if (isTrustedRendererUrl(event.url, o.renderer)) return;
        event.preventDefault();
        if (isSafeExternalUrl(event.url)) void shell.openExternal(event.url);
      });
      wc.setWindowOpenHandler(({ url }) => {
        if (isSafeExternalUrl(url)) void shell.openExternal(url);
        return { action: 'deny' };
      });
      win.once('ready-to-show', () => win.show());
      if (o.renderer.kind === 'url') void win.loadURL(o.renderer.url);
      else void win.loadFile(o.renderer.path);
      return toHandle(win);
    },
    workAreas() {
      const primary = screen.getPrimaryDisplay();
      return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => ({ ...d.workArea }));
    },
    browserWindow: (windowId) => wins.get(windowId),
  };
}

function toHandle(win: BrowserWindow): WindowHandle {
  return {
    nativeId: win.id,
    getBounds: () => win.getBounds(),
    setBounds: (b) => { if (!win.isDestroyed()) win.setBounds(b); },
    isDestroyed: () => win.isDestroyed(),
    isFocused: () => !win.isDestroyed() && win.isFocused(),
    focus: () => {
      if (win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.focus();
    },
    close: () => { if (!win.isDestroyed()) win.close(); },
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
