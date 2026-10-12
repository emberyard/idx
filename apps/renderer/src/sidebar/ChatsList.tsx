import { keysFor, RENDERER } from '#config';
import { Archive, Ellipsis, ExternalLink, FolderInput, MessageSquare, Pencil, Pin, PinOff, SquarePen } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { formatAge, formatShortcut } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { type ChatRow, chatTitle, isProjectBusy, sidebarChats } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, StatusGlyph, Tooltip, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { glyphFor } from './status';

/** Open in own window, Pin / Unpin to strip, Rename, Save as project, Archive: the chat row's menu (hover ⋯ and right-click). */
function chatMenu(row: ChatRow, pinned: boolean, actions: ReturnType<typeof useActions>, rename: () => void): MenuEntry[] {
  const id = row.project.id;
  const sessionId = row.session?.id;
  return [
    // ticket 61: a quick chat opens in its own window (the chat's pop-out; ⌥⌘N does the same for the chat in front).
    ...(sessionId ? [{ kind: 'item', id: 'new-window', label: 'Open in own window', icon: ExternalLink, keys: keysFor('view.popOut'),
      onSelect: () => void actions.popOut({ kind: 'session', projectId: id, ref: { sessionId } }) } satisfies MenuEntry, { kind: 'separator', id: 'sep-window' } satisfies MenuEntry] : []),
    pinned
      ? { kind: 'item', id: 'unpin-strip', label: 'Unpin from strip', icon: PinOff, onSelect: () => actions.pinChat(id, false) }
      : { kind: 'item', id: 'pin-strip', label: 'Pin to strip', icon: Pin, onSelect: () => actions.pinChat(id, true) },
    { kind: 'item', id: 'rename', label: 'Rename…', icon: Pencil, onSelect: rename },
    { kind: 'item', id: 'promote', label: 'Save as project…', icon: FolderInput, onSelect: () => void actions.promoteProject(id) },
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
    <li className="group relative" data-menu-open={menuOpen || undefined}>
      <button type="button" aria-current={active || undefined} onClick={onOpen}
        onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
        onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } }}
        className={cn('flex min-h-row-slim w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left transition-quick',
          active ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
        <StatusGlyph kind={g.kind} label={g.label} />
        <Truncate text={title} className="text-sm font-medium text-sidebar-foreground" />
        <span className="ml-auto flex shrink-0 items-center gap-1 text-xs tabular-nums text-sidebar-muted-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0 group-data-[menu-open]:opacity-0">
          {pinned ? <Pin aria-label="Pinned to strip" className="size-icon-status" /> : null}
          {formatAge(now - row.lastAt)}
        </span>
      </button>
      <DropdownMenu label="Chat actions" align="end" open={menuOpen} onOpenChange={setMenuOpen}
        entries={menuOpen ? chatMenu(row, pinned, actions, () => setRenaming(true)) : []}
        trigger={(p) => (
          <IconButton {...p} ref={(el: HTMLButtonElement | null) => { p.ref(el); dots.current = el; }} label="Chat actions" size="xs" variant="ghost-muted"
            className={cn('absolute right-1.5 top-1.5 opacity-0 transition-quick group-hover:opacity-100 focus-visible:opacity-100', menuOpen && 'opacity-100')}>
            <Ellipsis />
          </IconButton>
        )} />
    </li>
  );
}

/**
 * Decision D1 (Claude Desktop "Recents"): every quick chat (⌘N sandbox), newest first, with status dots. Opening one
 * never adds a strip tab; "Pin to strip" does. The first `RENDERER.chatsList.visible` show until "Show all".
 */
/** `exclude`: a chat already shown above as its own session list (a quick chat with several sessions), listed once. */
export function ChatsList({ exclude }: { exclude?: string | undefined } = {}) {
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const hidden = useIdx((s) => s.pendingArchive);
  const pinnedChats = useIdx((s) => s.pinnedChats);
  const activeId = useIdx((s) => s.activeProjectId);
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  const [all, setAll] = useState(false);
  // Chats outside this window's strip were never loaded: one cross-project list (shared with Home's recents).
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  const rows = useMemo(
    () => sidebarChats({ projects, sessions, pendingArchive: hidden }).filter((r) => r.project.id !== exclude),
    [projects, sessions, hidden, exclude],
  );
  const max = RENDERER.chatsList.visible;
  // A chat waiting on you is always listed (the rail leaves quick chats to this list, ticket 59).
  const waiting = useIdx((s) => s.attention);
  const shown = useMemo(() => {
    if (all) return rows;
    const urgent = new Set(waiting.filter((a) => a.kind !== 'done').map((a) => a.projectId));
    return rows.filter((r, i) => i < max || urgent.has(r.project.id));
  }, [all, rows, max, waiting]);
  const open = (row: ChatRow) => void actions.openChat(row.project.id);
  return (
    <section aria-label="Chats" className="flex flex-col gap-0.5">
      <div className="flex h-control-sm items-center gap-1.5 px-2.5 text-xs font-medium text-sidebar-muted-foreground">
        <MessageSquare aria-hidden className="size-icon-sm" />
        <span className="flex-1">Chats{rows.length > 0 ? ` (${rows.length})` : ''}</span>
        <Tooltip label="New chat" keys={keysFor('chat.new')}>
          <IconButton label="New chat" size="xs" variant="ghost-muted" onClick={() => void actions.newChat()}><SquarePen /></IconButton>
        </Tooltip>
      </div>
      {rows.length === 0 ? (
        <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">Quick chats from {formatShortcut(keysFor('chat.new'))} show up here.</p>
      ) : (
        <ul aria-label="Chats" className="flex flex-col gap-0.5">
          {shown.map((row) => (
            <ChatRowView key={row.project.id} row={row} now={now} active={row.project.id === activeId}
              pinned={(pinnedChats ?? []).includes(row.project.id)} onOpen={() => open(row)} />
          ))}
        </ul>
      )}
      {rows.length > max ? (
        <button type="button" onClick={() => setAll(!all)}
          className="self-start rounded-md px-2.5 py-1 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
          {all ? 'Show fewer' : `Show all ${rows.length} chats…`}
        </button>
      ) : null}
    </section>
  );
}
