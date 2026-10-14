import { LAYOUT } from '#config';

/** Resizable parts of a window. Values are px; every bound comes from config `LAYOUT`. */
export type ResizablePart = 'sidebar' | 'panel' | 'composer';
/** `panel: null` = never dragged: the panel takes its window-scaled default (`defaultPanelWidth`). */
export interface LayoutSizes { sidebar: number; panel: number | null; composer: number }
export interface Bounds { min: number; max: number }

export const DEFAULT_SIZES: LayoutSizes = {
  sidebar: LAYOUT.sidebar.default,
  panel: null,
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

/** an undragged panel is `rightPanel.defaultFraction` of the window (a bit more on a wide one), within its bounds. */
export function defaultPanelWidth(windowWidth: number, sidebarWidth: number): number {
  const fraction = windowWidth >= LAYOUT.wide.minWidth ? LAYOUT.wide.panelDefaultFraction : LAYOUT.rightPanel.defaultFraction;
  return clamp(windowWidth * fraction, panelBounds(windowWidth, sidebarWidth));
}

/** ticket 211: the sidebar width: the dragged one, or on a wide window the wider default (never dragged = still the stock default). */
export function sidebarWidthFor(stored: number, windowWidth: number): number {
  const wide = windowWidth >= LAYOUT.wide.minWidth && stored === DEFAULT_SIZES.sidebar;
  return clamp(wide ? LAYOUT.wide.sidebarDefault : stored, sidebarBounds());
}

/**
 * the panel docks beside the chat when both fit at their minimums; otherwise it floats over the chat
 * (the chat column keeps the full width under it), so neither ever renders under its minimum.
 */
export function panelPlacement(windowWidth: number, sidebarWidth: number): 'dock' | 'overlay' {
  return windowWidth - sidebarWidth >= LAYOUT.mainMin + LAYOUT.rightPanel.min ? 'dock' : 'overlay';
}

/** Width of a floating panel: its stored/default width, never wider than the space beside the window edge. */
export function overlayPanelWidth(preferred: number, available: number): number {
  return Math.round(Math.max(Math.min(LAYOUT.rightPanel.min, available), Math.min(preferred, available)));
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
    panel: ok(saved.rightPanelWidth) ? Math.max(LAYOUT.rightPanel.min, Math.round(saved.rightPanelWidth)) : null,
    composer: ok(saved.composerMaxHeight) ? Math.max(LAYOUT.composer.min, Math.round(saved.composerMaxHeight)) : DEFAULT_SIZES.composer,
  };
}

/** Decision D5: the terminal drawer's height bounds; max is a share of the main column so the chat keeps room. */
export function drawerBounds(columnHeight: number): Bounds {
  const min = LAYOUT.drawer.min;
  return { min, max: Math.max(min, Math.floor(columnHeight * LAYOUT.drawer.maxFraction)) };
}

/** A saved drawer height (untrusted): the default when missing or bad, never under the minimum. */
export function drawerHeightFromSaved(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.max(LAYOUT.drawer.min, Math.round(v)) : LAYOUT.drawer.default;
}
