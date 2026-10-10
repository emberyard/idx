import { LAYOUT } from '#config';

/** Resizable parts of a window. Values are px; every bound comes from config `LAYOUT`. */
export type ResizablePart = 'sidebar' | 'panel' | 'composer';
export interface LayoutSizes { sidebar: number; panel: number; composer: number }
export interface Bounds { min: number; max: number }

export const DEFAULT_SIZES: LayoutSizes = {
  sidebar: LAYOUT.sidebar.default,
  panel: LAYOUT.rightPanel.default,
  composer: LAYOUT.composer.default,
};

export const clamp = (v: number, b: Bounds): number => Math.round(Math.min(b.max, Math.max(b.min, v)));

export const sidebarBounds = (): Bounds => ({ min: LAYOUT.sidebar.min, max: LAYOUT.sidebar.max });

/** Panel max: 60% of the window, and never so wide that the chat column drops under `mainMin`. */
export function panelBounds(windowWidth: number, sidebarWidth: number): Bounds {
  const min = LAYOUT.rightPanel.min;
  const max = Math.min(Math.floor(windowWidth * LAYOUT.rightPanel.maxFraction), windowWidth - sidebarWidth - LAYOUT.mainMin);
  return { min, max: Math.max(min, max) };
}

/** Composer max height: up to half the viewport. */
export function composerBounds(viewportHeight: number): Bounds {
  const min = LAYOUT.composer.min;
  return { min, max: Math.max(min, Math.floor(viewportHeight * LAYOUT.composer.maxFraction)) };
}

/**
 * Sizes read back from a saved window (untrusted: another build, a smaller screen). Out-of-range values are
 * clamped to the window-independent bounds; the window-dependent max is applied at render time so a bigger
 * window gets the stored size back.
 */
export function sizesFromSaved(saved: { sidebarWidth?: number | undefined; rightPanelWidth?: number | undefined; composerMaxHeight?: number | undefined }): LayoutSizes {
  const ok = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  return {
    sidebar: ok(saved.sidebarWidth) ? clamp(saved.sidebarWidth, sidebarBounds()) : DEFAULT_SIZES.sidebar,
    panel: ok(saved.rightPanelWidth) ? Math.max(LAYOUT.rightPanel.min, Math.round(saved.rightPanelWidth)) : DEFAULT_SIZES.panel,
    composer: ok(saved.composerMaxHeight) ? Math.max(LAYOUT.composer.min, Math.round(saved.composerMaxHeight)) : DEFAULT_SIZES.composer,
  };
}
