import { keysFor, RENDERER } from '#config';
import { Archive, ChevronRight, FolderInput, Pencil, Pin, PinOff, SquarePen } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { type ChatRow, chatTitle, isProjectBusy, isWaitingOnYou, sidebarChats } from '../store/selectors';
import { Badge, IconButton, type MenuEntry, StatusGlyph, Tooltip, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { dragOutProps, RowActions } from './RowActions';
import { glyphFor } from './status';

/** Pin / Unpin to strip, Rename, Save as project, Archive: the quick chat's ⋯ menu (Open in own window sits beside it). */
function chatMenu(row: ChatRow, pinned: boolean, actions: ReturnType<typeof useActions>, rename: () => void): MenuEntry[] {
  const id = row.project.id;
  return [
    pinned
      ? { kind: 'item', id: 'unpin-strip', label: 'Unpin from strip', icon: PinOff, onSelect: () => actions.pinChat(id, false) }
      : { kind: 'item', id: 'pin-strip', label: 'Pin to strip', icon: Pin, onSelect: () => actions.pinChat(id, true) },
    { kind: 'item', id: 'rename', label: 'Rename…', icon: Pencil, onSelect: rename },
    { kind: 'item', id: 'promote', label: 'Save as project…', icon: FolderInput, onSelect: () => actions.openSaveAsProject(id) },
    { kind: 'separator', id: 'sep-archive' },
    { kind: 'item', id: 'archive', label: 'Archive', description: 'Hide the chat; its files are kept', icon: Archive, onSelect: () => void actions.archiveProject(id) },
  ];
}

function ChatRowView({ row, active, pinned, now, onOpen }: { row: ChatRow; active: boolean; pinned: boolean; now: number; onOpen: () => void }) {
  const actions = useActions();
  const busy = useIdx((s) => isProjectBusy(s, row.project.id));
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const dots = useRef<HTMLButtonElement | null>(null);
  const title = chatTitle(row);
  const g = busy === 'needs_you' ? glyphFor('needs_you') : busy === 'working' ? glyphFor('working') : glyphFor(row.session?.status ?? 'idle');
  const sessionId = row.session?.id;
  // ticket 61 / ticket 66: a quick chat opens in its own window (the chat's pop-out; ⌥⌘N does the same for the chat in front).
  const openWindow = sessionId ? () => void actions.popOut({ kind: 'session', projectId: row.project.id, ref: { sessionId } }) : undefined;
  if (renaming) {
    return (
      <li className="flex min-h-row-slim items-center px-1">
        <InlineEdit value={title} label="Rename chat" className="w-full" onDone={(next) => {
          setRenaming(false);
          if (next) void (row.session ? actions.renameSession(row.session.id, next) : actions.renameProject(row.project.id, next));
          requestAnimationFrame(() => dots.current?.focus());
        }} />
      </li>
    );
  }
  return (
    <li className="group relative" data-menu-open={menuOpen || undefined} data-quick-chat={row.project.id}>
      <button type="button" aria-current={active || undefined} onClick={onOpen}
        {...(openWindow ? dragOutProps(title, openWindow) : {})}
        onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
        onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } }}
        className={cn('flex min-h-row-slim w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left transition-quick',
          active ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
        <StatusGlyph kind={g.kind} label={g.label} />
        <Truncate text={title} className="text-sm font-medium text-sidebar-foreground" />
        <span className="ml-auto flex min-w-13 shrink-0 items-center justify-end gap-1 text-xs tabular-nums text-sidebar-muted-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0 group-data-[menu-open]:opacity-0">
          {pinned ? <Pin aria-label="Pinned to strip" className="size-icon-status" /> : null}
          {formatAge(now - row.lastAt)}
        </span>
      </button>
      <RowActions label="Chat actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-1.5"
        onOpenWindow={openWindow} entries={() => chatMenu(row, pinned, actions, () => setRenaming(true))} />
    </li>
  );
}

/**
 * ticket 66: the sidebar's Quick chats (chats with no project), newest first, under the projects. Collapsed by default;
 * open, it shows the last `RENDERER.nav.quickChatsVisible` until "Show all". A quick chat waiting on you is always
 * listed, collapsed or not, and counted on the header. Open/closed and "Show all" persist per window.
 */
export function ChatsList() {
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const hidden = useIdx((s) => s.pendingArchive);
  const pinnedChats = useIdx((s) => s.pinnedChats);
  const activeId = useIdx((s) => s.activeProjectId);
  const open = useIdx((s) => s.nav.quickOpen);
  const all = useIdx((s) => s.nav.quickAll);
  const attention = useIdx((s) => s.attention);
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  // Chats outside this window's strip were never loaded: one cross-project list (shared with Home).
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  const rows = useMemo(() => sidebarChats({ projects, sessions, pendingArchive: hidden }), [projects, sessions, hidden]);
  const urgent = useMemo(() => {
    const ids = new Set(attention.filter(isWaitingOnYou).map((a) => a.projectId));
    for (const r of rows) if (r.session && (r.session.status === 'needs_you' || r.session.status === 'error')) ids.add(r.project.id);
    return ids;
  }, [attention, rows]);
  const waiting = rows.filter((r) => urgent.has(r.project.id)).length;
  const max = RENDERER.nav.quickChatsVisible;
  // The quick chat in front is always listed too, so the row it was opened from never disappears.
  const shown = open
    ? (all ? rows : rows.filter((r, i) => i < max || urgent.has(r.project.id) || r.project.id === activeId))
    : rows.filter((r) => urgent.has(r.project.id) || r.project.id === activeId);
  return (
    <section aria-label="Quick chats" className="flex flex-col gap-0.5">
      <div className="group/header flex h-control-sm items-center gap-1 pr-1">
        <button type="button" aria-expanded={open} onClick={() => actions.setNav({ quickOpen: !open })}
          className="flex h-control-sm min-w-0 flex-1 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-sidebar-muted-foreground transition-quick hover:text-sidebar-foreground">
          <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 transition-quick', open && 'rotate-90')} />
          <span>Quick chats</span>
          {!open && rows.length > 0 ? <span className="tabular-nums text-sidebar-subtle-foreground">{rows.length}</span> : null}
          {waiting > 0 ? <span className="ml-1"><Badge tone="warning">{waiting} waiting</Badge></span> : null}
        </button>
        <Tooltip label="New quick chat" keys={keysFor('chat.new')}>
          <IconButton label="New quick chat" size="xs" variant="ghost-muted" onClick={() => void actions.newChat()}><SquarePen /></IconButton>
        </Tooltip>
      </div>
      {open && rows.length === 0 ? (
        <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">A chat with no project. Type on Home to start one.</p>
      ) : null}
      {shown.length > 0 ? (
        <ul aria-label="Quick chats" className="flex flex-col gap-0.5">
          {shown.map((row) => (
            <ChatRowView key={row.project.id} row={row} now={now} active={row.project.id === activeId}
              pinned={(pinnedChats ?? []).includes(row.project.id)} onOpen={() => void actions.openChat(row.project.id)} />
          ))}
        </ul>
      ) : null}
      {open && rows.length > max ? (
        <button type="button" onClick={() => actions.setNav({ quickAll: !all })}
          className="self-start rounded-md px-2.5 py-1 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      ) : null}
    </section>
  );
}
