import { LAYOUT } from '#config';
import { size } from '@idx/tokens';
import { describe, expect, it } from 'vitest';
import { composerBounds, DEFAULT_SIZES, panelBounds, sidebarBounds, sizesFromSaved } from './layout';

const px = (v: string) => Number.parseInt(v, 10);

describe('layout bounds (config LAYOUT)', () => {
  it('config defaults and minimums agree with the size tokens', () => {
    expect(LAYOUT.sidebar).toEqual({ min: 200, max: 420, default: 256 });
    expect(LAYOUT.sidebar.default).toBe(px(size.sidebar));
    expect(LAYOUT.sidebar.min).toBe(px(size['sidebar-min']));
    expect(LAYOUT.rightPanel.default).toBe(px(size.panel));
    expect(LAYOUT.rightPanel.min).toBe(px(size['panel-min']));
    expect(LAYOUT.composer.default).toBe(px(size['composer-max']));
    expect(LAYOUT.composer.min).toBe(px(size['composer-min']));
    expect(DEFAULT_SIZES).toEqual({ sidebar: 256, panel: 540, composer: 320 });
  });
  it('sidebar 200–420; panel ≤ 60% of the window and leaves the chat column its minimum', () => {
    expect(sidebarBounds()).toEqual({ min: 200, max: 420 });
    expect(panelBounds(2000, 256)).toEqual({ min: 320, max: 1200 });
    expect(panelBounds(1200, 256)).toEqual({ min: 320, max: 1200 - 256 - LAYOUT.mainMin });
    expect(panelBounds(500, 256).max).toBe(320); // never below the minimum
  });
  it('composer max is half the viewport, never below the minimum', () => {
    expect(composerBounds(900)).toEqual({ min: 72, max: 450 });
    expect(composerBounds(100)).toEqual({ min: 72, max: 72 });
  });
  it('saved sizes are validated', () => {
    expect(sizesFromSaved({})).toEqual(DEFAULT_SIZES);
    expect(sizesFromSaved({ sidebarWidth: Number.NaN, rightPanelWidth: 900.4, composerMaxHeight: 40 })).toEqual({ sidebar: 256, panel: 900, composer: 72 });
  });
});
