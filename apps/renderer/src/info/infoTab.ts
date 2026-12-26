import { CHAT_INFO, INFO_TAB_IDS, INFO_TABS_LAYOUT, type InfoTabId } from '#config';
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
  // ticket 1899: Outputs and Tools are parts of Overview and Context now.
  try { const v = sessionStorage.getItem(CHAT_INFO.tabs.memoryKey); const t = v ? INFO_TABS_LAYOUT.moved[v] ?? v : v; if (isTab(t)) return t; } catch { /* no storage */ }
  return null;
}

export const useInfoTab = create<{ tab: InfoTab | null; set(tab: InfoTab): void; /** ticket 2034: the tab the column draws now (null = no column), so the thread can fold what it shows. */ drawn: InfoTab | null; setDrawn(tab: InfoTab | null): void }>((set) => ({
  tab: read(),
  drawn: null,
  setDrawn: (drawn) => set({ drawn }),
  set: (tab) => {
    try { sessionStorage.setItem(CHAT_INFO.tabs.memoryKey, tab); } catch { /* no storage */ }
    set({ tab });
  },
}));

/** ticket 1899: the chat whose Overview lists every file it made ("Show all"); one chat at a time, in memory for this window. */
export const useMadeAll = create<{ chat: string | null; set(chat: string | null): void }>((set) => ({ chat: null, set: (chat) => set({ chat }) }));

/** Open Details at the full list of what a chat made. Asked for by a click, so a hidden Overview comes back. */
export function openMade(panes: { open(tab: 'info'): void }, chat: string): void {
  useMadeAll.getState().set(chat);
  showInfoTab('overview');
  useInfoTab.getState().set('overview');
  panes.open('info');
}

/** ticket 2034: open Details at what runs behind the chat (Overview lists the background tasks). Asked for by a click, so a hidden Overview comes back. */
export function openTasks(panes: { open(tab: 'info'): void }): void {
  showInfoTab('overview');
  useInfoTab.getState().set('overview');
  panes.open('info');
}

/** ticket 2006: a tab with nothing in it is not drawn. The tests of the tabs themselves turn this off. */
export const EMPTY_TABS_RULE = { on: true };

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
  if (infoTabHidden.includes(id)) update({ infoTabHidden: infoTabHidden.filter((t) => t !== id) });
}
export const resetInfoTabs = (): void => usePrefs.getState().update({ infoTabOrder: [], infoTabHidden: [] });
