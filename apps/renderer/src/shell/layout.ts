import { DETAILS, LAYOUT } from '#config';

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
  // ticket 1176: a small window gives the sidebar a smaller share (experience.json big_screen.fallback): an undragged sidebar is 240 under 1280 wide and `narrow` (224, ticket 1164) under 1100.
  const small = stored === DEFAULT_SIZES.sidebar ? (windowWidth < LAYOUT.sidebar.narrowBelow ? LAYOUT.sidebar.narrow : windowWidth < LAYOUT.sidebar.compactBelow ? LAYOUT.sidebar.compact : null) : null;
  return clamp(small ?? (wide ? LAYOUT.wide.sidebarDefault : stored), sidebarBounds());
}

/**
 * the panel docks beside the chat when the chat keeps a readable column (`rightPanel.dockChatMin`, ticket 926) next to the panel's default width (ticket 1178);
 * otherwise it floats over the chat (the chat column keeps the full width under it), so neither is squeezed.
 */
export function panelPlacement(windowWidth: number, sidebarWidth: number): 'dock' | 'overlay' {
  return windowWidth - sidebarWidth - defaultPanelWidth(windowWidth, sidebarWidth) >= LAYOUT.rightPanel.dockChatMin ? 'dock' : 'overlay';
}

/**
 * ticket 259: the Details tab docks beside the chat from `DETAILS.sideBySideMinWindow` wide when the chat column still gets `mainMin`
 * next to a panel of at least `DETAILS.panelMinWidth`; otherwise it is a drawer over the chat (with a scrim; the chat stays mounted).
 */
export function detailsPlacement(windowWidth: number, sidebarWidth: number): 'dock' | 'drawer' {
  return windowWidth >= DETAILS.sideBySideMinWindow && windowWidth - sidebarWidth >= LAYOUT.mainMin + DETAILS.panelMinWidth ? 'dock' : 'drawer';
}

/** The drawer is never wider than the window less a strip of chat to click on (to close it), nor narrower than the Details minimum. */
export function drawerWidth(preferred: number, windowWidth: number): number {
  return Math.round(Math.max(Math.min(DETAILS.panelMinWidth, windowWidth), Math.min(preferred, windowWidth - LAYOUT.mainMin / 4)));
}

/** Width of a floating panel: its stored/default width, never wider than the space beside the window edge. */
export function overlayPanelWidth(preferred: number, available: number, windowWidth: number = Number.POSITIVE_INFINITY): number {
  // ticket 1183: a small window gets a full-width sheet over the chat column, so no chat text, table or message box is left half-covered beside it.
  if (windowWidth < LAYOUT.rightPanel.fullWidthBelow) return Math.round(Math.max(available, 0));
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

/**
 * ticket 217: what a project's chat area (everything between the sidebar and the right panel) holds at this width. `fit` = how
 * many chat columns stay at least `LAYOUT.columns.minWidth` wide (1 when columns are off or the width is not measured yet);
 * `rail` (only when `withRail`: the approvals rail is shown) = the approvals rail has its own `railWidth` beside at least two such columns, else its content moves to the sheet.
 * The count steps down as the window narrows; the columns themselves resize continuously in between.
 */
export function columnPlan(width: number | null, enabled: boolean, withRail = false): { fit: number; rail: boolean } {
  const { max, minWidth, railWidth } = LAYOUT.columns;
  if (!enabled || width === null) return { fit: 1, rail: false };
  const plain = Math.min(max, Math.max(1, Math.floor(width / minWidth)));
  if (withRail && plain >= 2 && width - railWidth >= 2 * minWidth) return { fit: Math.min(max, Math.max(2, Math.floor((width - railWidth) / minWidth))), rail: true };
  return { fit: plain, rail: false };
}

/**
 * ticket 217: new weights after the divider between columns `i` and `i + 1` moves so column `i` is `leftPx` wide. `startPx` are
 * the shown columns' widths when the drag began (so a long drag does not compound); only that pair changes, and a column
 * never goes under `LAYOUT.columns.minWidth`.
 */
export function dragWeights(weights: readonly number[], startPx: readonly number[], i: number, leftPx: number): number[] {
  const pair = (startPx[i] ?? 0) + (startPx[i + 1] ?? 0);
  const left = Math.min(Math.max(leftPx, LAYOUT.columns.minWidth), Math.max(LAYOUT.columns.minWidth, pair - LAYOUT.columns.minWidth));
  const unit = (weights[i] ?? 1) / Math.max(1, startPx[i] ?? 1);
  const next = [...weights];
  next[i] = left * unit;
  next[i + 1] = (pair - left) * unit;
  return next;
}
