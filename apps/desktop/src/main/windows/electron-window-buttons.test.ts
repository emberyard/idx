import { beforeEach, describe, expect, it, vi } from 'vitest';
import { trafficGeometry } from '@idx/protocol/config-desktop';

// Ticket 1576: a stub BrowserWindow records its handlers; the factory must re-place the native buttons on the events that can move them.
const made: FakeWin[] = [];
class FakeWin {
  zoom = 1;
  full = false;
  placed: { x: number; y: number }[] = [];
  handlers = new Map<string, (() => void)[]>();
  webContents = {
    isDestroyed: () => false,
    getZoomFactor: () => this.zoom,
    send: vi.fn(),
    on: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    session: {},
  };
  id = 1;
  constructor() { made.push(this); }
  on(e: string, cb: () => void) { this.handlers.set(e, [...(this.handlers.get(e) ?? []), cb]); }
  once(e: string, cb: () => void) { this.on(e, cb); }
  emit(e: string) { for (const cb of this.handlers.get(e) ?? []) cb(); }
  isDestroyed() { return false; }
  isFullScreen() { return this.full; }
  setWindowButtonPosition(p: { x: number; y: number } | null) { if (p) this.placed.push(p); }
  loadFile() { return Promise.resolve(); }
  loadURL() { return Promise.resolve(); }
  show() {}
}
vi.mock('electron', () => ({ BrowserWindow: FakeWin, screen: {}, shell: {}, session: {} }));
vi.mock('./media-permission', () => ({ installMediaPermission: () => {} }));

describe('native window buttons are re-placed on the row centre line (ticket 1576)', () => {
  beforeEach(() => { made.length = 0; vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin'); });
  const make = async (kind?: 'view') => {
    const { createElectronWindowFactory } = await import('./electron-window');
    const f = createElectronWindowFactory({ preloadPath: '/p', renderer: { kind: 'file', path: '/x.html' } as never, background: () => '#000001' });
    f.create('w1', { x: 0, y: 0, width: 1200, height: 800 }, kind);
    return made[0]!;
  };
  it('on first show, at the window\'s zoom', async () => {
    const w = await make();
    w.zoom = 1.3;
    w.emit('ready-to-show');
    expect(w.placed).toEqual([trafficGeometry(1.3).position]);
  });
  it('on leaving full screen, but not on entering it', async () => {
    const w = await make();
    w.full = true; w.emit('enter-full-screen');
    expect(w.placed).toEqual([]);
    w.full = false; w.zoom = 0.9; w.emit('leave-full-screen');
    expect(w.placed).toEqual([trafficGeometry(0.9).position]);
  });
  it('for a view window (pop-out) the same way', async () => {
    const w = await make('view');
    w.zoom = 1.5; w.emit('ready-to-show');
    expect(w.placed).toEqual([trafficGeometry(1.5).position]);
  });
});
