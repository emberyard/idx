/** IDX-1219. Same flag as the desktop experiment. Off unless ?exp= or localStorage says so. */
export const LAYOUT_EXPERIMENT_KEY = 'idx.layoutExperiment';
export type LayoutDirection = 'off' | 'claude' | 'workspace';
export const TABLET_SPLIT_PX = 768;

export function parseLayoutDirection(raw: string | null | undefined): LayoutDirection {
  const v = raw?.trim().toLowerCase();
  if (v === 'claude' || v === 'a') return 'claude';
  if (v === 'workspace' || v === 'b') return 'workspace';
  return 'off';
}

export function readLayoutDirection(search: string, stored: string | null | undefined): LayoutDirection {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const fromQuery = parseLayoutDirection(q.get('exp') ?? q.get('layout'));
  if (fromQuery !== 'off') return fromQuery;
  return parseLayoutDirection(stored);
}

/** Workspace on a tablet: list beside the open chat. Phone width stays one column. */
export function tabletSplits(windowPx: number, direction: LayoutDirection): boolean {
  return direction === 'workspace' && windowPx >= TABLET_SPLIT_PX;
}
