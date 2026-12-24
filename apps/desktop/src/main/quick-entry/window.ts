import { BrowserWindow, screen } from 'electron';
import { QUICK_ENTRY } from '@idx/protocol/config-quick-entry';
import { IPC } from '../../shared/ipc';
import type { QuickShow } from '../../shared/bridge';
import { isTrustedRendererUrl } from '../ipc/trusted';
import type { Log } from '../log';
import type { RendererEntry } from '../paths';
import { buildWindowOptions } from '../windows/window-options';

/** The panel's page sits beside the app's own page, on the same origin. */
export function quickPageOf(main: RendererEntry): RendererEntry {
  if (main.kind === 'file') return { kind: 'file', path: main.path.replace(/[^/\\]*$/, QUICK_ENTRY.page) };
  return { ...main, url: main.url.replace(/[?#].*$/, '').replace(/[^/]*$/, QUICK_ENTRY.page) };
}

/**
 * ticket 1908: the Quick entry window. A macOS panel: it takes the keyboard without bringing the app forward (Electron's `show()` on a `panel`
 * window makes it key and never activates the app), sits over a full-screen app on the current Space, and gives the keyboard back to the app in
 * front when it hides. The window is clear and larger than what is drawn, so the lists it opens have room; clicks on the clear part go through.
 */
export class QuickEntryWindow {
  private win: BrowserWindow | null = null;
  private loaded = false;
  private shown = false;
  readonly entry: RendererEntry;

  constructor(private readonly d: { preloadPath: string; renderer: RendererEntry; title: string; /** A hidden scratch run: the page is told to open, nothing is put on screen. */ hidden: boolean; log: Log }) {
    this.entry = quickPageOf(d.renderer);
  }

  get visible(): boolean { return this.shown; }
  owns(nativeId: number): boolean { return this.win !== null && !this.win.isDestroyed() && this.win.id === nativeId; }
  isTrusted(url: string): boolean { return isTrustedRendererUrl(url, this.entry); }
  /** Test hook only. */
  get browserWindow(): BrowserWindow | null { return this.win; }

  /** Made once, kept hidden. */
  warm(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const { titleBarStyle: _t, trafficLightPosition: _l, minWidth: _w, minHeight: _h, ...base } = buildWindowOptions({
      bounds: { x: 0, y: 0, ...this.size(1) }, preloadPath: this.d.preloadPath, windowId: QUICK_ENTRY.windowId, backgroundColor: '#00000000', title: this.d.title, kind: 'view',
    });
    const win = new BrowserWindow({
      ...base, type: 'panel', frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, acceptFirstMouse: true, paintWhenInitiallyHidden: true,
    });
    this.win = win;
    this.loaded = false;
    win.excludedFromShownWindowsMenu = true;
    // The process type is left alone: changing it would blink the Dock icon.
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.setAlwaysOnTop(true, 'floating');
    // A click elsewhere puts it away. A moment's grace: a dictation tool's own bubble may take the keyboard and give it straight back.
    win.on('blur', () => { setTimeout(() => { if (this.win === win && !win.isDestroyed() && !win.isFocused()) this.hide(); }, QUICK_ENTRY.blurGraceMs); });
    win.on('closed', () => { if (this.win === win) { this.win = null; this.shown = false; } });
    const wc = win.webContents;
    wc.on('did-finish-load', () => { this.loaded = true; if (this.shown) this.tellShow(); });
    wc.on('render-process-gone', (_e, r) => { this.d.log('warn', `quick entry page gone: ${r.reason}`); if (!win.isDestroyed()) win.destroy(); });
    wc.on('will-navigate', (e) => { if (!this.isTrusted(e.url)) e.preventDefault(); });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    if (this.entry.kind === 'file') void win.loadFile(this.entry.path); else void win.loadURL(this.entry.url);
    return win;
  }

  /** The key: opens it, or puts it away when it is open. */
  toggle(): void { if (this.shown) this.hide(); else this.show(); }

  show(): void {
    const win = this.warm();
    this.shown = true;
    if (!this.d.hidden) this.place(win);
    this.tellShow();
    if (this.d.hidden) return;
    win.setIgnoreMouseEvents(false);
    win.show();
  }

  hide(): void {
    if (!this.shown) return;
    this.shown = false;
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    win.webContents.send(IPC.quickHidden);
    if (!this.d.hidden) win.hide();
  }

  /** The pointer is over the clear part (or back over the panel). */
  passClicks(on: boolean): void {
    if (this.d.hidden || !this.win || this.win.isDestroyed()) return;
    this.win.setIgnoreMouseEvents(on, { forward: true });
  }

  send(channel: string, payload?: unknown): void {
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, payload);
  }

  close(): void { if (this.win && !this.win.isDestroyed()) this.win.destroy(); }

  private tellShow(): void {
    if (this.loaded) this.send(IPC.quickShow, { zoom: this.zoom() } satisfies QuickShow);
  }
  /** Pages of one origin share a zoom, so the panel is as large as the app's other windows. */
  private zoom(): number { return this.win && !this.win.isDestroyed() ? this.win.webContents.getZoomFactor() : 1; }
  private size(zoom: number): { width: number; height: number } {
    const p = QUICK_ENTRY.panel;
    return { width: Math.round((p.width + 2 * p.gutter) * zoom), height: Math.round((p.height + 2 * p.gutter) * zoom) };
  }
  /** On the screen the pointer is on, a fifth down. */
  private place(win: BrowserWindow): void {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const zoom = this.zoom();
    const want = this.size(zoom);
    const width = Math.min(want.width, area.width);
    const height = Math.min(want.height, area.height);
    const x = Math.round(area.x + (area.width - width) / 2);
    const top = area.y + area.height * QUICK_ENTRY.panel.topShare - QUICK_ENTRY.panel.gutter * zoom;
    win.setBounds({ x, y: Math.round(Math.max(area.y, Math.min(top, area.y + area.height - height))), width, height });
  }
}
