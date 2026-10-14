import { keysFor } from '#config';
import { AppWindow, ChevronDown, ExternalLink, Lock, LockOpen } from 'lucide-react';
import { useRef, useState } from 'react';
import { preload } from '../host/preload';
import { projectAccent } from '../lib/projectAccent';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { projectLabel } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, Tooltip, Truncate } from '../ui';
import { placeTargets } from './placeMenu';

/**
 * ticket 182: which project am I in, and how do I get to another. The project's name is large and always there, led by its
 * accent dot, with a chevron that says "this is a switcher"; click (or ⌘P) opens the quick switcher.
 */
export function ProjectSwitcher() {
  const actions = useActions();
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const view = useIdx((s) => s.view);
  if (!project || view === 'settings') return null;
  const label = `${projectLabel(project)}: switch project`;
  return (
    <Tooltip label="Switch project or chat" keys={keysFor('project.quickSwitch')} className="min-w-switcher-min max-w-sidebar">
      <button type="button" aria-label={label} data-project-switcher onClick={() => actions.setPaletteOpen(true, 'switch')}
        className="app-no-drag inline-flex h-control-sm min-w-0 max-w-full flex-1 items-center gap-2 rounded-control px-2 text-base font-semibold text-foreground transition-quick hover:bg-hover">
        <span aria-hidden data-accent-dot className="size-2 shrink-0 rounded-full" style={{ backgroundColor: projectAccent(project.id) }} />
        <Truncate text={projectLabel(project)} />
        <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
      </button>
    </Tooltip>
  );
}

/** ticket 182: where this project can go (another window, a new one) and the lock, in one visible header menu. */
export function WindowMenuButton() {
  const actions = useActions();
  const store = useIdxStore();
  const anchor = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const projectId = useIdx((s) => s.activeProjectId);
  const kind = useIdx((s) => s.windowKind);
  const tabs = useIdx((s) => s.windowProjectIds.length);
  const locked = useIdx((s) => s.dedicatedProjectId !== null);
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
          <AppWindow />
        </IconButton>
      </Tooltip>
      <DropdownMenu label="Window" entries={open ? build() : []} anchorRef={anchor} open={open} onOpenChange={setOpen} />
    </>
  );
}
