import { keysFor } from '#config';
import { ArrowDown, ArrowUp, ArrowUpToLine } from 'lucide-react';
import type { MenuEntry } from '../ui';
import { canMove, type MoveTo } from './manualOrder';

/**
 * ticket 298: the "Move to top / Move up / Move down" rows of a sidebar row's menu. Each is disabled where it would do nothing (the first
 * row cannot go up). Moving only reorders: it never archives or deletes, and the order is the user's until they move it again.
 */
export function moveEntries(visible: readonly string[], id: string, move: (to: MoveTo) => void): MenuEntry[] {
  const item = (key: string, label: string, to: MoveTo, icon: typeof ArrowUp, keys?: string): MenuEntry => ({
    kind: 'item', id: key, label, icon, ...(keys ? { keys } : {}), disabled: !canMove(visible, id, to), onSelect: () => move(to),
  });
  return [
    item('move-top', 'Move to top', 'top', ArrowUpToLine),
    item('move-up', 'Move up', 'up', ArrowUp, keysFor('sidebar.moveUp')),
    item('move-down', 'Move down', 'down', ArrowDown, keysFor('sidebar.moveDown')),
  ];
}
