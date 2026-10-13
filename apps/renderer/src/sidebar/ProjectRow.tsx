import { DAY_MS, keysFor, LISTS } from '#config';
import { Archive, ArrowDown, ArrowUp, ChevronRight, ExternalLink, FolderOpen, Pencil, Pin, PinOff, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { formatAge, formatShortcut } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { chatSections, projectLabel, projectChats, projectSummary, selectActiveSessionId } from '../store/selectors';
import { Badge, type MenuEntry, StatusGlyph, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { PROJECT_MIME } from '../shell/drag';
import { RowActions } from './RowActions';
import { SessionRow } from './SessionRow';
import { useStableOrder } from './stableOrder';

export function projectMenu(p: Project, actions: ReturnType<typeof useActions>, rename: () => void, pin?: { first: boolean; last: boolean }): MenuEntry[] {
  return [
    { kind: 'item', id: 'new-chat', label: 'New chat in this project', icon: Plus, keys: keysFor('session.new'),
      onSelect: () => void actions.newChatInProject(p.id) },
    { kind: 'item', id: 'new-window', label: 'Open in new window', icon: ExternalLink, onSelect: () => void actions.openProjectWindow(p.id) },
    p.pinned
      ? { kind: 'item', id: 'unpin', label: 'Unpin', icon: PinOff, onSelect: () => void actions.pinProject(p.id, false) }
      : { kind: 'item', id: 'pin', label: 'Pin to top', icon: Pin, onSelect: () => void actions.pinProject(p.id, true) },
    ...(p.pinned && pin && !pin.first ? [{ kind: 'item' as const, id: 'pin-up', label: 'Move up', icon: ArrowUp, onSelect: () => void actions.movePinnedProject(p.id, -1) }] : []),
    ...(p.pinned && pin && !pin.last ? [{ kind: 'item' as const, id: 'pin-down', label: 'Move down', icon: ArrowDown, onSelect: () => void actions.movePinnedProject(p.id, 1) }] : []),
    { kind: 'item', id: 'rename', label: 'Rename…', icon: Pencil, onSelect: rename },
    { kind: 'item', id: 'reveal', label: 'Reveal in Finder', icon: FolderOpen, onSelect: () => void preload().revealInFinder(p.path) },
    { kind: 'separator', id: 'sep-archive' },
    { kind: 'item', id: 'archive', label: 'Archive', description: 'Hide the project; its folder is kept', icon: Archive, onSelect: () => void actions.archiveProject(p.id) },
  ];
}

/**
 * ticket 66: one project in the sidebar. The row opens the project (its newest chat); the chevron expands it in place to
 * its chats, newest first, with "+ New chat in this project". Waiting chats are counted on the row (collapsed or not).
 * Hover: "Open in own window" and ⋯. Dragging the row out of the window opens the project in a new window (main tracks
 * the drop like a strip tab's tear-off).
 */
export function ProjectRow({ project, now, pin }: { project: Project; now: number; pin?: { first: boolean; last: boolean } }) {
  const actions = useActions();
  const expanded = useIdx((s) => s.nav.expanded.includes(project.id));
  const active = useIdx((s) => s.activeProjectId === project.id && s.view === 'chat');
  const activeSession = useIdx((s) => (s.activeProjectId === project.id ? selectActiveSessionId(s) : null));
  const sessions = useIdx((s) => s.sessions);
  const pending = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const summary = useMemo(() => projectSummary({ sessions, pendingArchive: pending, attention }, project), [sessions, pending, attention, project]);
  const chats = useMemo(() => (expanded ? projectChats({ sessions, pendingArchive: pending }, project.id) : []), [expanded, sessions, pending, project.id]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const dots = useRef<HTMLButtonElement | null>(null);
  // ticket 76: pinned chats, then active ones (capped); the rest are in the chat browser. Order never moves under the pointer.
  const sections = useMemo(() => chatSections(chats, { attention }, activeSession, now, { days: LISTS.activeDays, cap: LISTS.sidebarProjectChats, dayMs: DAY_MS }),
    [chats, attention, activeSession, now]);
  const byId = useMemo(() => new Map(chats.map((x) => [x.id, x])), [chats]);
  // Pin / Unpin is a deliberate move (applies at once); activity re-sorts wait (stableOrder).
  const pinnedOrder = useStableOrder(useMemo(() => sections.pinned.map((x) => x.id), [sections.pinned]));
  const order = useStableOrder(useMemo(() => sections.active.map((x) => x.id), [sections.active]));
  const shown = [...pinnedOrder, ...order].flatMap((id) => { const x = byId.get(id); return x ? [x] : []; });
  const open = () => { actions.toggleExpanded(project.id, true); void actions.openChat(project.id); };
  // Waiting: the count badge says it (no second marker); working: the dot.
  const status = summary.status === 'working' ? { kind: 'working' as const, label: 'Working' } : null;
  if (renaming) {
    return (
      <li className="flex min-h-row-slim items-center px-1">
        <InlineEdit value={project.name} label="Rename project" className="w-full" onDone={(next) => {
          setRenaming(false);
          if (next) void actions.renameProject(project.id, next);
          requestAnimationFrame(() => dots.current?.focus());
        }} />
      </li>
    );
  }
  return (
    <li className="flex flex-col" data-project-row={project.id} data-expanded={expanded || undefined}>
      <div className="group relative" data-menu-open={menuOpen || undefined}>
        <div className={cn('flex min-h-row-slim items-center rounded-md transition-quick', active && !activeSession ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
          <button type="button" aria-expanded={expanded} aria-label={expanded ? `Collapse ${project.name}` : `Expand ${project.name}`}
            onClick={() => actions.toggleExpanded(project.id)}
            className="flex h-row-slim w-6 shrink-0 items-center justify-center rounded-md text-sidebar-muted-foreground transition-quick hover:text-sidebar-foreground">
            <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', expanded && 'rotate-90')} />
          </button>
          <button type="button" aria-current={active || undefined} onClick={open}
            draggable
            onDragStart={(e) => { e.dataTransfer.setData(PROJECT_MIME, project.id); e.dataTransfer.effectAllowed = 'move'; preload().drag.start(project.id); }}
            onDragEnd={() => preload().drag.end()}
            onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
            onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } }}
            className="flex min-h-row-slim min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-2.5 text-left">
            <Truncate text={projectLabel(project)} className="text-sm font-medium text-sidebar-foreground" />
            {status ? <StatusGlyph kind={status.kind} label={status.label} /> : null}
            <span className="ml-auto flex min-w-13 shrink-0 items-center justify-end gap-1 text-xs tabular-nums text-sidebar-muted-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0 group-data-[menu-open]:opacity-0">
              {summary.waiting > 0 ? <Badge tone="warning"><span aria-label={`${summary.waiting} waiting on you`}>{summary.waiting}</span></Badge> : formatAge(now - summary.lastAt)}
            </span>
          </button>
        </div>
        <RowActions label="Project actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-1.5"
          onOpenWindow={() => void actions.openProjectWindow(project.id)} entries={() => projectMenu(project, actions, () => setRenaming(true), pin)} />
      </div>
      {expanded ? (
        <div className="ml-3 flex flex-col gap-0.5 border-l border-sidebar-border pl-1">
          {shown.map((x) => (
            <SessionRow key={x.id} session={x} now={now} active={active && activeSession === x.id}
              onSelect={() => void actions.openChat(project.id, x.id)} />
          ))}
          {chats.length > shown.length ? <ShowAllChats projectId={project.id} total={chats.length} /> : null}
          <button type="button" data-new-chat-in={project.id}
            title={`New chat in this project (${formatShortcut(keysFor('session.new'))})`}
            onClick={() => void actions.newChatInProject(project.id)}
            className="flex h-control-sm items-center gap-1.5 rounded-md px-2.5 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
            <Plus aria-hidden className="size-icon-sm" />New chat in this project
          </button>
        </div>
      ) : null}
    </li>
  );
}

/** ticket 76: opens the chat browser for this project (or for quick chats when `projectId` is null). */
export function ShowAllChats({ projectId, total }: { projectId: string | null; total: number }) {
  const actions = useActions();
  return (
    <button type="button" data-show-all-chats={projectId ?? 'quick'} onClick={() => actions.openBrowser({ kind: 'chats', projectId })}
      className="self-start rounded-md px-2.5 py-1 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
      {total === 1 ? 'Show 1 chat…' : `Show all ${total} chats…`}
    </button>
  );
}
