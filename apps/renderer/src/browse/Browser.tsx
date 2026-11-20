import { useWaitingChats } from '../store/useWaiting';
import { ACTION_COPY, DAY_MS, GLOSSARY, keysFor, LISTS, NEEDS_YOU, PROJECTS_PAGE, RENDERER } from '#config';
import { Archive, ArchiveRestore, ArrowLeft, Pencil, Pin, PinOff, Search } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Project, Session } from '../host/rpc';
import type { OpenMode } from '../store/actions';
import { cn } from '../lib/cn';
import { projectEntry, sessionEntry } from '../archive/entries';
import { useArchiveOps } from '../archive/useArchive';
import { formatAge, formatShortcut } from '../lib/format';
import { useNow } from '../lib/useNow';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { browseProjects, type BrowserSort, type ChatRow, chatTitle, projectInfos, type ProjectInfo, projectLabel, sessionLabel, sidebarChats } from '../store/selectors';
import { Button, Card, Chip, IconButton, Segmented, StatusGlyph, Tooltip, Truncate, VirtualList, type VirtualListHandle, WaitingMark } from '../ui';
import { ChatMark } from '../sidebar/marks';
import { InlineEdit } from '../ui/InlineEdit';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { CliMark } from '../ui/CliMark';
import { chatSecondary, previewOf } from './chatLabel';
import { ChatRowMenu, ProjectRowMenu } from './RowMenus';

type StatusFilter = 'all' | 'waiting' | 'working';
const STATUS_FILTERS: ReadonlyArray<{ id: StatusFilter; label: string }> = [{ id: 'all', label: 'All' }, { id: 'waiting', label: NEEDS_YOU.label }, { id: 'working', label: 'Working' }];

const SORTS: ReadonlyArray<{ id: BrowserSort; label: string }> = [{ id: 'recent', label: 'Recent' }, { id: 'name', label: 'Name' }, { id: 'status', label: 'Status' }];

/** The last two folders of a path ("…/code/site"); the full path is the tooltip. */
export function shortPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length <= 2 ? path : `…/${parts.slice(-2).join('/')}`;
}

export function statusText(i: Pick<ProjectInfo, 'status' | 'waiting'>): string {
  if (i.status === 'waiting') return i.waiting === 1 ? NEEDS_YOU.label : NEEDS_YOU.count(i.waiting);
  return i.status === 'working' ? 'Working' : GLOSSARY.status.idle;
}

/** Search box + sort radios shared by both browsers. ↑/↓/↵/⌘↵ are handled by the caller's onKeyDown. */
export function ListHeader({ label, query, setQuery, sort, setSort, onKeyDown, extra, autoFocus, count, listId, activeDomId }: {
  /** ticket 601: the listbox this search box drives and its highlighted row's DOM id (focus stays in the box: aria-activedescendant). */
  listId?: string; activeDomId?: string;
  label: string; query: string; setQuery(q: string): void; sort: BrowserSort; setSort(s: BrowserSort): void;
  onKeyDown(e: KeyboardEvent<HTMLInputElement>): void; extra?: ReactNode; autoFocus?: boolean; count: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
      <label className="relative flex min-w-48 flex-1 basis-48 items-center">
        <Search aria-hidden className="pointer-events-none absolute left-2 size-icon-sm text-muted-foreground" />
        <input type="search" aria-controls={count > 0 ? listId : undefined} aria-activedescendant={count > 0 ? activeDomId : undefined} aria-autocomplete="list" aria-label={`Search ${label}`} placeholder={`Search ${label}`} value={query} autoFocus={autoFocus}
          onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} data-browser-search
          className="h-control-sm w-full rounded-md border border-field-border bg-background pl-7 pr-2 text-sm text-foreground transition-quick placeholder:text-muted-foreground focus-ring" />
      </label>
      <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">{count}</span>
      <Segmented label={`Sort ${label}`} value={sort} onValueChange={setSort} options={SORTS.map((o) => ({ value: o.id, label: o.label }))} />
      {extra}
    </div>
  );
}

/** Arrow keys move the highlighted row (wrapping), ↵ opens it, ⌘↵ opens it in a new window. */
export function useListKeys(count: number, list: React.RefObject<VirtualListHandle | null>, open: (i: number, mode: OpenMode) => void) {
  const [active, setActive] = useState(0);
  useEffect(() => { if (active >= count) setActive(Math.max(0, count - 1)); }, [count, active]);
  const move = (i: number) => { setActive(i); list.current?.scrollToIndex(i); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (count === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move((active + 1) % count); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move((active - 1 + count) % count); }
    else if (e.key === 'PageDown') { e.preventDefault(); move(Math.min(count - 1, active + LISTS.overscanRows)); }
    else if (e.key === 'PageUp') { e.preventDefault(); move(Math.max(0, active - LISTS.overscanRows)); }
    else if (e.key === 'Enter') { e.preventDefault(); open(active, e.metaKey ? 'newWindow' : e.altKey ? 'bringHere' : 'default'); }
  };
  return { active, setActive, onKeyDown };
}

function ProjectBrowserRow({ i, now, active, where, onOpen, onHover, domId }: {
  domId: string; i: ProjectInfo; now: number; active: boolean; where: 'here' | 'elsewhere' | null; onOpen(mode: OpenMode): void; onHover(): void;
}) {
  const actions = useActions();
  const glyph = i.status === 'waiting' ? { kind: 'approval' as const, label: statusText(i) } : i.status === 'working' ? glyphFor('working') : null;
  const name = projectLabel(i.project);
  // ticket 82: the project already in front of this window needs no Open (↵ and a click on the row still go to it).
  const current = useIdx((s) => s.activeProjectId === i.project.id && where === 'here');
  return (
    <div id={domId} role="option" aria-selected={active} data-browser-project={i.project.id} data-active={active || undefined} onMouseEnter={onHover}
      className="group flex h-full items-center gap-3 rounded-md px-3 transition-quick data-[active]:bg-overlay-selected">
      <span className="flex size-icon shrink-0 items-center justify-center">
        {i.status === 'waiting' ? <WaitingMark count={i.waiting} label={statusText(i)} /> : glyph ? <StatusGlyph kind={glyph.kind} label={glyph.label} /> : <PlaceIcon project={i.project} className="size-icon text-muted-foreground" />}
      </span>
      <button type="button" tabIndex={-1} onClick={(e) => onOpen(e.metaKey ? 'newWindow' : e.altKey ? 'bringHere' : 'default')} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left outline-none">
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={name} className="text-sm font-medium text-foreground" />
          <SandboxBadge project={i.project} />
          {i.project.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-muted-foreground" /> : null}
        </span>
        <span title={i.project.path} className="min-w-0 truncate text-xs text-muted-foreground">{shortPath(i.project.path)}</span>
      </button>
      <span className="hidden shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums @md:flex">
        <span className={cn(i.status === 'waiting' ? 'text-attn-text' : 'text-muted-foreground')}>
          {where === 'elsewhere' ? GLOSSARY.window.elsewhere : current || where === 'here' ? GLOSSARY.window.here : i.status === 'idle' ? '' : statusText(i)}
        </span>
        <span className="text-muted-foreground">{i.chats === 1 ? '1 chat' : `${i.chats} chats`} · {formatAge(now - i.lastAt)}</span>
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="xs" variant="secondary" aria-hidden={current || undefined} tabIndex={current ? -1 : undefined} className={cn(current && 'invisible')}
          onClick={() => onOpen('default')}>{where === 'elsewhere' ? 'Focus' : 'Open'}</Button>
        <Tooltip label={i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pinProject}>
          <IconButton label={`${i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pin}: ${name}`} size="xs" variant="quiet"
            onClick={() => void actions.pinProject(i.project.id, !i.project.pinned)}>{i.project.pinned ? <PinOff /> : <Pin />}</IconButton>
        </Tooltip>
        <ProjectRowMenu project={i.project} />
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
  const permissions = useIdx((s) => s.permissions);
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
  const infos = useMemo(() => projectInfos({ projects, sessions, pendingArchive, attention, permissions }), [projects, sessions, pendingArchive, attention, permissions]);
  const list = useMemo(() => browseProjects(infos, query, sort), [infos, query, sort]);
  const elsewhere = useMemo(() => new Set(Object.entries(openByWindow).filter(([w]) => w !== myId).flatMap(([, ids]) => ids)), [openByWindow, myId]);
  const handle = useRef<VirtualListHandle>(null);
  const open = (idx: number, mode: OpenMode) => {
    const p = list[idx]?.project;
    if (!p) return;
    onDone?.();
    void (mode === 'newWindow' ? actions.openProjectWindow(p.id) : mode === 'bringHere' ? actions.bringProjectHere(p.id) : actions.openChat(p.id));
  };
  const keys = useListKeys(list.length, handle, open);
  const listId = useId();
  const rowId = (idx: number) => `${listId}-row-${list[idx]?.project.id ?? idx}`;
  return (
    <div className={cn('@container flex min-h-0 flex-col', className)} data-project-browser>
      <ListHeader label="projects" query={query} setQuery={setQuery} sort={sort} setSort={setSort}
        onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); return; } keys.onKeyDown(e); }}
        autoFocus={autoFocus} count={list.length} listId={listId} activeDomId={rowId(keys.active)} />
      {list.length === 0 ? (
        <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{infos.length === 0 ? PROJECTS_PAGE.empty : ACTION_COPY.noMatch('projects', query)}</p>
      ) : (
        <VirtualList handle={handle} items={list} rowPx={LISTS.rowPx.project} id={listId} role="listbox" label="Projects" className="px-1 pb-1"
          getKey={(i) => i.project.id}
          renderRow={(i, idx) => (
            <ProjectBrowserRow domId={rowId(idx)} i={i} now={now} active={idx === keys.active} onHover={() => keys.setActive(idx)}
              where={here.includes(i.project.id) ? 'here' : elsewhere.has(i.project.id) ? 'elsewhere' : null}
              onOpen={(nw) => open(idx, nw)} />
          )} />
      )}
    </div>
  );
}

// ---- chats ----

interface ChatItem { id: string; projectId: string; session: Session | undefined; project: Project; title: string; lastAt: number; archived: boolean; pinned: boolean }

function ChatBrowserRow({ c, now, active, onOpen, onHover, quick, siblings, domId }: {
  domId: string; c: ChatItem; now: number; active: boolean; onOpen(mode: OpenMode): void; onHover(): void; quick: boolean; siblings: ReadonlyMap<string, number>;
}) {
  const actions = useActions();
  const client = useClient();
  const [renaming, setRenaming] = useState(false);
  const ops = useArchiveOps();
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
    if (quick) void (c.archived ? ops.restore([projectEntry(c.project)]) : actions.archiveProject(c.projectId));
    else if (c.session) {
      if (c.archived) void ops.restore([sessionEntry(c.session, c.project)]);
      else actions.archiveSession(c.session.id);
    }
  };
  const pin = () => {
    if (quick) void actions.pinProject(c.projectId, !c.pinned);
    else if (c.session) void actions.setPinned(c.session.id, !c.pinned);
  };
  return (
    <div id={domId} role="option" aria-selected={active} data-browser-chat={c.id} data-active={active || undefined} onMouseEnter={onHover}
      className="group flex h-full items-center gap-3 rounded-md px-3 transition-quick data-[active]:bg-overlay-selected">
      <span className="flex size-icon shrink-0 items-center justify-center"><ChatMark kind={g.kind} label={g.label} /></span>
      <button type="button" tabIndex={-1} onClick={(e) => onOpen(e.metaKey ? 'newWindow' : e.altKey ? 'bringHere' : 'default')} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left outline-none">
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={c.title} className={cn('text-sm font-medium', c.archived ? 'text-muted-foreground' : 'text-foreground')} />
          {c.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-muted-foreground" /> : null}
        </span>
        {secondary ? <span className="min-w-0 truncate text-xs text-muted-foreground" data-chat-secondary>{secondary}</span> : null}
      </button>
      {/* ticket 712: the one CLI mark (every chat names its CLI here; Antigravity is no longer called Gemini). */}
      <CliMark session={c.session} always surface="panel" />
      <span className="w-13 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{formatAge(now - c.lastAt)}</span>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button size="xs" variant="secondary" onClick={() => onOpen('default')} disabled={c.archived}>Open</Button>
        <Tooltip label={c.pinned ? ACTION_COPY.unpin : ACTION_COPY.pin}>
          <IconButton label={`${c.pinned ? ACTION_COPY.unpin : ACTION_COPY.pin}: ${c.title}`} size="xs" variant="quiet" disabled={c.archived} onClick={pin}>{c.pinned ? <PinOff /> : <Pin />}</IconButton>
        </Tooltip>
        <Tooltip label="Rename">
          <IconButton label={`Rename: ${c.title}`} size="xs" variant="quiet" disabled={c.archived} onClick={() => setRenaming(true)}><Pencil /></IconButton>
        </Tooltip>
        <Tooltip label={c.archived ? 'Restore' : 'Archive'}>
          <IconButton label={`${c.archived ? 'Restore' : 'Archive'}: ${c.title}`} size="xs" variant="quiet" onClick={archive}>{c.archived ? <ArchiveRestore /> : <Archive />}</IconButton>
        </Tooltip>
        {c.archived ? null : c.session ? <ChatRowMenu session={c.session} rename={() => setRenaming(true)} /> : <ProjectRowMenu project={c.project} />}
      </div>
    </div>
  );
}

/**
 * ticket 76 chat browser: every chat of a project (or every quick chat when `projectId` is null), searchable by title and
 * preview, sortable, with an Archived filter; virtualised for hundreds of chats. Rows show title, a preview or time that
 * tells same-titled chats apart, status, agent and age, with Open, Open in new window, Pin, Rename and Archive / Restore.
 */
export function ChatBrowserList({ projectId, onDone, autoFocus = false, everywhere = false }: { projectId: string | null; onDone?: () => void; autoFocus?: boolean; /** Every chat the app runs, in every project and with none (the Projects page's All chats). */ everywhere?: boolean }) {
  const actions = useActions();
  const client = useClient();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const waitingAll = useWaitingChats();
  const waitingIds = useMemo(() => new Set(waitingAll.map((w) => w.sessionId)), [waitingAll]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<BrowserSort>('recent');
  const [archived, setArchived] = useState(false);
  const archiveRev = useIdx((s) => s.archiveRev);
  // ticket 112: All / Needs you / Working (a page of hundreds needs more than a search box).
  const [status, setStatus] = useState<StatusFilter>('all');
  const [archivedRows, setArchivedRows] = useState<ChatItem[] | null>(null);
  const quick = projectId === null && !everywhere;
  const handle = useRef<VirtualListHandle>(null);

  useEffect(() => {
    if (!archived) { setArchivedRows(null); return; }
    let live = true;
    void (async () => {
      if (everywhere) {
        const all = await client.call('session.list', { includeArchived: true }).catch(() => []);
        const rows = all.filter((x) => x.archived && x.kind !== 'shell' && projects[x.projectId] !== undefined).map((x): ChatItem => ({
          id: x.id, projectId: x.projectId, session: x, project: projects[x.projectId]!, title: sessionLabel(x), lastAt: x.lastEventAt, archived: true, pinned: x.pinned,
        }));
        if (live) setArchivedRows(rows);
      } else if (quick) {
        const all = await client.call('project.list', { includeArchived: true }).catch(() => []);
        const rows = all.filter((p) => p.kind === 'sandbox' && p.archived).map((p): ChatItem => ({
          id: p.id, projectId: p.id, session: undefined, project: p, title: projectLabel(p), lastAt: Math.max(p.lastOpenedAt, p.createdAt), archived: true, pinned: false,
        }));
        if (live) setArchivedRows(rows);
      } else {
        if (projectId === null) return;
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
  }, [archived, quick, everywhere, projectId, client, projects, archiveRev]);

  const live: ChatItem[] = useMemo(() => {
    if (everywhere) {
      return Object.values(sessions).filter((x) => !x.archived && !pendingArchive[x.id] && x.kind !== 'shell' && projects[x.projectId] !== undefined)
        .map((x): ChatItem => ({ id: x.id, projectId: x.projectId, session: x, project: projects[x.projectId]!, title: sessionLabel(x), lastAt: x.lastEventAt, archived: false, pinned: x.pinned }));
    }
    if (quick) {
      return sidebarChats({ projects, sessions, pendingArchive }).map((r: ChatRow): ChatItem => ({
        id: r.project.id, projectId: r.project.id, session: r.session, project: r.project, title: chatTitle(r), lastAt: r.lastAt, archived: false,
        pinned: r.project.pinned,
      }));
    }
    if (projectId === null) return [];
    const p = projects[projectId];
    if (!p) return [];
    return Object.values(sessions).filter((x) => x.projectId === projectId && !x.archived && !pendingArchive[x.id] && x.kind !== 'shell')
      .map((x): ChatItem => ({ id: x.id, projectId: x.projectId, session: x, project: p, title: sessionLabel(x), lastAt: x.lastEventAt, archived: false, pinned: x.pinned }));
  }, [quick, everywhere, projectId, projects, sessions, pendingArchive]);

  const all = archived ? archivedRows ?? [] : live;
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byStatus = status === 'all' ? all : all.filter((c) => (status === 'working' ? c.session?.status === 'working' : (c.session !== undefined && waitingIds.has(c.session.id))));
    const hit = q ? byStatus.filter((c) => {
      const blob = `${c.title} ${previewOf(c.session)} ${c.session?.kind ?? ''} ${c.session?.model ?? ''}`.toLowerCase();
      return blob.includes(q);
    }) : [...byStatus];
    const rank = (c: ChatItem) => ((c.session !== undefined && waitingIds.has(c.session.id)) ? 0 : c.session?.status === 'working' ? 1 : 2);
    return hit.sort(sort === 'name' ? (a, b) => a.title.localeCompare(b.title) || b.lastAt - a.lastAt
      : sort === 'status' ? (a, b) => rank(a) - rank(b) || b.lastAt - a.lastAt
      : (a, b) => Number(b.pinned) - Number(a.pinned) || b.lastAt - a.lastAt);
  }, [all, query, sort, status, waitingIds]);
  const siblings = useMemo(() => { const m = new Map<string, number>(); for (const c of all) m.set(c.title, (m.get(c.title) ?? 0) + 1); return m; }, [all]);

  const open = (idx: number, mode: OpenMode) => {
    const c = list[idx];
    if (!c || c.archived) return;
    onDone?.();
    if (mode === 'bringHere') void actions.openChat(c.projectId, quick ? undefined : c.session?.id, 'bringHere');
    else if (mode === 'newWindow' && c.session) void actions.popOut({ kind: 'session', projectId: c.projectId, ref: { sessionId: c.session.id } });
    else void actions.openChat(c.projectId, quick ? undefined : c.session?.id);
  };
  const keys = useListKeys(list.length, handle, open);
  const listId = useId();
  const rowId = (idx: number) => `${listId}-row-${list[idx]?.id ?? idx}`;
  const label = 'chats';
  return (
    <div className="@container flex min-h-0 flex-1 flex-col" data-chat-browser={everywhere ? 'all' : projectId ?? 'quick'}>
      <ListHeader label={label} query={query} setQuery={setQuery} sort={sort} setSort={setSort}
        onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); return; } keys.onKeyDown(e); }} autoFocus={autoFocus} count={list.length} listId={listId} activeDomId={rowId(keys.active)}
        extra={(<>
          <Segmented label="Show" value={status} onValueChange={setStatus} options={STATUS_FILTERS.map((o) => ({ value: o.id, label: o.label }))} />
          <Chip variant="filter" size="sm" label={GLOSSARY.archive} icon={<Archive aria-hidden />} selected={archived} onClick={() => setArchived(!archived)} />
          {archived ? <Button size="sm" variant="quiet" onClick={() => actions.openArchive()}>Open the Archive page</Button> : null}
        </>)} />
      {list.length === 0 ? (
        <p role="status" className="px-4 py-6 text-sm text-muted-foreground">
          {archived && archivedRows === null ? 'Loading…' : query.trim() ? ACTION_COPY.noMatch(label, query) : archived ? `No archived ${label}.` : projectId === null && !everywhere ? PROJECTS_PAGE.noChatsEmpty : `No ${label} yet.`}
        </p>
      ) : (
        <VirtualList handle={handle} items={list} rowPx={LISTS.rowPx.chat} id={listId} role="listbox" label={GLOSSARY.chats} className="min-h-0 flex-1 px-1 pb-1"
          getKey={(c) => c.id}
          renderRow={(c, idx) => (
            <ChatBrowserRow domId={rowId(idx)} c={c} now={now} quick={quick} siblings={siblings} active={idx === keys.active} onHover={() => keys.setActive(idx)} onOpen={(nw) => open(idx, nw)} />
          )} />
      )}
    </div>
  );
}

/**
 * ticket 112: a project's (or the quick chats') All chats page, in this window's main area: never a modal (claude.ai and
 * ChatGPT project pages, Slack's channel directory, Linear's Projects page, VS Code's Show All Sessions). The chat, the
 * strip, the panel and other windows stay usable; ⌘W, Esc on an empty search or Back return to the chat. Virtualised.
 */
export function ChatsPage() {
  const projectId = useIdx((s) => s.chatsFor);
  const project = useIdx((s) => (s.chatsFor ? s.projects[s.chatsFor] : undefined));
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  // Chats of projects not open in this window are not in the store yet: one cross-project list (shared with Home).
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  const back = () => actions.openBrowser(null);
  const title = projectId === null ? GLOSSARY.chats : projectLabel(project);
  return (
    <section aria-label={`All chats: ${title}`} data-chats-page={projectId ?? 'quick'}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); back(); } }}
      className="mx-auto flex h-full w-full max-w-browser min-h-0 flex-col gap-2 px-gutter pt-3 pb-3">
      <header className="flex items-center gap-2">
        <Tooltip label={ACTION_COPY.backToChats} keys={keysFor('close.focused')}>
          <IconButton label={ACTION_COPY.backToChats} size="sm" variant="quiet" onClick={back}><ArrowLeft /></IconButton>
        </Tooltip>
        <h1 className="flex min-w-0 items-center gap-2 card-title text-foreground">
          {project ? <PlaceIcon project={project} className="size-icon shrink-0 text-muted-foreground" /> : null}
          <Truncate text={title} />
          <span className="font-normal text-muted-foreground">· All chats</span>
          <SandboxBadge project={project} />
        </h1>
      </header>
      <Card padded={false} className="flex min-h-0 flex-1 flex-col">
        <ChatBrowserList key={projectId ?? 'quick'} projectId={projectId} onDone={() => undefined} autoFocus />
      </Card>
      <footer className="flex flex-wrap items-center gap-3 px-1 text-xs text-muted-foreground">
        <span>↑↓ Move</span><span>↵ Open</span><span>{formatShortcut(keysFor('palette.bringHere'))} Bring here</span><span>{formatShortcut(keysFor('palette.openNewWindow'))} {ACTION_COPY.openNewWindow}</span>
        <span>{formatShortcut(keysFor('close.focused'))} Back</span>
      </footer>
    </section>
  );
}

/** Days → ms for "active" windows (exported for tests). */
export const activeSinceMs = (now: number): number => now - LISTS.activeDays * DAY_MS;
