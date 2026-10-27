import { SIDEBAR_ITEMS, SIDEBAR_LAYOUT, type SidebarItemId, type SidebarSectionId } from '#config';
import { type Prefs, usePrefs } from '../theme/prefs';

/**
 * ticket 617 sidebar layout: what is shown, what is folded and the order of the movable sections. The table is `SIDEBAR_ITEMS` /
 * `SIDEBAR_LAYOUT` in config.ts; the preferences hold only the differences, so a new row needs no migration and Reset clears them.
 */
type Layout = Pick<Prefs, 'sidebarItems' | 'sidebarFolds' | 'sidebarOrder'>;

const ITEM = new Map<string, (typeof SIDEBAR_ITEMS)[number]>(SIDEBAR_ITEMS.map((i) => [i.id, i]));
export const sidebarItem = (id: SidebarItemId): (typeof SIDEBAR_ITEMS)[number] => ITEM.get(id)!;

export const itemShown = (p: Pick<Layout, 'sidebarItems'>, id: SidebarItemId): boolean => p.sidebarItems[id] ?? sidebarItem(id).default;
export const foldOpen = (p: Pick<Layout, 'sidebarFolds'>, id: string): boolean => p.sidebarFolds[id] ?? SIDEBAR_LAYOUT.folds[id] ?? true;
export const sectionOrder = (p: Pick<Layout, 'sidebarOrder'>): readonly SidebarSectionId[] => (p.sidebarOrder ?? SIDEBAR_LAYOUT.movable) as readonly SidebarSectionId[];
/** True when nothing differs from the calm defaults (Reset has nothing to do). */
export const isDefaultLayout = (p: Layout): boolean => Object.keys(p.sidebarItems).length === 0 && Object.keys(p.sidebarFolds).length === 0 && p.sidebarOrder === null;

/** `id` moved one place up (-1) or down (+1). Returns the stored form: null when it is the default order. */
export function moveSection(order: readonly SidebarSectionId[], id: SidebarSectionId, by: -1 | 1): string[] | null {
  const at = order.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= order.length) return order.join() === SIDEBAR_LAYOUT.movable.join() ? null : [...order];
  const next = [...order];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next.join() === SIDEBAR_LAYOUT.movable.join() ? null : next;
}

export const useItemShown = (id: SidebarItemId): boolean => usePrefs((p) => itemShown(p, id));
export function useSidebarFold(id: string): { open: boolean; set(open: boolean): void } {
  const open = usePrefs((p) => foldOpen(p, id));
  return { open, set: (v) => setFold(id, v) };
}

export function setItemShown(id: SidebarItemId, shown: boolean): void {
  const { sidebarItems, update } = usePrefs.getState();
  const next = { ...sidebarItems };
  if (shown === sidebarItem(id).default) delete next[id]; else next[id] = shown;
  update({ sidebarItems: next });
}
export function setFold(id: string, open: boolean): void {
  const { sidebarFolds, update } = usePrefs.getState();
  const next = { ...sidebarFolds };
  if (open === (SIDEBAR_LAYOUT.folds[id] ?? true)) delete next[id]; else next[id] = open;
  update({ sidebarFolds: next });
}
export function moveSectionBy(id: SidebarSectionId, by: -1 | 1): void {
  usePrefs.getState().update({ sidebarOrder: moveSection(sectionOrder(usePrefs.getState()), id, by) });
}
export function resetSidebarLayout(): void {
  usePrefs.getState().update({ sidebarItems: {}, sidebarFolds: {}, sidebarOrder: null });
}
