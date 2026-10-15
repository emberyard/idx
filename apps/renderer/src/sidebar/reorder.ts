import { type DragEvent, useCallback, useState } from 'react';
import type { Actions } from '../store/actions';
import type { MoveTo } from './manualOrder';

/**
 * ticket 298: reordering in the sidebar, three ways to the same result: drag a row onto another row of its own group, the row menu
 * (Move to top / up / down), and ⌘⌥↑ / ⌘⌥↓. A group is named by a list key; a row carries `data-reorder-list` + `data-reorder-id`, so the
 * DOM order is the order shown and the keyboard needs no registry.
 *
 *   projects:pinned        Pinned projects (their rank is the host's, shared by every window)
 *   projects:active        the other active projects (manual list per window)
 *   chats:<projectId>:pinned | chats:<projectId>:recent   one project's chats
 *   quick                  Quick chats
 */
export const reorderKeys = {
  pinnedProjects: 'projects:pinned',
  activeProjects: 'projects:active',
  chats: (projectId: string, group: 'pinned' | 'recent') => `chats:${projectId}:${group}`,
  quick: 'quick',
} as const;

/** Moves `id` inside the group `list` (`visible` = the group as shown). */
export function moveInList(actions: Pick<Actions, 'moveManual' | 'movePinnedProjectTo'>, list: string, visible: readonly string[], id: string, to: MoveTo): void {
  if (list === reorderKeys.pinnedProjects) { void actions.movePinnedProjectTo(id, to); return; }
  if (list === reorderKeys.activeProjects) { actions.moveManual({ kind: 'projects' }, visible, id, to); return; }
  if (list === reorderKeys.quick) { actions.moveManual({ kind: 'quick' }, visible, id, to); return; }
  const m = /^chats:(.+):(pinned|recent)$/.exec(list);
  if (m) actions.moveManual({ kind: 'chats', projectId: m[1]! }, visible, id, to);
}

/** The row the keyboard acts on: the focused sidebar row, else the row of `fallbackId` (the chat in front), and its group in DOM order. */
export function reorderTargetNow(fallbackId: string | null): { list: string; id: string; visible: string[] } | null {
  const focused = document.activeElement instanceof Element ? document.activeElement.closest<HTMLElement>('[data-reorder-id]') : null;
  const row = focused ?? (fallbackId ? document.querySelector<HTMLElement>(`[data-reorder-id="${CSS.escape(fallbackId)}"]`) : null);
  const list = row?.dataset.reorderList;
  const id = row?.dataset.reorderId;
  if (!row || !list || !id) return null;
  const visible = [...document.querySelectorAll<HTMLElement>('[data-reorder-list]')].filter((e) => e.dataset.reorderList === list).map((e) => e.dataset.reorderId!);
  return { list, id, visible };
}

/** The drag in flight (one at a time, this window only). A drag out of the window keeps its tear-off behaviour. */
let dragging: { list: string; id: string } | null = null;
export const reorderDrag = {
  start(list: string, id: string) { dragging = { list, id }; },
  end() { dragging = null; },
};

/** The group a row belongs to, for the row and its drop target. */
export interface RowReorder { list: string; visible: readonly string[] }

/** Drop-target handlers for one row: an insertion line above or below it while a row of the same group is over it. */
export function useReorderTarget(r: RowReorder | undefined, id: string, move: (movedId: string, to: MoveTo) => void) {
  const [edge, setEdge] = useState<'above' | 'below' | null>(null);
  const over = useCallback((e: DragEvent<HTMLElement>) => {
    if (!r || !dragging || dragging.list !== r.list || dragging.id === id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const box = e.currentTarget.getBoundingClientRect();
    setEdge(e.clientY < box.top + box.height / 2 ? 'above' : 'below');
  }, [r, id]);
  const drop = useCallback((e: DragEvent<HTMLElement>) => {
    if (!r || !dragging || dragging.list !== r.list || dragging.id === id) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const above = e.clientY < box.top + box.height / 2;
    const moved = dragging.id;
    dragging = null;
    setEdge(null);
    move(moved, above ? { before: id } : { after: id });
  }, [r, id, move]);
  return {
    'data-drop': edge ?? undefined,
    ...(r ? { 'data-reorder-list': r.list, 'data-reorder-id': id } : {}),
    onDragOver: over,
    onDragLeave: () => setEdge(null),
    onDrop: drop,
  };
}

/** The insertion line: a thin bar at the row's top or bottom edge (tokens only). */
export const DROP_LINE = 'data-[drop=above]:before:absolute data-[drop=above]:before:inset-x-1 data-[drop=above]:before:-top-px data-[drop=above]:before:h-0.5 data-[drop=above]:before:rounded-full data-[drop=above]:before:bg-ring '
  + 'data-[drop=below]:after:absolute data-[drop=below]:after:inset-x-1 data-[drop=below]:after:-bottom-px data-[drop=below]:after:h-0.5 data-[drop=below]:after:rounded-full data-[drop=below]:after:bg-ring';
