import { AppWindow, Archive, Code, ExternalLink, Folder, FolderInput, FolderOpen, MessageSquare, Pencil, Plus, SquareTerminal } from 'lucide-react';
import { type DragEvent, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useClient, useIdx } from '../store/context';
import { isProjectBusy, stripProjectIds } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, StatusGlyph } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { indexFromPointer, PROJECT_MIME } from './drag';
import { windowLabel } from './windowLabel';

export function ProjectStrip() {
  const ids = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const windowId = useIdx((s) => s.windowId);
  const { repos, sandboxes } = useMemo(() => stripProjectIds(ids, projects), [ids, projects]);
  const ordered = useMemo(() => [...repos, ...sandboxes], [repos, sandboxes]);
  const busy = useIdx((s) => ordered.map((id) => isProjectBusy(s, id)).join(','));
  const actions = useActions();
  const client = useClient();
  const tabs = useRef<Record<string, HTMLElement | null>>({});
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [windows, setWindows] = useState<{ id: string; label: string }[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  // After an inline rename the tab takes focus back (keyboard users stay on the strip).
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    tabs.current[refocus.current]?.focus();
    refocus.current = null;
  }, [renaming]);
  const busyList = busy.split(',');

  // Cross-window drag is owned by main (it tracks the OS cursor): start → drop(index) on any
  // window's strip → end. An end with no drop tears the project off into a new window.
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(PROJECT_MIME)) return;
    e.preventDefault();
    // The pointer lands between visible tabs; main wants an index into the window's own project list.
    const rects = ordered.map((pid) => tabs.current[pid]?.getBoundingClientRect() ?? { left: 0, width: 0 });
    const at = indexFromPointer(e.clientX, rects);
    const target = ordered[at];
    preload().drag.drop(target === undefined ? ids.length : ids.indexOf(target));
  };

  const openMenu = async (projectId: string, el: HTMLElement) => {
    menuAnchor.current = el;
    setMenuFor(projectId);
    const list = await client.call('window.list', {}).catch(() => []);
    setWindows(list.flatMap((w, i) => (w.id === windowId ? [] : [{ id: w.id, label: windowLabel(w.projectIds, projects, i + 1) }])));
  };
  const menuProject = menuFor ? projects[menuFor] : undefined;
  const openTerminalIn = async (projectId: string) => {
    if (activeId !== projectId) await actions.openProject(projectId);
    await actions.openTerminal();
  };
  const entries: MenuEntry[] = menuFor
    ? [
        { kind: 'item', id: 'rename', label: 'Rename…', icon: Pencil, onSelect: () => setRenaming(menuFor) },
        { kind: 'item', id: 'reveal', label: 'Reveal in Finder', icon: FolderOpen, onSelect: () => void preload().revealInFinder(menuProject?.path ?? '') },
        { kind: 'item', id: 'editor', label: 'Open in editor', icon: Code, onSelect: () => void preload().openInEditor(menuProject?.path ?? '', 'cursor') },
        { kind: 'item', id: 'terminal', label: 'Open terminal here', icon: SquareTerminal, onSelect: () => void openTerminalIn(menuFor) },
        ...(menuProject?.kind === 'sandbox'
          ? [{ kind: 'item', id: 'promote', label: 'Promote to folder…', icon: FolderInput, onSelect: () => void actions.promoteProject(menuFor) } satisfies MenuEntry]
          : []),
        { kind: 'separator', id: 'sep-move' },
        { kind: 'item', id: 'new', label: 'Move to new window', icon: ExternalLink,
          onSelect: () => void preload().moveProject(menuFor, { kind: 'new-window', screenX: window.screenX + 40, screenY: window.screenY + 40 }) },
        ...windows.map((w): MenuEntry => ({ kind: 'item', id: w.id, label: `Move to ${w.label}`, icon: AppWindow,
          onSelect: () => void preload().moveProject(menuFor, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })),
        { kind: 'separator', id: 'sep-archive' },
        { kind: 'item', id: 'archive', label: 'Archive', description: 'Hide from the strip; the folder is kept', icon: Archive,
          onSelect: () => void actions.archiveProject(menuFor) },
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
        {ordered.map((id, i) => {
          const p = projects[id];
          if (!p) return null;
          const b = busyList[i];
          const sandbox = p.kind === 'sandbox';
          const Icon = sandbox ? MessageSquare : Folder;
          return (
            <Fragment key={id}>
            {sandbox && i === repos.length && repos.length > 0 ? (
              <div role="separator" aria-orientation="vertical" aria-label="Chats" className="mx-1 h-icon w-hairline shrink-0 bg-border" />
            ) : null}
            {renaming === id ? (
              <InlineEdit
                value={p.name}
                label="Rename project"
                className="w-menu-min"
                onDone={(name) => {
                  refocus.current = id;
                  setRenaming(null);
                  if (name) void actions.renameProject(id, name);
                }}
              />
            ) : (
            <button
              ref={(el) => { tabs.current[id] = el; }}
              type="button"
              role="tab"
              aria-selected={id === activeId}
              draggable
              onClick={() => void actions.openProject(id)}
              onContextMenu={(e) => { e.preventDefault(); void openMenu(id, e.currentTarget); }}
              onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); void openMenu(id, e.currentTarget); } }}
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
              <Icon aria-hidden data-kind={p.kind} className="size-icon-sm shrink-0 text-muted-foreground" />
              <span className="truncate">{p.name}</span>
              {b === 'needs_you' ? <StatusGlyph kind="approval" label="Needs you" /> : null}
              {b === 'working' ? <StatusGlyph kind="working" label="Working" /> : null}
            </button>
            )}
            </Fragment>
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
