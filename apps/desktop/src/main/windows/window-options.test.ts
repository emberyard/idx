import { describe, expect, it } from 'vitest';
import { parseBridgeArgs } from '../../shared/bridge-args';
import { buildWindowOptions } from './window-options';

describe('buildWindowOptions', () => {
  const opts = buildWindowOptions({ bounds: { x: 10, y: 20, width: 1200, height: 800 }, preloadPath: '/p/index.cjs', windowId: 'w1', backgroundColor: '#000001' });
  it('uses hiddenInset with traffic lights centred on the 48 px header row, at (16,17)', () => {
    expect(opts.titleBarStyle).toBe('hiddenInset');
    expect(opts.trafficLightPosition).toEqual({ x: 16, y: 17 });
  });
  it('places the window, enforces the minimum size and titles it with the product name', () => {
    expect(opts).toMatchObject({ x: 10, y: 20, width: 1200, height: 800, minWidth: 720, minHeight: 480, show: false, title: 'IDX' });
  });
  it('locks down the renderer and passes only the window id via argv', () => {
    expect(opts.webPreferences).toMatchObject({ preload: '/p/index.cjs', sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false });
    const argv = opts.webPreferences?.additionalArguments ?? [];
    expect(parseBridgeArgs(argv)).toEqual({ windowId: 'w1' });
    expect(argv.join(' ')).not.toMatch(/token/i);
  });
});
