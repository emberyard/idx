import { CHAT_INFO, INFO_TAB_IDS, type InfoTabId } from '#config';
import { create } from 'zustand';
import { usePrefs, type Prefs } from '../theme/prefs';

/**
 * ticket 1600: the chat column's tabs. Two things are remembered:
 *  - the open tab, per window (this window's session storage; null = nothing chosen yet, so the first tab in the person's order opens), and
 *  - the person's own order and hidden tabs (preferences, only the differences from `INFO_TAB_ITEMS`; Reset clears both).
 */
export type InfoTab = InfoTabId;
export const INFO_TABS = INFO_TAB_IDS;

const isTab = (v: unknown): v is InfoTab => typeof v === 'string' && (INFO_TAB_IDS as readonly string[]).includes(v);

function read(): InfoTab | null {
  try { const v = sessionStorage.getItem(CHAT_INFO.tabs.memoryKey); if (isTab(v)) return v; } catch { /* no storage */ }
  return null;
}

export const useInfoTab = create<{ tab: InfoTab | null; set(tab: InfoTab): void }>((set) => ({
  tab: read(),
  set: (tab) => {
    try { sessionStorage.setItem(CHAT_INFO.tabs.memoryKey, tab); } catch { /* no storage */ }
    set({ tab });
  },
}));

/** Test hook: forget the window's tab. */
export const resetInfoTab = (): void => { try { sessionStorage.removeItem(CHAT_INFO.tabs.memoryKey); } catch { /* none */ } useInfoTab.setState({ tab: null }); };

type Layout = Pick<Prefs, 'infoTabOrder' | 'infoTabHidden'>;

/** Every tab in the person's order: the ones they placed first, then any other in the default order. */
export function orderedTabs(p: Pick<Layout, 'infoTabOrder'>): InfoTab[] {
  const placed = p.infoTabOrder.filter(isTab);
  return [...placed, ...INFO_TAB_IDS.filter((t) => !placed.includes(t))];
}

/**
 * The tabs shown, in order. Work is never hidden while something in it needs the person, and a master chat's own Work column replaces it.
 * At least one tab always shows.
 */
export function shownTabs(p: Layout, o: { masterWork: boolean; workNeedsYou: boolean }): InfoTab[] {
  const hidden = new Set(p.infoTabHidden);
  const all = orderedTabs(p).filter((t) => !(t === 'work' && o.masterWork));
  const shown = all.filter((t) => !hidden.has(t) || (t === 'work' && o.workNeedsYou));
  return shown.length > 0 ? shown : all.slice(0, 1);
}

export const hiddenTabs = (p: Layout, shown: readonly InfoTab[], masterWork: boolean): InfoTab[] => orderedTabs(p).filter((t) => !shown.includes(t) && !(t === 'work' && masterWork));

export const isDefaultInfoTabs = (p: Layout): boolean => p.infoTabOrder.length === 0 && p.infoTabHidden.length === 0;

/** Move one tab a step among the tabs that show (a hidden tab keeps its place). Only a difference from the default is stored. */
export function moveInfoTab(id: InfoTab, dir: -1 | 1, shown: readonly InfoTab[]): void {
  const { infoTabOrder, update } = usePrefs.getState();
  const order = orderedTabs({ infoTabOrder });
  const at = shown.indexOf(id);
  const other = shown[at + dir];
  if (at < 0 || other === undefined) return;
  const a = order.indexOf(id);
  const b = order.indexOf(other);
  [order[a], order[b]] = [order[b]!, order[a]!];
  update({ infoTabOrder: order.every((t, i) => t === INFO_TAB_IDS[i]) ? [] : order });
}
export function hideInfoTab(id: InfoTab): void {
  const { infoTabHidden, update } = usePrefs.getState();
  if (!infoTabHidden.includes(id)) update({ infoTabHidden: [...infoTabHidden, id] });
}
export function showInfoTab(id: InfoTab): void {
  const { infoTabHidden, update } = usePrefs.getState();
  update({ infoTabHidden: infoTabHidden.filter((t) => t !== id) });
}
export const resetInfoTabs = (): void => usePrefs.getState().update({ infoTabOrder: [], infoTabHidden: [] });
