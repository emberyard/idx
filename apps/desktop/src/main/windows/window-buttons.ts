import { trafficGeometry } from '@idx/protocol/config-desktop';

/** IDX-1259: the native window buttons (red, yellow, green) are on screen on every Mac window except one in native full screen. Other platforms draw none over the page. */
export function windowButtonsShown(platform: string, fullScreen: boolean): boolean {
  return platform === 'darwin' && !fullScreen;
}

/** The part of a BrowserWindow the buttons need (a test stubs it). */
export interface ButtonWindow {
  isDestroyed(): boolean;
  isFullScreen(): boolean;
  setWindowButtonPosition(p: { x: number; y: number } | null): void;
  webContents: { isDestroyed(): boolean; getZoomFactor(): number };
}

/**
 * Ticket 1576: put the native buttons on the header row's centre line for the window's current page zoom. Re-run on every event that can
 * move the row or reset the buttons: a zoom change, leaving full screen, first show. Mac only; in full screen there are none.
 */
export function placeWindowButtons(platform: string, win: ButtonWindow): void {
  if (platform !== 'darwin' || win.isDestroyed() || win.webContents.isDestroyed() || win.isFullScreen()) return;
  win.setWindowButtonPosition(trafficGeometry(win.webContents.getZoomFactor()).position);
}
