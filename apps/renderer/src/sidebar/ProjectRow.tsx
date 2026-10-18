import { DAY_MS, keysFor, LISTS, NEEDS_YOU } from '#config';
import { ChevronRight, Pin, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import { useOpenInEntries } from '../lib/editor';
import { SandboxBadge } from '../shell/PlaceIcon';
import { placeMenu, placeNoun, placeTargets } from '../shell/placeMenu';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { formatAge, formatShortcut } from '../lib/format';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { chatSections, projectLabel, projectChats, projectSummary, selectActiveSessionId } from '../store/selectors';
import { Badge, StatusGlyph, Truncate } from '../ui';
import { glyphFor } from './status';
import { InlineEdit } from '../ui/InlineEdit';
import { PROJECT_MIME } from '../shell/drag';
import { RowActions, disarmDrag, pressToDrag } from './RowActions';
import { SessionRow } from './SessionRow';
import type { MoveTo } from './manualOrder';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, reorderDrag, type RowReorder, useReorderTarget } from './reorder';
import { useChatOrder } from './useChatOrder';

/**
 * ticket 66: one project in the sidebar. The row opens the project (its newest chat); the chevron expands it in place to
 * its chats, newest first, with "+ New chat in this project". Waiting chats are counted on the row (collapsed or not).
 * Hover: "Open in own window" and ⋯. Dragging the row out of the window opens the project in a new window (main tracks
 * the drop like a strip tab's tear-off).
 */
/** `reorder` (ticket 298): the group this project sits in and the group as shown (Pinned, or the active ones). */
export function ProjectRow({ project, now, reorder }: { project: Project; now: number; reorder?: RowReorder }) {
  const actions = useActions();
  const store = useIdxStore();
  const openIn = useOpenInEntries();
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
  const chatOrder = useChatOrder(project.id, sections);
  const shown = [...chatOrder.pinnedIds.map((id) => ({ id, group: chatOrder.pinned })), ...chatOrder.recentIds.map((id) => ({ id, group: chatOrder.recent }))].flatMap(({ id, group }) => { const x = byId.get(id); return x ? [{ x, group }] : []; });
  const move = (id: string, to: MoveTo) => { if (reorder) moveInList(actions, reorder.list, reorder.visible, id, to); };
  const target = useReorderTarget(reorder, project.id, move);
  // ticket 165: ⌘-click opens it in a new window, ⌥-click brings it here (it moves; one project, one window).
  const open = (e: { metaKey: boolean; altKey: boolean }) => {
    if (e.metaKey) { void actions.openProjectWindow(project.id); return; }
    if (e.altKey) { void actions.bringProjectHere(project.id); return; }
    void actions.openChat(project.id);
  };
  // ticket 295: a closed line = status dot (Needs you / Working / Idle, hover says which), name, chats waiting on you, time.
  const dot = glyphFor(summary.status === 'waiting' ? 'needs_you' : summary.status === 'working' ? 'working' : 'idle');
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
      <div className={cn('group relative', DROP_LINE)} data-menu-open={menuOpen || undefined} {...target}>
        <div className={cn('flex min-h-row-slim items-center rounded-md transition-quick', active && !activeSession ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
          <button type="button" aria-expanded={expanded} aria-label={expanded ? `Collapse ${projectLabel(project)}` : `Expand ${projectLabel(project)}`} title={expanded ? 'Hide its chats' : 'Show its chats (→)'}
            onClick={() => actions.toggleExpanded(project.id)}
            className="flex h-row-slim w-8 shrink-0 items-center justify-center rounded-md text-sidebar-muted-foreground transition-quick hover:text-sidebar-foreground">
            <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', expanded && 'rotate-90')} />
          </button>
          <button type="button" data-project-open aria-current={active || undefined} onClick={open}
            {...pressToDrag}
            onDragStart={(e) => { e.dataTransfer.setData(PROJECT_MIME, project.id); e.dataTransfer.effectAllowed = 'move'; if (reorder) reorderDrag.start(reorder.list, project.id); preload().drag.start(project.id); }}
            onDragEnd={(e) => { disarmDrag(e); reorderDrag.end(); preload().drag.end(); }}
            onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
            onKeyDown={(e) => {
              if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); return; }
              // ticket 249: → opens the project's chats in place, ← closes them (the chevron does the same with the mouse).
              if (e.key === 'ArrowRight' && !expanded) { e.preventDefault(); actions.toggleExpanded(project.id, true); }
              else if (e.key === 'ArrowLeft' && expanded) { e.preventDefault(); actions.toggleExpanded(project.id, false); }
            }}
            className="flex min-h-row-slim min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-2.5 text-left">
            <StatusGlyph kind={dot.kind} label={dot.label} />
            {' '}
            <Truncate text={projectLabel(project)} className="text-sm font-medium text-sidebar-foreground" />
            <SandboxBadge project={project} />
            {project.pinned ? <Pin aria-label="Pinned" role="img" className="size-icon-status shrink-0 text-sidebar-muted-foreground"><title>Pinned: stays in the order you set</title></Pin> : null}
            <span className="ml-auto flex min-w-13 shrink-0 items-center justify-end gap-1.5 text-xs tabular-nums text-sidebar-muted-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0 group-data-[menu-open]:opacity-0">
              {summary.waiting > 0 ? <Badge tone="warning"><span aria-label={NEEDS_YOU.count(summary.waiting)} title={NEEDS_YOU.count(summary.waiting)}>{summary.waiting}</span></Badge> : null}
              {' '}<span title="Last activity">{formatAge(now - summary.lastAt)}</span>
            </span>
          </button>
        </div>
        <RowActions label="Project actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-1.5"
          onOpenWindow={() => void actions.openProjectWindow(project.id)} entries={() => placeMenu(project, actions, { rename: () => setRenaming(true), ...(reorder ? { move: moveEntries(reorder.visible, project.id, (to) => move(project.id, to)) } : {}), openIn, places: placeTargets(store.getState(), project.id) })} />
      </div>
      {expanded ? (
        <div className="ml-3 flex flex-col gap-0.5 border-l border-sidebar-border pl-1">
          {shown.map(({ x, group }) => (
            <SessionRow key={x.id} session={x} now={now} active={active && activeSession === x.id} reorder={group}
              onSelect={() => void actions.openChat(project.id, x.id)} />
          ))}
          {chats.length > shown.length ? <ShowAllChats projectId={project.id} total={chats.length} /> : null}
          <button type="button" data-new-chat-in={project.id} aria-label={`New chat in ${projectLabel(project)}`}
            title={`New chat in this ${placeNoun(project)} (${formatShortcut(keysFor('session.new'))})`}
            onClick={() => void actions.newChatInProject(project.id)}
            className="flex h-control-sm items-center gap-1.5 rounded-md px-2.5 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
            <Plus aria-hidden className="size-icon-sm" />New chat in this {placeNoun(project)}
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
      {total === 1 ? 'All 1 chat' : `All ${total} chats`}
    </button>
  );
}
