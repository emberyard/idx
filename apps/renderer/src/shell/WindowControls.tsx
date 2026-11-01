import { WINDOW_PLACE, keysFor } from '#config';
import { AppWindow, ArrowRightToLine, ExternalLink, Lock, LockOpen, SquareArrowOutUpRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { preload } from '../host/preload';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { projectLabel } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';
import { placeTargets } from './placeMenu';

/**
 * ticket 182: where this project can go (another window, a new one) and the lock, in one visible header menu. ticket 230: the
 * project's name is its tab (the old second "name ▾" switcher beside the tabs repeated it), and the open-padlock button is gone:
 * the lock is this menu's, and the padlock shows only while the window IS locked (WindowLock).
 */
export function WindowMenuButton() {
  const actions = useActions();
  const store = useIdxStore();
  const anchor = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const projectId = useIdx((s) => s.activeProjectId);
  const kind = useIdx((s) => s.windowKind);
  const tabs = useIdx((s) => s.windowProjectIds.length);
  const locked = useIdx((s) => s.dedicatedProjectId !== null);
  const detached = useIdx((s) => s.windowRole === 'detached');
  if (kind === 'view' || !projectId) return null;
  const build = (): MenuEntry[] => {
    const s = store.getState();
    const p = s.projects[projectId];
    if (!p) return [];
    const t = placeTargets(s, projectId);
    return [
      { kind: 'label', id: 'l-move', label: `Move ${projectLabel(p)} to` },
      ...t.windows.map((w): MenuEntry => ({ kind: 'item', id: `mv-${w.id}`, label: w.label, icon: w.locked ? Lock : AppWindow, ...(w.locked ? { description: 'Locked: asks to unlock' } : {}),
        onSelect: () => void preload().moveProject(projectId, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })),
      ...(detached ? [{ kind: 'item' as const, id: 'reattach', label: WINDOW_PLACE.reattach, icon: ArrowRightToLine, description: WINDOW_PLACE.reattachDetail, onSelect: () => void actions.reattachProject(projectId) }] : []),
      { kind: 'item', id: 'mv-new', label: 'New window', icon: ExternalLink, keys: keysFor('palette.openNewWindow'), disabled: tabs < 2,
        ...(tabs < 2 ? { description: 'It is the only project in this window' } : {}), onSelect: () => void actions.openProjectWindow(projectId) },
      { kind: 'separator', id: 'sep-lock' },
      locked
        ? { kind: 'item', id: 'unlock', label: 'Unlock window', description: 'It can hold other projects again', icon: LockOpen, onSelect: () => void actions.setWindowLocked(false) }
        : { kind: 'item', id: 'lock', label: 'Lock window to this project', description: tabs === 1 ? 'It takes no other project' : 'Needs exactly one project in the window', icon: Lock, disabled: tabs !== 1, onSelect: () => void actions.setWindowLocked(true) },
    ];
  };
  return (
    <>
      <Tooltip label="Window: move this project, lock">
        <IconButton label="Window: move this project, lock" size="sm" variant="ghost-muted" aria-haspopup="menu" aria-expanded={open} className="app-no-drag"
          onClick={(e) => { anchor.current = e.currentTarget; void actions.refreshWindowLocks().catch(() => {}); setOpen(true); }}>
          <SquareArrowOutUpRight />
        </IconButton>
      </Tooltip>
      <DropdownMenu label="Window" entries={open ? build() : []} anchorRef={anchor} open={open} onOpenChange={setOpen} />
    </>
  );
}
