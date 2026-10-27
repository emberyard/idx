import { SIDEBAR_LAYOUT, type SidebarItemId, type SidebarSectionId } from '#config';
import { type ReactNode, useRef, useState } from 'react';
import { useActions } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { DropdownMenu, type MenuEntry } from '../ui';
import { moveSectionBy, sectionOrder, setItemShown } from './layout';

/**
 * ticket 617: the right-click menu of a sidebar section's header: Hide this (when the section can be hidden), Move section up / down (when it
 * can move) and Sidebar settings…. Wraps the section; a right-click anywhere on an element marked `data-section-head` inside opens it,
 * so chat rows keep their own menus.
 */
export function SectionMenu({ label, hideId, moveId, children }: { label: string; hideId?: SidebarItemId; moveId?: SidebarSectionId; children: ReactNode }) {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const order = usePrefs((p) => sectionOrder(p));
  const C = SIDEBAR_LAYOUT.copy;
  const at = moveId ? order.indexOf(moveId) : -1;
  const entries = (): MenuEntry[] => [
    ...(hideId ? [{ kind: 'item', id: 'hide-section', label: C.hide(label), onSelect: () => setItemShown(hideId, false) } satisfies MenuEntry] : []),
    ...(moveId ? [
      { kind: 'item', id: 'move-section-up', label: C.moveUp, disabled: at <= 0, onSelect: () => moveSectionBy(moveId, -1) } satisfies MenuEntry,
      { kind: 'item', id: 'move-section-down', label: C.moveDown, disabled: at < 0 || at >= order.length - 1, onSelect: () => moveSectionBy(moveId, 1) } satisfies MenuEntry,
    ] : []),
    { kind: 'separator', id: 'sep-section-settings' },
    { kind: 'item', id: 'sidebar-settings', label: C.openSettings, onSelect: () => actions.openSettings('general') },
  ];
  return (
    <div className="min-w-0" data-section-menu={hideId ?? moveId}
      onContextMenu={(e) => {
        const head = (e.target as Element).closest<HTMLElement>('[data-section-head], [data-fold-head]');
        if (!head || !e.currentTarget.contains(head)) return;
        e.preventDefault(); e.stopPropagation(); anchor.current = head; setOpen(true);
      }}>
      {children}
      <DropdownMenu label={C.sectionMenu(label)} entries={open ? entries() : []} anchorRef={anchor} open={open} onOpenChange={setOpen} />
    </div>
  );
}
