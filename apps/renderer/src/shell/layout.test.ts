import { LAYOUT } from '#config';
import { size } from '@idx/tokens';
import { describe, expect, it } from 'vitest';
import { composerBounds, DEFAULT_SIZES, defaultPanelWidth, panelBounds, panelPlacement, sidebarBounds, sidebarWidthFor, sizesFromSaved } from './layout';

const px = (v: string) => Number.parseInt(v, 10);

describe('layout bounds (config LAYOUT)', () => {
  it('config defaults and minimums agree with the size tokens', () => {
    expect(LAYOUT.sidebar).toEqual({ min: 200, max: 420, default: 268, compact: 240, compactBelow: 1280, narrowBelow: 1100, narrow: 224, railWidth: 56 });
    expect(LAYOUT.sidebar.default).toBe(px(size.sidebar));
    expect(LAYOUT.sidebar.min).toBe(px(size['sidebar-min']));
    expect(LAYOUT.rightPanel.default).toBe(px(size.panel));
    expect(LAYOUT.rightPanel.min).toBe(px(size['panel-min']));
    expect(LAYOUT.composer.default).toBe(px(size['composer-max']));
    expect(LAYOUT.composer.min).toBe(px(size['composer-min']));
    // The panel has no fixed default: an undragged panel scales with the window (defaultPanelWidth).
    expect(DEFAULT_SIZES).toEqual({ sidebar: 268, panel: null, composer: 320 });
  });
  it('sidebar 200–420; panel ≤ 60% of the window and leaves the chat column its minimum', () => {
    expect(sidebarBounds()).toEqual({ min: 200, max: 420 });
    expect(panelBounds(2000, 256)).toEqual({ min: 320, max: Math.min(1200, 2000 - 256 - LAYOUT.mainMin) });
    expect(panelBounds(1200, 256)).toEqual({ min: 320, max: 1200 - 256 - LAYOUT.mainMin });
    expect(panelBounds(500, 256).max).toBe(320); // never below the minimum
  });
  it('composer max is half the viewport, never below the minimum', () => {
    expect(composerBounds(900)).toEqual({ min: 24, max: 450 });
    expect(composerBounds(40)).toEqual({ min: 24, max: 24 });
  });
  it('saved sizes are validated', () => {
    expect(sizesFromSaved({})).toEqual(DEFAULT_SIZES);
    expect(sizesFromSaved({ rightPanelWidth: 0 }).panel).toBeNull();
    expect(sizesFromSaved({ sidebarWidth: Number.NaN, rightPanelWidth: 900.4, composerMaxHeight: 40 })).toEqual({ sidebar: 268, panel: 900, composer: 40 });
  });
});

describe('responsive panel', () => {
  it('an undragged panel is 37.5% of the window, within its bounds (ticket 1259 polish: five tabs fit at 1440)', () => {
    expect(defaultPanelWidth(1440, 256)).toBe(Math.round(1440 * LAYOUT.rightPanel.defaultFraction));
    expect(defaultPanelWidth(3440, 256)).toBe(Math.round(3440 * LAYOUT.wide.panelDefaultFraction)); // wide: 30%, so chat columns keep their room (ticket 217)
    expect(defaultPanelWidth(1280, 256)).toBe(Math.min(480, 1280 - 256 - LAYOUT.mainMin));
    expect(defaultPanelWidth(800, 0)).toBe(LAYOUT.rightPanel.min); // 300 → the minimum
    expect(defaultPanelWidth(1100, 256)).toBe(Math.max(LAYOUT.rightPanel.min, 1100 - 256 - LAYOUT.mainMin)); // capped so the chat keeps mainMin (ticket 1274: 560)
  });
  it('IDX-1183 R2-63/64: the panel pushes the chat from splitMinWindow wide and replaces it under that, never overlays', () => {
    expect(LAYOUT.rightPanel.splitMinWindow).toBe(1200);
    expect(panelPlacement(1920)).toBe('dock');
    expect(panelPlacement(1440)).toBe('dock'); // was a floating sheet over the transcript and the message box
    expect(panelPlacement(1200)).toBe('dock');
    expect(panelPlacement(1199)).toBe('replace');
    expect(panelPlacement(1024)).toBe('replace');
    expect(panelPlacement(626)).toBe('replace');
    // IDX-1259: a dragged-wide sidebar on a small window would leave the chat under 520 beside the smallest panel: the panel takes the chat's place instead.
    expect(panelPlacement(1200, 420)).toBe('replace');
    expect(panelPlacement(1200, 280)).toBe('dock');
    expect(panelPlacement(1440, 420)).toBe('dock');
  });
});

describe('wide windows (ticket 211)', () => {
  it('an undragged sidebar takes the wide default on a wide window (the same 268 since design v5) and the panel default is a bigger share; a dragged sidebar wins', () => {
    expect(sidebarWidthFor(DEFAULT_SIZES.sidebar, 1440)).toBe(DEFAULT_SIZES.sidebar);
    expect(sidebarWidthFor(DEFAULT_SIZES.sidebar, 2560)).toBe(LAYOUT.wide.sidebarDefault);
    expect(sidebarWidthFor(320, 2560)).toBe(320);
    expect(defaultPanelWidth(2560, 300)).toBe(Math.round(2560 * LAYOUT.wide.panelDefaultFraction));
    expect(defaultPanelWidth(1440, 256)).toBe(Math.round(1440 * LAYOUT.rightPanel.defaultFraction));
  });
});
