import { DAY_MS, keysFor, LISTS, RENDERER } from '#config';
import { Archive, ArchiveRestore, ExternalLink, Folder, Pencil, Pin, PinOff, Search } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Project, Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge, formatShortcut } from '../lib/format';
import { useNow } from '../lib/useNow';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { browseProjects, type BrowserSort, type ChatRow, chatTitle, projectInfos, type ProjectInfo, projectLabel, sessionLabel, sidebarChats } from '../store/selectors';
import type { BrowserSpec } from '../store/store';
import { Badge, Button, Dialog, IconButton, Segmented, StatusGlyph, Tooltip, Truncate, VirtualList, type VirtualListHandle } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { chatSecondary, previewOf } from './chatLabel';

/** ticket 76: every menu and list offers this explicitly. */
export const OPEN_NEW_WINDOW = 'Open in new window';

const SORTS: ReadonlyArray<{ id: BrowserSort; label: string }> = [{ id: 'recent', label: 'Recent' }, { id: 'name', label: 'Name' }, { id: 'status', label: 'Status' }];

/** The last two folders of a path ("…/code/site"); the full path is the tooltip. */
export function shortPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length <= 2 ? path : `…/${parts.slice(-2).join('/')}`;
}

function statusText(i: Pick<ProjectInfo, 'status' | 'waiting'>): string {
  if (i.status === 'waiting') return i.waiting === 1 ? 'Waiting on you' : `${i.waiting} waiting on you`;
  return i.status === 'working' ? 'Working' : 'Idle';
}

/** Search box + sort radios shared by both browsers. ↑/↓/↵/⌘↵ are handled by the caller's onKeyDown. */
function ListHeader({ label, query, setQuery, sort, setSort, onKeyDown, extra, autoFocus, count }: {
  label: string; query: string; setQuery(q: string): void; sort: BrowserSort; setSort(s: BrowserSort): void;
  onKeyDown(e: KeyboardEvent<HTMLInputElement>): void; extra?: ReactNode; autoFocus?: boolean; count: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
      <label className="relative flex min-w-0 flex-1 items-center">
        <Search aria-hidden className="pointer-events-none absolute left-2 size-icon-sm text-subtle-foreground" />
        <input type="search" aria-label={`Search ${label}`} placeholder={`Search ${label}`} value={query} autoFocus={autoFocus}
          onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} data-browser-search
          className="h-control-sm w-full rounded-md border border-input bg-background pl-7 pr-2 text-sm text-foreground transition-quick placeholder:text-subtle-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      </label>
      <span className="text-xs tabular-nums text-subtle-foreground" aria-live="polite">{count}</span>
      <Segmented label={`Sort ${label}`} value={sort} onValueChange={setSort} options={SORTS.map((o) => ({ value: o.id, label: o.label }))} />
      {extra}
    </div>
  );
}

/** Arrow keys move the highlighted row (wrapping), ↵ opens it, ⌘↵ opens it in a new window. */
function useListKeys(count: number, list: React.RefObject<VirtualListHandle | null>, open: (i: number, newWindow: boolean) => void) {
  const [active, setActive] = useState(0);
  useEffect(() => { if (active >= count) setActive(Math.max(0, count - 1)); }, [count, active]);
  const move = (i: number) => { setActive(i); list.current?.scrollToIndex(i); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (count === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move((active + 1) % count); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move((active - 1 + count) % count); }
    else if (e.key === 'PageDown') { e.preventDefault(); move(Math.min(count - 1, active + LISTS.overscanRows)); }
    else if (e.key === 'PageUp') { e.preventDefault(); move(Math.max(0, active - LISTS.overscanRows)); }
    else if (e.key === 'Enter') { e.preventDefault(); open(active, e.metaKey); }
  };
  return { active, setActive, onKeyDown };
}

function ProjectBrowserRow({ i, now, active, where, onOpen, onHover }: {
  i: ProjectInfo; now: number; active: boolean; where: 'here' | 'elsewhere' | null; onOpen(newWindow: boolean): void; onHover(): void;
}) {
  const actions = useActions();
  const glyph = i.status === 'waiting' ? { kind: 'approval' as const, label: statusText(i) } : i.status === 'working' ? glyphFor('working') : null;
  const name = projectLabel(i.project);
  // ticket 82: the project already in front of this window needs no Open (↵ and a click on the row still go to it).
  const current = useIdx((s) => s.activeProjectId === i.project.id && where === 'here');
  return (
    <div role="option" aria-selected={active} data-browser-project={i.project.id} data-active={active || undefined} onMouseEnter={onHover}
      className="group flex h-full items-center gap-3 rounded-md px-3 transition-quick data-[active]:bg-hover">
      <span className="flex size-icon shrink-0 items-center justify-center">
        {glyph ? <StatusGlyph kind={glyph.kind} label={glyph.label} /> : <Folder aria-hidden className="size-icon text-muted-foreground" />}
      </span>
      <button type="button" tabIndex={-1} onClick={(e) => onOpen(e.metaKey)} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left outline-none">
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={name} className="text-sm font-medium text-foreground" />
          {i.project.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-subtle-foreground" /> : null}
        </span>
        <span title={i.project.path} className="min-w-0 truncate text-xs text-muted-foreground">{shortPath(i.project.path)}</span>
      </button>
      <span className="hidden shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums @md:flex">
        <span className={cn(i.status === 'waiting' ? 'text-warning-foreground' : 'text-subtle-foreground')}>
          {where === 'elsewhere' ? 'Open in another window' : current ? 'Current project' : where === 'here' ? 'Open here' : statusText(i)}
        </span>
        <span className="text-subtle-foreground">{i.chats === 1 ? '1 chat' : `${i.chats} chats`} · {formatAge(now - i.lastAt)}</span>
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="xs" variant="outline" aria-hidden={current || undefined} tabIndex={current ? -1 : undefined} className={cn(current && 'invisible')}
          onClick={() => onOpen(false)}>{where === 'elsewhere' ? 'Focus' : 'Open'}</Button>
        <Tooltip label={OPEN_NEW_WINDOW} keys={keysFor('palette.openNewWindow')}>
          <IconButton label={`${OPEN_NEW_WINDOW}: ${name}`} size="xs" variant="ghost-muted" onClick={() => onOpen(true)}><ExternalLink /></IconButton>
        </Tooltip>
        <Tooltip label={i.project.pinned ? 'Unpin' : 'Pin to sidebar'}>
          <IconButton label={`${i.project.pinned ? 'Unpin' : 'Pin'}: ${name}`} size="xs" variant="ghost-muted"
            onClick={() => void actions.pinProject(i.project.id, !i.project.pinned)}>{i.project.pinned ? <PinOff /> : <Pin />}</IconButton>
        </Tooltip>
      </div>
    </div>
  );
}

/**
 * ticket 76 project browser: every project, searchable (name or path) and sortable (activity, name, status), virtualised so
 * 500 projects scroll at frame rate. Each row: Open (Focus when another window shows it), Open in new window (⌘↵), Pin.
 * Used in the "All projects…" dialog (⌘K, the sidebar, a project window's switcher) and inline on Home.
 */
export function ProjectBrowserList({ onDone, autoFocus = false, className, persist = false }: { onDone?: () => void; autoFocus?: boolean; className?: string; /** Home: search and sort persist in the window's nav; the dialog starts fresh. */ persist?: boolean }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const here = useIdx((s) => s.windowProjectIds);
  const myId = useIdx((s) => s.windowId);
  const openByWindow = useIdx((s) => s.openByWindow);
  const savedQuery = useIdx((s) => s.nav.homeFilter);
  const savedSort: BrowserSort = useIdx((s) => s.nav.homeSort);
  const [localQuery, setLocalQuery] = useState('');
  const [localSort, setLocalSort] = useState<BrowserSort>('recent');
  const query = persist ? savedQuery : localQuery;
  const sort = persist ? savedSort : localSort;
  const setQuery = (q: string) => (persist ? actions.setNav({ homeFilter: q }) : setLocalQuery(q));
  const setSort = (v: BrowserSort) => (persist ? actions.setNav({ homeSort: v }) : setLocalSort(v));
  const infos = useMemo(() => projectInfos({ projects, sessions, pendingArchive, attention }), [projects, sessions, pendingArchive, attention]);
  const list = useMemo(() => browseProjects(infos, query, sort), [infos, query, sort]);
  const elsewhere = useMemo(() => new Set(Object.entries(openByWindow).filter(([w]) => w !== myId).flatMap(([, ids]) => ids)), [openByWindow, myId]);
  const handle = useRef<VirtualListHandle>(null);
  const open = (idx: number, newWindow: boolean) => {
    const p = list[idx]?.project;
    if (!p) return;
    onDone?.();
    void (newWindow ? actions.openProjectWindow(p.id) : actions.openChat(p.id));
  };
  const keys = useListKeys(list.length, handle, open);
  return (
    <div className={cn('@container flex min-h-0 flex-col', className)} data-project-browser>
      <ListHeader label="projects" query={query} setQuery={setQuery} sort={sort} setSort={setSort}
        onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); return; } keys.onKeyDown(e); }}
        autoFocus={autoFocus} count={list.length} />
      {list.length === 0 ? (
        <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{infos.length === 0 ? 'No projects yet. Add a folder to start one.' : `No project matches “${query.trim()}”.`}</p>
      ) : (
        <VirtualList handle={handle} items={list} rowPx={LISTS.rowPx.project} role="listbox" label="Projects" className="px-1 pb-1"
          getKey={(i) => i.project.id}
          renderRow={(i, idx) => (
            <ProjectBrowserRow i={i} now={now} active={idx === keys.active} onHover={() => keys.setActive(idx)}
              where={here.includes(i.project.id) ? 'here' : elsewhere.has(i.project.id) ? 'elsewhere' : null}
              onOpen={(nw) => open(idx, nw)} />
          )} />
      )}
    </div>
  );
}

// ---- chats ----

interface ChatItem { id: string; projectId: string; session: Session | undefined; project: Project; title: string; lastAt: number; archived: boolean; pinned: boolean }

const agentOf = (x: Session | undefined): string => (x?.kind === 'gemini' ? 'Gemini' : 'Claude');

function ChatBrowserRow({ c, now, active, onOpen, onHover, quick, siblings }: {
  c: ChatItem; now: number; active: boolean; onOpen(newWindow: boolean): void; onHover(): void; quick: boolean; siblings: ReadonlyMap<string, number>;
}) {
  const actions = useActions();
  const client = useClient();
  const [renaming, setRenaming] = useState(false);
  const g = c.session ? glyphFor(c.session.status) : glyphFor('idle');
  const secondary = chatSecondary({ title: c.title, session: c.session, lastAt: c.lastAt }, now, (siblings.get(c.title) ?? 0) > 1);
  if (renaming) {
    return (
      <div className="flex h-full items-center px-3">
        <InlineEdit value={c.title} label="Rename chat" className="w-full" onDone={(next) => {
          setRenaming(false);
          if (next) void (c.session && !quick ? actions.renameSession(c.session.id, next) : actions.renameProject(c.projectId, next));
        }} />
      </div>
    );
  }
  const archive = () => {
    if (quick) void (c.archived ? client.call('project.unarchive', { projectId: c.projectId }) : actions.archiveProject(c.projectId));
    else if (c.session) {
      if (c.archived) void client.call('session.unarchive', { sessionId: c.session.id });
      else actions.archiveSession(c.session.id);
    }
  };
  const pin = () => {
    if (quick) actions.pinChat(c.projectId, !c.pinned);
    else if (c.session) void actions.setPinned(c.session.id, !c.pinned);
  };
  return (
    <div role="option" aria-selected={active} data-browser-chat={c.id} data-active={active || undefined} onMouseEnter={onHover}
      className={cn('group flex h-full items-center gap-3 rounded-md px-3 transition-quick data-[active]:bg-hover', c.archived && 'opacity-(--idx-effect-disabled-opacity)')}>
      <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind={g.kind} label={g.label} /></span>
      <button type="button" tabIndex={-1} onClick={(e) => onOpen(e.metaKey)} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left outline-none">
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={c.title} className="text-sm font-medium text-foreground" />
          {c.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-subtle-foreground" /> : null}
        </span>
        {secondary ? <span className="min-w-0 truncate text-xs text-muted-foreground" data-chat-secondary>{secondary}</span> : null}
      </button>
      <Badge>{agentOf(c.session)}</Badge>
      <span className="w-13 shrink-0 text-right text-xs tabular-nums text-subtle-foreground">{formatAge(now - c.lastAt)}</span>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button size="xs" variant="outline" onClick={() => onOpen(false)} disabled={c.archived}>Open</Button>
        <Tooltip label={OPEN_NEW_WINDOW} keys={keysFor('palette.openNewWindow')}>
          <IconButton label={`${OPEN_NEW_WINDOW}: ${c.title}`} size="xs" variant="ghost-muted" disabled={c.archived || !c.session} onClick={() => onOpen(true)}><ExternalLink /></IconButton>
        </Tooltip>
        <Tooltip label={c.pinned ? 'Unpin' : quick ? 'Pin to strip' : 'Pin'}>
          <IconButton label={`${c.pinned ? 'Unpin' : 'Pin'}: ${c.title}`} size="xs" variant="ghost-muted" disabled={c.archived} onClick={pin}>{c.pinned ? <PinOff /> : <Pin />}</IconButton>
        </Tooltip>
        <Tooltip label="Rename">
          <IconButton label={`Rename: ${c.title}`} size="xs" variant="ghost-muted" disabled={c.archived} onClick={() => setRenaming(true)}><Pencil /></IconButton>
        </Tooltip>
        <Tooltip label={c.archived ? 'Restore' : 'Archive'}>
          <IconButton label={`${c.archived ? 'Restore' : 'Archive'}: ${c.title}`} size="xs" variant="ghost-muted" onClick={archive}>{c.archived ? <ArchiveRestore /> : <Archive />}</IconButton>
        </Tooltip>
      </div>
    </div>
  );
}

/**
 * ticket 76 chat browser: every chat of a project (or every quick chat when `projectId` is null), searchable by title and
 * preview, sortable, with an Archived filter; virtualised for hundreds of chats. Rows show title, a preview or time that
 * tells same-titled chats apart, status, agent and age, with Open, Open in new window, Pin, Rename and Archive / Restore.
 */
export function ChatBrowserList({ projectId, onDone, autoFocus = false }: { projectId: string | null; onDone?: () => void; autoFocus?: boolean }) {
  const actions = useActions();
  const client = useClient();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const pinnedChats = useIdx((s) => s.pinnedChats);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<BrowserSort>('recent');
  const [archived, setArchived] = useState(false);
  const [archivedRows, setArchivedRows] = useState<ChatItem[] | null>(null);
  const quick = projectId === null;
  const handle = useRef<VirtualListHandle>(null);

  useEffect(() => {
    if (!archived) { setArchivedRows(null); return; }
    let live = true;
    void (async () => {
      if (quick) {
        const all = await client.call('project.list', { includeArchived: true }).catch(() => []);
        const rows = all.filter((p) => p.kind === 'sandbox' && p.archived).map((p): ChatItem => ({
          id: p.id, projectId: p.id, session: undefined, project: p, title: projectLabel(p), lastAt: Math.max(p.lastOpenedAt, p.createdAt), archived: true, pinned: false,
        }));
        if (live) setArchivedRows(rows);
      } else {
        const all = await client.call('session.list', { projectId, includeArchived: true }).catch(() => []);
        const p = projects[projectId];
        if (!p) return;
        const rows = all.filter((x) => x.archived && x.kind !== 'shell').map((x): ChatItem => ({
          id: x.id, projectId: x.projectId, session: x, project: p, title: sessionLabel(x), lastAt: x.lastEventAt, archived: true, pinned: x.pinned,
        }));
        if (live) setArchivedRows(rows);
      }
    })();
    return () => { live = false; };
  }, [archived, quick, projectId, client, projects]);

  const live: ChatItem[] = useMemo(() => {
    if (quick) {
      return sidebarChats({ projects, sessions, pendingArchive }).map((r: ChatRow): ChatItem => ({
        id: r.project.id, projectId: r.project.id, session: r.session, project: r.project, title: chatTitle(r), lastAt: r.lastAt, archived: false,
        pinned: (pinnedChats ?? []).includes(r.project.id),
      }));
    }
    const p = projects[projectId];
    if (!p) return [];
    return Object.values(sessions).filter((x) => x.projectId === projectId && !x.archived && !pendingArchive[x.id] && x.kind !== 'shell')
      .map((x): ChatItem => ({ id: x.id, projectId: x.projectId, session: x, project: p, title: sessionLabel(x), lastAt: x.lastEventAt, archived: false, pinned: x.pinned }));
  }, [quick, projectId, projects, sessions, pendingArchive, pinnedChats]);

  const all = archived ? archivedRows ?? [] : live;
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hit = q ? all.filter((c) => c.title.toLowerCase().includes(q) || previewOf(c.session).toLowerCase().includes(q)) : [...all];
    const rank = (c: ChatItem) => (c.session?.status === 'needs_you' || c.session?.status === 'error' ? 0 : c.session?.status === 'working' ? 1 : 2);
    return hit.sort(sort === 'name' ? (a, b) => a.title.localeCompare(b.title) || b.lastAt - a.lastAt
      : sort === 'status' ? (a, b) => rank(a) - rank(b) || b.lastAt - a.lastAt
      : (a, b) => Number(b.pinned) - Number(a.pinned) || b.lastAt - a.lastAt);
  }, [all, query, sort]);
  const siblings = useMemo(() => { const m = new Map<string, number>(); for (const c of all) m.set(c.title, (m.get(c.title) ?? 0) + 1); return m; }, [all]);

  const open = (idx: number, newWindow: boolean) => {
    const c = list[idx];
    if (!c || c.archived) return;
    onDone?.();
    if (newWindow && c.session) void actions.popOut({ kind: 'session', projectId: c.projectId, ref: { sessionId: c.session.id } });
    else void actions.openChat(c.projectId, quick ? undefined : c.session?.id);
  };
  const keys = useListKeys(list.length, handle, open);
  const label = quick ? 'quick chats' : 'chats';
  return (
    <div className="@container flex min-h-0 flex-col" data-chat-browser={projectId ?? 'quick'}>
      <ListHeader label={label} query={query} setQuery={setQuery} sort={sort} setSort={setSort} onKeyDown={keys.onKeyDown} autoFocus={autoFocus} count={list.length}
        extra={(
          <button type="button" aria-pressed={archived} onClick={() => setArchived(!archived)}
            className={cn('flex h-control-xs items-center gap-1 rounded-md px-2 text-xs transition-quick', archived ? 'bg-hover text-foreground' : 'text-muted-foreground hover:text-foreground')}>
            <Archive aria-hidden className="size-icon-sm" />Archived
          </button>
        )} />
      {list.length === 0 ? (
        <p role="status" className="px-4 py-6 text-sm text-muted-foreground">
          {archived && archivedRows === null ? 'Loading…' : query.trim() ? `No ${label.replace(/s$/, '')} matches “${query.trim()}”.` : archived ? `No archived ${label}.` : `No ${label} yet.`}
        </p>
      ) : (
        <VirtualList handle={handle} items={list} rowPx={LISTS.rowPx.chat} role="listbox" label={quick ? 'Quick chats' : 'Chats'} className="px-1 pb-1"
          getKey={(c) => c.id}
          renderRow={(c, idx) => (
            <ChatBrowserRow c={c} now={now} quick={quick} siblings={siblings} active={idx === keys.active} onHover={() => keys.setActive(idx)} onOpen={(nw) => open(idx, nw)} />
          )} />
      )}
    </div>
  );
}

/** ticket 76: the "All projects…" / "Show all N chats…" dialog (⌘K, sidebar, a project window's switcher). */
export function BrowserDialog() {
  const spec = useIdx((s) => s.browser);
  const projects = useIdx((s) => s.projects);
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  // Chats of projects not open in this window are not in the store yet: one cross-project list (shared with Home).
  useEffect(() => { if (spec && store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [spec, client, store]);
  const close = () => actions.openBrowser(null);
  const title = !spec ? '' : spec.kind === 'projects' ? 'All projects' : spec.projectId === null ? 'All quick chats' : `Chats in ${projectLabel(projects[spec.projectId])}`;
  return (
    <Dialog open={spec !== null} onOpenChange={(o) => { if (!o) close(); }} title={title} placement="top" className="max-w-browser">
      {spec ? <BrowserBody spec={spec} onDone={close} /> : null}
      <footer className="flex h-control items-center gap-3 border-t border-border px-4 text-xs text-muted-foreground">
        <span>↑↓ Move</span><span>↵ Open</span><span>{formatShortcut(keysFor('palette.openNewWindow'))} {OPEN_NEW_WINDOW}</span>
        {spec?.kind === 'projects' ? <span className="ml-auto">{formatShortcut(keysFor('project.open'))} Add folder</span> : null}
      </footer>
    </Dialog>
  );
}

function BrowserBody({ spec, onDone }: { spec: BrowserSpec; onDone(): void }) {
  return (
    // ticket 82: at most browser-list tall, and only as tall as the rows when a filter leaves a few.
    <div className="flex max-h-browser-list min-h-0 flex-col">
      {spec.kind === 'projects' ? <ProjectBrowserList onDone={onDone} autoFocus className="min-h-0 flex-1" /> : <ChatBrowserList projectId={spec.projectId} onDone={onDone} autoFocus />}
    </div>
  );
}

/** Days → ms for "active" windows (exported for tests). */
export const activeSinceMs = (now: number): number => now - LISTS.activeDays * DAY_MS;
