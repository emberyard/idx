import { ACTION_COPY, PROJECTS_PAGE, RENDERER } from '#config';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { FlaskConical, FolderPlus, MessageSquare, Pin } from 'lucide-react';
import { type KeyboardEvent, useMemo, useRef } from 'react';
import { ProjectManageMenu } from '../browse/RowMenus';
import { shortPath, statusText, useListKeys } from '../browse/Browser';
import type { ProjectCard } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { needsYouByProject, useNeedsYouList } from '../store/attention';
import type { OpenMode } from '../store/actions';
import { type BrowserSort, projectInfos, projectLabel, sidebarChats } from '../store/selectors';
import { Badge, Button, EmptyState, IconButton, SearchField, Segmented, Skeleton, SkeletonList, StatusGlyph, TextLink, Tooltip, Truncate, type VirtualListHandle, VirtualList } from '../ui';
import { aboutLine, hoverText, metaLine, sinceLine, unsavedWhy } from './cards';
import { type ProjectRow, projectRows, sortProjectRows, workingByProject } from './table';

/** One set of column classes shared by the header and every row so they line up. The widths and the container widths each column appears at are the spec's. */
const COL = {
  status: 'flex size-icon shrink-0 items-center justify-center',
  // N10-95-03: the description answers "which project is this", so it gets the bigger share and shows from a 768 px table; Path and State give way first.
  name: 'flex min-w-16 flex-[2] items-center gap-1.5 @2xl:min-w-40',
  about: 'hidden min-w-56 flex-[3] @3xl:block',
  needs: 'flex w-22 min-w-0 shrink items-center justify-end gap-1 overflow-hidden tabular-nums',
  working: 'hidden w-22 shrink-0 items-center justify-end gap-1 tabular-nums @lg:flex',
  chats: 'hidden w-16 shrink-0 text-right tabular-nums @lg:block',
  activity: 'hidden w-24 shrink-0 text-right tabular-nums @xl:block',
  state: 'hidden w-28 shrink-0 @5xl:block',
  path: 'hidden min-w-0 flex-[2] @6xl:block',
  /** The row's own actions: a slot in the row (never drawn over a column), wide enough for Open, Pin and the menu. */
  actions: 'flex w-28 shrink-0 items-center justify-end gap-1',
  window: 'hidden w-36 shrink-0 @5xl:block',
} as const;

/** The project's own words only: no filler for a missing description, and "No git" is not worth a line. */
function quietMeta(card: ProjectCard | undefined): string {
  const m = metaLine(card);
  return m === PROJECT_CARDS.copy.noGit ? '' : m.replace(new RegExp(` · ${PROJECT_CARDS.copy.noGit}$`), '');
}

function AboutCell({ card, now }: { card: ProjectCard | undefined; now: number }) {
  const load = useIdx((s) => s.projectCardsLoad);
  const meta = quietMeta(card);
  const pending = !card || card.computedAt === null;
  if (pending && !card?.folderMissing) {
    if (load === 'error' || load === 'settled') return <span className={cn(COL.about)} data-project-about="empty" />;
    return <span className={cn(COL.about, 'flex-col justify-center')} data-project-about="loading"><Skeleton className="h-3 w-2/3" /></span>;
  }
  const text = card?.folderMissing ? aboutLine(card) : card?.description ?? '';
  return (
    <span className={cn(COL.about, 'flex-col justify-center')} data-project-about title={hoverText(card, now) || undefined}>
      {text ? <Truncate text={text} className={cn('block text-sm', card?.description ? 'text-foreground' : 'text-muted-foreground')} /> : null}
      {meta ? <Truncate text={meta} className="block text-xs text-muted-foreground" /> : null}
    </span>
  );
}

/** A path that keeps its last folder: the front is cut with "…", never the end (the folder is what tells two projects apart). */
export function MiddlePath({ path, className }: { path: string; className?: string }) {
  const i = path.lastIndexOf('/');
  const head = i > 0 ? shortPath(path.slice(0, i)) + '/' : '';
  const tail = i >= 0 ? path.slice(i + 1) : path;
  return (
    <span title={path} className={cn('flex w-full min-w-0 text-xs text-muted-foreground', className)}>
      <span className="min-w-0 truncate">{head}</span><span className="max-w-full shrink-0 truncate">{tail}</span>
    </span>
  );
}

function StateCell({ card, now, name }: { card: ProjectCard | undefined; now: number; name: string }) {
  const actions = useActions();
  // ticket 1183 r2: "Active" on every row says nothing; only another state (and unsaved work) is written.
  if (!card || card.computedAt === null) return <span className={COL.state} />;
  const why = unsavedWhy(card).join('; ');
  return (
    <span className={cn(COL.state, 'min-w-0')} data-project-state={card.state}>
      {card.state === 'active' ? null : <span title={sinceLine(card, now)} className="block truncate text-xs text-muted-foreground">{PROJECT_CARDS.copy.states[card.state]}</span>}
      {card.unsaved ? <Badge data-project-unsaved title={why} className="max-w-full truncate">{PROJECT_CARDS.copy.unsaved}</Badge> : null}
      {card.suggestArchive ? (
        <Tooltip label={PROJECT_CARDS.copy.suggestArchiveHint}>
          <TextLink data-project-suggest-archive={card.projectId} aria-label={`${PROJECT_CARDS.copy.suggestArchive}: ${name}`}
            onClick={() => void actions.archiveProject(card.projectId)} className="block max-w-full truncate text-xs no-underline hover:underline">
            {PROJECT_CARDS.copy.suggestArchive}
          </TextLink>
        </Tooltip>
      ) : null}
    </span>
  );
}

function Row({ r, now, where, active, card, onHover, showWindow, showState, onAllChats }: {
  r: ProjectRow; now: number; where: 'here' | 'elsewhere' | null; active: boolean; card: ProjectCard | undefined; onHover(): void; showWindow: boolean; showState: boolean; onAllChats(): void;
}) {
  const actions = useActions();
  const i = r.info;
  const name = projectLabel(i.project);
  return (
    <div role="row" data-projects-row={i.project.id} data-active={active || undefined} aria-selected={active} onMouseEnter={onHover}
      className="group relative flex h-full min-w-0 items-center gap-4 overflow-hidden rounded-md pl-3 pr-2 text-sm transition-quick state-fill data-[active]:bg-overlay-selected">
      <span className={COL.status}>
        <PlaceIcon project={i.project} className="size-icon shrink-0 text-muted-foreground" />
        {r.needs > 0 ? <StatusGlyph kind="approval" mark="dot" label={statusText(i)} /> : r.working > 0 ? <StatusGlyph kind="working" label="Working" /> : null}
      </span>
      <button type="button" data-projects-open={i.project.id} onClick={(e) => void (e.metaKey ? actions.openProjectWindow(i.project.id) : e.altKey ? actions.bringProjectHere(i.project.id) : actions.openChat(i.project.id))}
        className={cn(COL.name, 'h-full rounded-md text-left outline-none focus-ring')}>
        <Truncate text={name} className="font-medium text-foreground" />
        <SandboxBadge project={i.project} />
        {i.project.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-muted-foreground" /> : null}
      </button>
      <AboutCell card={card} now={now} />
      <span className={COL.needs} data-testid="projects-col-needs" data-count={r.needs}><span className={cn('text-xs tabular-nums', r.needs > 0 ? 'text-foreground' : 'text-muted-foreground')} aria-label={PROJECTS_PAGE.needsCount(r.needs)}>{r.needs}</span></span>
      <span className={COL.working} data-testid="projects-col-working" data-count={r.working}>
        {r.working > 0 ? <StatusGlyph kind="working" label={PROJECTS_PAGE.workingCount(r.working)} /> : null}<span className={cn('text-xs tabular-nums', r.working > 0 ? 'text-foreground' : 'text-muted-foreground')}>{r.working}</span>
      </span>
      <span className={cn(COL.chats, 'text-xs text-muted-foreground')}>{i.chats > 0 ? i.chats : null}</span>
      <span className={cn(COL.activity, 'text-xs text-muted-foreground')}>{formatAge(now - i.lastAt)}</span>
      {showState ? <StateCell card={card} now={now} name={name} /> : null}
      <span className={COL.path}><MiddlePath path={i.project.path} /></span>
      {showWindow ? <span className={cn(COL.window, 'text-xs text-muted-foreground')}>{where === 'elsewhere' ? PROJECTS_PAGE.window.elsewhere : where === 'here' ? PROJECTS_PAGE.window.here : PROJECTS_PAGE.window.closed}</span> : null}
      {/* The row's actions have a slot of their own (no column is ever drawn over): the menu is always there, Open and Pin join it on hover, focus or the selected row. */}
      <div className={COL.actions} data-row-actions>
        <span className="flex items-center gap-1 opacity-0 transition-quick focus-within:opacity-100 group-hover:opacity-100 group-data-[active]:opacity-100">
          <Button size="xs" variant="secondary" onClick={() => void actions.openChat(i.project.id)}>{where === 'elsewhere' ? 'Focus' : 'Open'}</Button>
          <Tooltip label={i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pinProject}>
            <IconButton label={`${i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pin}: ${name}`} size="xs" variant="quiet" onClick={() => void actions.pinProject(i.project.id, !i.project.pinned)}>
              <Pin />
            </IconButton>
          </Tooltip>
        </span>
        <span className="text-muted-foreground"><ProjectManageMenu project={i.project} onAllChats={onAllChats} /></span>
      </div>
    </div>
  );
}

function NoProjectRow({ count, active, onOpen, onHover }: { count: number; active: boolean; onOpen(): void; onHover(): void }) {
  return (
    <div role="row" data-projects-no-project data-active={active || undefined} onMouseEnter={onHover} className="flex h-full items-center gap-3 rounded-md px-3 text-sm transition-quick state-fill data-[active]:bg-overlay-selected">
      <span className={COL.status}><MessageSquare aria-hidden className="size-icon text-muted-foreground" /></span>
      <button type="button" data-testid="projects-no-project-row" onClick={onOpen} className={cn(COL.name, 'h-full rounded-md text-left outline-none focus-ring')}>
        <Truncate text={PROJECTS_PAGE.noProjectRow(count)} className="font-medium text-foreground" />
      </button>
      <span className={cn(COL.about, 'text-sm text-muted-foreground')}>{PROJECTS_PAGE.noProjectAbout}</span>
    </div>
  );
}

function TableHeader({ showWindow, showState }: { showWindow: boolean; showState: boolean }) {
  const head = 'whitespace-nowrap text-xs font-medium text-muted-foreground';
  return (
    <div role="row" className={cn('flex items-center gap-4 border-b border-border pb-1.5 pl-3 pr-2 pt-1', head)}>
      <span aria-hidden className={COL.status} />
      <span role="columnheader" className={COL.name}>{PROJECTS_PAGE.columns.name}</span>
      <span role="columnheader" className={COL.about}>{PROJECT_CARDS.copy.column}</span>
      <span role="columnheader" className={cn(COL.needs, 'justify-end')}>{PROJECTS_PAGE.needs}</span>
      <span role="columnheader" className={cn(COL.working, 'justify-end')}>{PROJECTS_PAGE.working}</span>
      <span role="columnheader" className={COL.chats}>{PROJECTS_PAGE.columns.chats}</span>
      <span role="columnheader" className={COL.activity}>{PROJECTS_PAGE.columns.activity}</span>
      {showState ? <span role="columnheader" className={COL.state}>{PROJECTS_PAGE.statesColumn}</span> : null}
      <span role="columnheader" className={COL.path}>{PROJECTS_PAGE.columns.path}</span>
      {showWindow ? <span role="columnheader" className={COL.window}>{PROJECTS_PAGE.columns.window}</span> : null}
      <span aria-hidden className={COL.actions} />
    </div>
  );
}

/** Search and the sort (Recent · Name · Needs you). The sort ids are the window's stored `homeSort` values. */
function TableHead({ query, setQuery, sort, setSort, onKeyDown }: { query: string; setQuery(q: string): void; sort: BrowserSort; setSort(s: BrowserSort): void; onKeyDown(e: KeyboardEvent<HTMLInputElement>): void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
      <div className="min-w-48 flex-1 basis-48">
        <SearchField label={`Search ${PROJECTS_PAGE.searchLabel}`} placeholder={`Search ${PROJECTS_PAGE.searchLabel}`} value={query} onValueChange={setQuery} onKeyDown={onKeyDown} size="sm" inputProps={{ 'data-browser-search': '' }} />
      </div>
      <Segmented label={`Sort ${PROJECTS_PAGE.searchLabel}`} value={sort} onValueChange={setSort} options={PROJECTS_PAGE.sorts.map((o) => ({ value: o.id, label: o.label }))} />
    </div>
  );
}

type Item = { kind: 'project'; r: ProjectRow } | { kind: 'none' };

/**
 * ticket 1165 (wave 4): the Projects tab. One table of every project (open or not). Needs you and Working are counted from the single Needs you list
 * and the sidebar's chat list; the "No project" row opens the chats that belong to no folder. Virtualised, so hundreds of projects scroll at frame rate.
 */
export function ProjectsTable({ onAllChats, onAdd }: { onAllChats(projectId: string | null): void; onAdd(): void }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const here = useIdx((s) => s.windowProjectIds);
  const myId = useIdx((s) => s.windowId);
  const cards = useIdx((s) => s.projectCards);
  const openByWindow = useIdx((s) => s.openByWindow);
  const load = useIdx((s) => s.recentLoad);
  const query = useIdx((s) => s.nav.homeFilter);
  const sort: BrowserSort = useIdx((s) => s.nav.homeSort);
  const needsList = useNeedsYouList();
  const infos = useMemo(() => projectInfos({ projects, sessions, pendingArchive, attention, permissions }), [projects, sessions, pendingArchive, attention, permissions]);
  const rows = useMemo(() => projectRows(infos, needsYouByProject(needsList), workingByProject({ sessions, pendingArchive })), [infos, needsList, sessions, pendingArchive]);
  const list = useMemo(() => sortProjectRows(rows, query, sort), [rows, query, sort]);
  const noProject = useMemo(() => sidebarChats({ projects, sessions, pendingArchive }).length, [projects, sessions, pendingArchive]);
  const items = useMemo<Item[]>(() => [...list.map((r): Item => ({ kind: 'project', r })), ...(noProject > 0 && query.trim() === '' ? [{ kind: 'none' } as Item] : [])], [list, noProject, query]);
  const elsewhere = useMemo(() => new Set(Object.entries(openByWindow).filter(([w]) => w !== myId).flatMap(([, ids]) => ids)), [openByWindow, myId]);
  const handle = useRef<VirtualListHandle>(null);
  const open = (idx: number, mode: OpenMode) => {
    const it = items[idx];
    if (!it) return;
    if (it.kind === 'none') { onAllChats(null); return; }
    const id = it.r.info.project.id;
    void (mode === 'newWindow' ? actions.openProjectWindow(id) : mode === 'bringHere' ? actions.bringProjectHere(id) : actions.openChat(id));
  };
  const keys = useListKeys(items.length, handle, open);
  // ticket 1183 r2: "Active" on every row says nothing, so the State column is there only while some project has something to say (another state, unsaved work, a suggestion).
  const showState = list.some((r) => { const c = cards[r.info.project.id]; return c !== undefined && c.computedAt !== null && (c.state !== 'active' || c.unsaved || c.suggestArchive); });
  const firstLoad = load.status !== 'ready' && load.status !== 'error' && Object.keys(sessions).length === 0;
  return (
    <div className="@container flex min-h-0 flex-1 flex-col" data-project-browser data-projects-table>
      {/* ticket 1183 r2: with no project there is nothing to search or sort. */}
      {infos.length === 0 && !firstLoad ? null : <TableHead query={query} setQuery={(q) => actions.setNav({ homeFilter: q })} sort={sort} setSort={(v) => actions.setNav({ homeSort: v })}
        onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); actions.setNav({ homeFilter: '' }); return; } keys.onKeyDown(e); }} />}
      {firstLoad ? <SkeletonList rows={3} rowClassName="h-session-card" label="Loading projects" /> : items.length === 0 ? (
        infos.length === 0 ? (
          // First launch: one centred block with the two ways to start (the polish pass's empty state).
          <EmptyState variant="page" icon={FolderPlus} title={PROJECTS_PAGE.emptyTitle} description={PROJECTS_PAGE.emptyHint}
            action={<div className="flex items-center gap-2" data-testid="projects-empty-actions">
              <Button size="sm" onClick={onAdd}><FolderPlus aria-hidden />{ACTION_COPY.addFolder}</Button>
              <Button size="sm" variant="secondary" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{ACTION_COPY.newSandbox}</Button>
            </div>} />
        ) : <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{ACTION_COPY.noMatch('projects', query)}</p>
      ) : (
        <div role="table" aria-label={PROJECTS_PAGE.title} className="flex min-h-0 flex-1 flex-col">
          <TableHeader showWindow={elsewhere.size > 0} showState={showState} />
          <VirtualList handle={handle} items={items} rowPx={RENDERER.projects.tableRowPx} role="list" label={PROJECTS_PAGE.title} className="min-h-0 flex-1 px-1 pb-1"
            getKey={(it) => (it.kind === 'none' ? 'no-project' : it.r.info.project.id)}
            renderRow={(it, idx) => it.kind === 'none'
              ? <NoProjectRow count={noProject} active={idx === keys.active} onHover={() => keys.setActive(idx)} onOpen={() => onAllChats(null)} />
              : <Row r={it.r} now={now} card={cards[it.r.info.project.id]} active={idx === keys.active} onHover={() => keys.setActive(idx)} onAllChats={() => onAllChats(it.r.info.project.id)}
                where={here.includes(it.r.info.project.id) ? 'here' : elsewhere.has(it.r.info.project.id) ? 'elsewhere' : null} showWindow={elsewhere.size > 0} showState={showState} />} />
        </div>
      )}
    </div>
  );
}
