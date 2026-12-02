import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { trafficGeometry } from '@idx/protocol/config-desktop';
import { placeWindowButtons, windowButtonsShown } from './window-buttons';

describe('windowButtonsShown (IDX-1259)', () => {
  it('a Mac window shows them, zoomed or not (only full screen is asked about)', () => {
    expect(windowButtonsShown('darwin', false)).toBe(true);
  });
  it('native full screen has none', () => {
    expect(windowButtonsShown('darwin', true)).toBe(false);
  });
  it('other platforms draw none over the page', () => {
    expect(windowButtonsShown('win32', false)).toBe(false);
    expect(windowButtonsShown('linux', false)).toBe(false);
  });
});

describe('placeWindowButtons (ticket 1576): the buttons follow the row centre on every event', () => {
  const stub = (o: { zoom?: number; full?: boolean; destroyed?: boolean } = {}) => {
    const calls: { x: number; y: number }[] = [];
    const win = {
      isDestroyed: () => o.destroyed === true,
      isFullScreen: () => o.full === true,
      setWindowButtonPosition: (p: { x: number; y: number } | null) => { if (p) calls.push(p); },
      webContents: { isDestroyed: () => false, getZoomFactor: () => o.zoom ?? 1 },
    };
    return { win, calls };
  };
  it('puts them at the zoom\'s position', () => {
    for (const z of [0.9, 1, 1.15, 1.3, 1.5]) {
      const { win, calls } = stub({ zoom: z });
      placeWindowButtons('darwin', win);
      expect(calls).toEqual([trafficGeometry(z).position]);
    }
  });
  it('a larger zoom moves them lower, a smaller one higher', () => {
    const a = stub({ zoom: 0.9 }); const b = stub({ zoom: 1.5 });
    placeWindowButtons('darwin', a.win); placeWindowButtons('darwin', b.win);
    expect(b.calls[0]!.y).toBeGreaterThan(a.calls[0]!.y);
  });
  it('does nothing in full screen, off a Mac, or on a destroyed window', () => {
    const f = stub({ full: true }); const d = stub({ destroyed: true }); const w = stub();
    placeWindowButtons('darwin', f.win); placeWindowButtons('darwin', d.win); placeWindowButtons('win32', w.win);
    expect(f.calls.length + d.calls.length + w.calls.length).toBe(0);
  });
});

describe('the zoom change re-places the buttons (ticket 1576)', () => {
  it('the display zoom handler calls placeWindowButtons after setZoomFactor', () => {
    const src = readFileSync(new URL('../ipc/register.ts', import.meta.url), 'utf8');
    const at = src.indexOf('handle(IPC.displaySetZoom');
    const body = src.slice(at, src.indexOf('handle(IPC.displaySetTheme'));
    expect(body.indexOf('setZoomFactor')).toBeGreaterThan(-1);
    expect(body.indexOf('placeWindowButtons')).toBeGreaterThan(body.indexOf('setZoomFactor'));
  });
});
