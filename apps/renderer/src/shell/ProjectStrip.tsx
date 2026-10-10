import { AppWindow, ExternalLink, Plus } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { isProjectBusy } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, StatusGlyph } from '../ui';
import { indexFromPointer, PROJECT_MIME } from './drag';

export function ProjectStrip() {
  const ids = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const windowId = useIdx((s) => s.windowId);
  const busy = useIdx((s) => ids.map((id) => isProjectBusy(s, id)).join(','));
  const actions = useActions();
  const client = useClient();
  const tabs = useRef<Record<string, HTMLElement | null>>({});
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [windows, setWindows] = useState<{ id: string; label: string }[]>([]);
  const busyList = busy.split(',');

  // Cross-window drag is owned by main (it tracks the OS cursor): start → drop(index) on any
  // window's strip → end. An end with no drop tears the project off into a new window.
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(PROJECT_MIME)) return;
    e.preventDefault();
    const rects = ids.map((pid) => tabs.current[pid]?.getBoundingClientRect() ?? { left: 0, width: 0 });
    preload().drag.drop(indexFromPointer(e.clientX, rects));
  };

  const openMenu = async (projectId: string, el: HTMLElement) => {
    menuAnchor.current = el;
    setMenuFor(projectId);
    const list = await client.call('window.list', {}).catch(() => []);
    setWindows(list.filter((w) => w.id !== windowId).map((w, i) => ({ id: w.id, label: `Window ${i + 2}` })));
  };
  const entries: MenuEntry[] = menuFor
    ? [
        { kind: 'item', id: 'new', label: 'Move to new window', icon: ExternalLink,
          onSelect: () => void preload().moveProject(menuFor, { kind: 'new-window', screenX: window.screenX + 40, screenY: window.screenY + 40 }) },
        ...windows.map((w): MenuEntry => ({ kind: 'item', id: w.id, label: `Move to ${w.label}`, icon: AppWindow,
          onSelect: () => void preload().moveProject(menuFor, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })),
      ]
    : [];

  return (
    <div className="flex items-center gap-1">
      <div
        role="tablist"
        aria-label="Projects"
        className="app-no-drag flex min-w-0 items-center gap-1 overflow-x-auto"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(PROJECT_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={onDrop}
      >
        {ids.map((id, i) => {
          const p = projects[id];
          if (!p) return null;
          const b = busyList[i];
          return (
            <button
              key={id}
              ref={(el) => { tabs.current[id] = el; }}
              type="button"
              role="tab"
              aria-selected={id === activeId}
              draggable
              onClick={() => void actions.openProject(id)}
              onContextMenu={(e) => { e.preventDefault(); void openMenu(id, e.currentTarget); }}
              onDragStart={(e) => {
                e.dataTransfer.setData(PROJECT_MIME, id);
                e.dataTransfer.effectAllowed = 'move';
                preload().drag.start(id);
              }}
              onDragEnd={() => preload().drag.end()}
              className={cn(
                'inline-flex h-control-sm max-w-sidebar items-center gap-1.5 rounded-control px-2.5 text-sm font-medium transition-quick',
                id === activeId ? 'bg-hover text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground',
              )}
            >
              <span className="truncate">{p.name}</span>
              {b === 'needs_you' ? <StatusGlyph kind="approval" label="Needs you" /> : null}
              {b === 'working' ? <StatusGlyph kind="working" label="Working" /> : null}
            </button>
          );
        })}
      </div>
      <IconButton label="Open a project" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.setPaletteOpen(true)}>
        <Plus />
      </IconButton>
      <DropdownMenu label="Project tab" entries={entries} anchorRef={menuAnchor} open={menuFor !== null} onOpenChange={(o) => !o && setMenuFor(null)} />
    </div>
  );
}
