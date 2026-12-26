import { VIEWER } from '@idx/protocol/config-viewer';
import { LAYOUT, PANES } from '#config';
import { sidebarWidths } from '@idx/tokens';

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

/** ticket 211 / 2029: the sidebar width: the dragged one; never dragged (still the stock default) = the width for this window (`sidebarWidths`). */
export function sidebarWidthFor(stored: number, windowWidth: number): number {
  const byWindow = stored === DEFAULT_SIZES.sidebar ? [...sidebarWidths].reverse().find((r) => windowWidth >= r.from)!.width : stored;
  return clamp(byWindow, sidebarBounds());
}

/**
 * Owner issue 13: the stored default (280) also means "never dragged", which a small or very wide window draws at its own width
 * (`sidebarWidthFor`). A drag that lands exactly on 280 must not snap back to that width mid-drag, so it stores the next pixel over,
 * on the side the drag came from. Double-click (reset) stores the default itself.
 */
export function sidebarDragValue(next: number, shown: number): number {
  if (next !== DEFAULT_SIZES.sidebar || shown === DEFAULT_SIZES.sidebar) return next;
  const b = sidebarBounds();
  return clamp(next + (shown < next ? 1 : -1), b);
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
  const { perRow: max, minWidth, railWidth } = LAYOUT.columns;
  if (!enabled || width === null) return { fit: 1, rail: false };
  const plain = Math.min(max, Math.max(1, Math.floor(width / minWidth)));
  if (withRail && plain >= 2 && width - railWidth >= 2 * minWidth) return { fit: Math.min(max, Math.max(2, Math.floor((width - railWidth) / minWidth))), rail: true };
  return { fit: plain, rail: false };
}

/**
 * ticket 2029: how `count` chats stand on an area this tall and wide: one row, or two when more than `perRow` are open, the area holds two rows
 * of `rowMinHeight` and each row's chats keep `chatMin`. Else one row, which scrolls sideways.
 */
export function chatsPerRow(count: number, width: number, height: number, chatMin: number): number {
  const { perRow, rowMinHeight } = LAYOUT.columns;
  const half = Math.ceil(count / 2);
  return count > perRow && height >= 2 * rowMinHeight && half * chatMin <= width ? half : count;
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

/**
 * The undragged pane area's width: a share of the room beside the sidebar (`PANES.areaShare`), no wider than leaves the chat's text column
 * `LAYOUT.rightPanel.chatText` wide (beside Details when it is open), and for Files alone no wider than its tree needs (`filesWant`, null =
 * not measured or not tree-only). `viewing`: a file is on screen, so it gets the larger share and the chat keeps a narrower text column
 * (ticket 1899). Always inside `bounds`, so the panel minimum and the chat minimum still hold.
 */
export function undraggedPaneWidth(room: number, detailsPx: number, filesWant: number | null, bounds: Bounds, viewing = false): number {
  const { chatText, chatTextInset } = LAYOUT.rightPanel;
  const share = room * (viewing ? VIEWER.areaShare : PANES.areaShare);
  const keepsText = room - detailsPx - ((viewing ? VIEWER.chatText : chatText) + chatTextInset);
  const fit = filesWant === null ? Infinity : filesWant;
  return clamp(Math.min(share, keepsText, fit), bounds);
}

/**
 * The pane area's width bounds: at least `LAYOUT.rightPanel.min`, at most 60% of the window, and never so wide that the chat column (with Details
 * beside it when it is open) drops under `PANES.chatMin`. `besides` = the sidebar plus Details.
 */
export function paneAreaBounds(windowWidth: number, besides: number): Bounds {
  const min = LAYOUT.rightPanel.min;
  const max = Math.min(Math.floor(windowWidth * LAYOUT.rightPanel.maxFraction), windowWidth - besides - PANES.chatMin);
  return { min, max: Math.max(min, max) };
}

/**
 * ticket 1403: the room Details may take beside the chat: the window minus the sidebar, the chat's minimum and (when panes are open) the
 * smallest pane area. A drag never goes past it, so widening Details can never hide the chat.
 */
export function detailsRoom(windowWidth: number, sidebarWidth: number, groups: boolean): number {
  return windowWidth - sidebarWidth - PANES.chatMin - (groups ? LAYOUT.rightPanel.min : 0);
}

/**
 * The width Details is drawn at: the dragged width while the room allows it, never under the default (or the dragged width when that is
 * smaller), so a narrow window places the panes exactly as it did when Details was a fixed column.
 */
export function detailsFit(dragged: number, room: number): number {
  return Math.round(Math.max(Math.min(PANES.detailsWidth, dragged), Math.min(dragged, room)));
}

/**
 * Where the panes go: beside the chat (`dock`) while the chat keeps `PANES.chatMin` next to Details (when open) and the smallest pane area (when
 * there are groups), else in the chat's place (`replace`, with a way back). Room decides, not a window width: the chat is covered only when it truly cannot stand beside one pane (ticket 2006). `sidebarWidth` includes the icon rail.
 */
export function panePlacement(windowWidth: number, sidebarWidth: number, details: boolean, groups: boolean, detailsWidth: number = PANES.detailsWidth): 'dock' | 'replace' {
  const need = (details ? detailsWidth : 0) + (groups ? LAYOUT.rightPanel.min : 0);
  return windowWidth - sidebarWidth - need >= PANES.chatMin ? 'dock' : 'replace';
}
