import { LAYOUT } from '#config';
import { size } from '@idx/tokens';
import { describe, expect, it } from 'vitest';
import { composerBounds, DEFAULT_SIZES, defaultPanelWidth, overlayPanelWidth, panelBounds, panelPlacement, sidebarBounds, sidebarWidthFor, sizesFromSaved } from './layout';

const px = (v: string) => Number.parseInt(v, 10);

describe('layout bounds (config LAYOUT)', () => {
  it('config defaults and minimums agree with the size tokens', () => {
    expect(LAYOUT.sidebar).toEqual({ min: 200, max: 420, default: 256, compact: 240, compactBelow: 1280, narrowBelow: 1100, narrow: 224 });
    expect(LAYOUT.sidebar.default).toBe(px(size.sidebar));
    expect(LAYOUT.sidebar.min).toBe(px(size['sidebar-min']));
    expect(LAYOUT.rightPanel.default).toBe(px(size.panel));
    expect(LAYOUT.rightPanel.min).toBe(px(size['panel-min']));
    expect(LAYOUT.composer.default).toBe(px(size['composer-max']));
    expect(LAYOUT.composer.min).toBe(px(size['composer-min']));
    // The panel has no fixed default: an undragged panel scales with the window (defaultPanelWidth).
    expect(DEFAULT_SIZES).toEqual({ sidebar: 256, panel: null, composer: 320 });
  });
  it('sidebar 200–420; panel ≤ 60% of the window and leaves the chat column its minimum', () => {
    expect(sidebarBounds()).toEqual({ min: 200, max: 420 });
    expect(panelBounds(2000, 256)).toEqual({ min: 320, max: 1200 });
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
    expect(sizesFromSaved({ sidebarWidth: Number.NaN, rightPanelWidth: 900.4, composerMaxHeight: 40 })).toEqual({ sidebar: 256, panel: 900, composer: 40 });
  });
});

describe('responsive panel', () => {
  it('an undragged panel is 35% of the window, within its bounds', () => {
    expect(defaultPanelWidth(1440, 256)).toBe(Math.round(1440 * LAYOUT.rightPanel.defaultFraction));
    expect(defaultPanelWidth(3440, 256)).toBe(Math.round(3440 * LAYOUT.wide.panelDefaultFraction)); // wide: 30%, so chat columns keep their room (ticket 217)
    expect(defaultPanelWidth(1280, 256)).toBe(448);
    expect(defaultPanelWidth(900, 0)).toBe(LAYOUT.rightPanel.min); // 315 → the minimum
    expect(defaultPanelWidth(940, 256)).toBe(940 - 256 - LAYOUT.mainMin); // capped so the chat keeps mainMin
  });
  it('docks while the chat keeps a readable column beside the default panel, floats over the chat below that (ticket 926, IDX-1178)', () => {
    expect(panelPlacement(1108, 0)).toBe('dock'); // 1108 - 388 = the 720 floor
    expect(panelPlacement(1099, 0)).toBe('overlay');
    expect(panelPlacement(1920, 256)).toBe('dock');
    expect(panelPlacement(1440, 256)).toBe('overlay'); // IDX-1178: 680 of chat beside a 504 panel left no margin
    expect(panelPlacement(1280, 256)).toBe('overlay');
    expect(panelPlacement(1024, 256)).toBe('overlay'); // was docked: the chat got about 410 px

    expect(panelPlacement(626, 0)).toBe('overlay'); // a 720 window at 115% zoom
  });
  it('a floating panel keeps its width, never under its minimum nor wider than the window', () => {
    expect(overlayPanelWidth(540, 626)).toBe(540);
    expect(overlayPanelWidth(900, 626)).toBe(626);
    expect(overlayPanelWidth(200, 626)).toBe(LAYOUT.rightPanel.min);
    expect(overlayPanelWidth(540, 300)).toBe(300);
  });
  it('ticket 1183: under fullWidthBelow a floating panel covers the whole chat column (no half-covered text, table or box beside it)', () => {
    const w = LAYOUT.rightPanel.fullWidthBelow - 1;
    expect(overlayPanelWidth(358, w - 204, w)).toBe(w - 204);
    expect(panelPlacement(w, 204)).toBe('overlay');
    // at and above the line it is the part-width sheet again
    expect(overlayPanelWidth(540, 1000, LAYOUT.rightPanel.fullWidthBelow)).toBe(540);
  });
});

describe('wide windows (ticket 211)', () => {
  it('an undragged sidebar is wider and the panel default is a bigger share on a wide window; a dragged sidebar wins', () => {
    expect(sidebarWidthFor(DEFAULT_SIZES.sidebar, 1440)).toBe(DEFAULT_SIZES.sidebar);
    expect(sidebarWidthFor(DEFAULT_SIZES.sidebar, 2560)).toBe(LAYOUT.wide.sidebarDefault);
    expect(sidebarWidthFor(320, 2560)).toBe(320);
    expect(defaultPanelWidth(2560, 300)).toBe(Math.round(2560 * LAYOUT.wide.panelDefaultFraction));
    expect(defaultPanelWidth(1440, 256)).toBe(Math.round(1440 * LAYOUT.rightPanel.defaultFraction));
  });
});
