/**
 * IDX-1219 design experiment. Off for everyone unless a developer sets
 * localStorage `idx.layoutExperiment` or `?exp=claude|workspace`.
 * Not a Settings row. The default app (off) is unchanged.
 *
 * claude — reading column grows 760→1100 with the window, type steps at
 * 1920 / 2560 / 3840, changes pane opens only when there is something to show,
 * empty chat sits with the composer.
 * workspace — from 2200 px, chat and a live changes pane sit side by side and
 * the column fills its pane. Phone uses the same name from 768 px (list + detail).
 */
export const LAYOUT_EXPERIMENT_KEY = 'idx.layoutExperiment';

export type LayoutDirection = 'off' | 'claude' | 'workspace';

export const CLAUDE_COLUMN_MIN = 760;
export const CLAUDE_COLUMN_MAX = 1100;
export const WORKSPACE_SPLIT_PX = 2200;
export const TABLET_SPLIT_PX = 768;
/** Type size for the read step at <1920, 1920, 2560, 3840. */
export const TYPE_SCALE_PX = [15, 16, 17, 18] as const;

export function parseLayoutDirection(raw: string | null | undefined): LayoutDirection {
  const v = raw?.trim().toLowerCase();
  if (v === 'claude' || v === 'a') return 'claude';
  if (v === 'workspace' || v === 'b') return 'workspace';
  return 'off';
}

/** Query wins over the stored flag. Anything else is off. */
export function readLayoutDirection(search: string, stored: string | null | undefined): LayoutDirection {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const fromQuery = parseLayoutDirection(q.get('exp') ?? q.get('layout'));
  if (fromQuery !== 'off') return fromQuery;
  return parseLayoutDirection(stored);
}

/** Claude reading column in CSS px. 760 at 1280, 1100 at 3840, clamped. */
export function claudeColumnPx(windowPx: number): number {
  const t = Math.min(1, Math.max(0, (windowPx - 1280) / (3840 - 1280)));
  return Math.round(CLAUDE_COLUMN_MIN + t * (CLAUDE_COLUMN_MAX - CLAUDE_COLUMN_MIN));
}

export function typeScaleStep(windowPx: number): 0 | 1 | 2 | 3 {
  if (windowPx >= 3840) return 3;
  if (windowPx >= 2560) return 2;
  if (windowPx >= 1920) return 1;
  return 0;
}

export function typeScalePx(windowPx: number): number {
  return TYPE_SCALE_PX[typeScaleStep(windowPx)];
}

export function workspaceSplits(windowPx: number): boolean {
  return windowPx >= WORKSPACE_SPLIT_PX;
}

export function tabletSplits(windowPx: number, direction: LayoutDirection): boolean {
  return direction === 'workspace' && windowPx >= TABLET_SPLIT_PX;
}

/** Open the changes pane on a wide window only when the chat has work to show. */
export function claudeOpensPanel(windowPx: number, hasWork: boolean): boolean {
  return windowPx >= 1920 && hasWork;
}

/** Share of the window that is neither sidebar nor the reading column (0–100). */
export function emptySpacePct(windowPx: number, columnPx: number, sidebarPx: number): number {
  if (windowPx <= 0) return 0;
  const empty = Math.max(0, windowPx - sidebarPx - columnPx);
  return Math.round((empty / windowPx) * 1000) / 10;
}
