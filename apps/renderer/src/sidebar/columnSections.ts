import { SIDEBAR_COLUMN, type SidebarItemId, type SidebarSection } from '#config';
import { create } from 'zustand';
import { useEffect } from 'react';
import { useIdx } from '../store/context';
import { isListedProject, isQuickChat, selectActiveSessionId } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { reorderDrag } from './reorder';
import { itemShown, setItemShown, setFold, foldOpen } from './layout';

/**
 * ticket 1563: the two sections of the one sidebar column (Chats, Projects): order, hide (a row of `SIDEBAR_ITEMS`), fold, and the open that the chat in
 * front asks for once. Only differences from the defaults are stored (`prefs.sidebarSectionOrder`, `sidebarItems`, `sidebarFolds`).
 */
export const SECTION_ITEM: Readonly<Record<SidebarSection, SidebarItemId>> = { chats: 'chatsSection', projects: 'projectsSection' };

export const orderOf = (stored: readonly SidebarSection[]): readonly SidebarSection[] => (stored.length === SIDEBAR_COLUMN.sections.length ? stored : SIDEBAR_COLUMN.sections);
export const useSectionOrder = (): readonly SidebarSection[] => orderOf(usePrefs((p) => p.sidebarSectionOrder));
export const useSectionShown = (id: SidebarSection): boolean => usePrefs((p) => itemShown(p, SECTION_ITEM[id]));

/** Move a section one place up (-1) or down (1). Stores nothing when the result is the default order. */
export function moveSection(id: SidebarSection, dir: -1 | 1): void {
  const order = [...orderOf(usePrefs.getState().sidebarSectionOrder)];
  const i = order.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j]!, order[i]!];
  const isDefault = order.every((x, k) => x === SIDEBAR_COLUMN.sections[k]);
  usePrefs.getState().update({ sidebarSectionOrder: isDefault ? [] : order });
}
export const hideSection = (id: SidebarSection): void => setItemShown(SECTION_ITEM[id], false);

/**
 * The open that the chat in front asks for: when the chat in front CHANGES to one inside a folded section, that section opens. It is not the person's choice:
 * nothing is stored, and the person's own fold click puts it away again (it stays away until another chat comes to the front).
 */
export const useForcedOpen = create<{ forced: Record<SidebarSection, string | null> }>(() => ({ forced: { chats: null, projects: null } }));

export function useSectionOpen(id: SidebarSection): { open: boolean; set(open: boolean): void; stored: boolean } {
  const stored = usePrefs((p) => foldOpen(p, id));
  const forced = useForcedOpen((s) => s.forced[id] !== null);
  return {
    stored,
    open: stored || forced,
    set: (v) => {
      if (!v && forced) useForcedOpen.setState((s) => ({ forced: { ...s.forced, [id]: null } }));
      if (v !== stored) setFold(id, v);
    },
  };
}

/** Runs once in the sidebar: a chat that comes to the front inside a folded section opens that section (not stored). A drag in the sidebar never triggers it. */
export function useFrontChatOpensSection(): void {
  // one primitive: "<chat id>|<section>" or ''
  const key = useIdx((s): string => {
    if (s.view !== 'chat' || !s.activeProjectId) return '';
    const sid = selectActiveSessionId(s);
    const p = s.projects[s.activeProjectId];
    if (!sid || !p) return '';
    return `${sid}|${isQuickChat(p) ? 'chats' : isListedProject(p) ? 'projects' : ''}`;
  });
  useEffect(() => {
    if (!key) return;
    const section = key.split('|')[1] as SidebarSection | '';
    if (!section || reorderDrag.active()) return;
    const stored = foldOpen(usePrefs.getState(), section);
    useForcedOpen.setState((s) => ({ forced: { ...s.forced, [section]: stored ? null : key } }));
  }, [key]);
}
