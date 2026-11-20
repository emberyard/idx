import { ACTION_COPY, PROJECTS_PAGE, RENDERER } from '#config';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { FlaskConical, Folder, FolderPlus, GitBranch, MessageSquare, MessageSquarePlus, MessagesSquare, Pin } from 'lucide-react';
import { type KeyboardEvent, useMemo, useRef } from 'react';
import { ProjectManageMenu } from '../browse/RowMenus';
import { shortPath, useListKeys } from '../browse/Browser';
import type { ProjectCard } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { needsYouByProject, useNeedsYouList } from '../store/attention';
import type { OpenMode } from '../store/actions';
import { type BrowserSort, chatsByProject, projectInfos, projectLabel, sidebarChats } from '../store/selectors';
import type { AgentChoice } from '#config';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { EmptyShowcase } from '../shell/EmptyShowcase';
import { Badge, Button, Card, IconButton, SearchField, Segmented, Skeleton, SkeletonList, StatusGlyph, TextLink, Tooltip, Truncate, TruncatePath, type VirtualListHandle, VirtualList } from '../ui';
import { aboutLine, hoverText, metaLine, sinceLine, unsavedWhy } from './cards';
import { type ProjectRow, projectRows, sortProjectRows, workingByProject } from './table';

/**
 * ticket 1259 (pages): one set of column classes shared by the header and every row so they line up. A row is 56 px: a 32 px project tile, the name over its
 * path (middle-cut), what it is, which CLIs its chats run on, what is waiting or running, when it last moved, and New chat. Columns give way from the right.
 */
const COL = {
  tile: 'relative flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground',
  // N10-95-03: the description answers "which project is this", so it gets the bigger share and shows from a 768 px table; Path and State give way first.
  name: 'flex min-w-16 flex-[2] flex-col justify-center gap-0.5 @2xl:min-w-40',
  about: 'hidden min-w-48 flex-[3] flex-col justify-center gap-0.5 @3xl:flex',
  clis: 'hidden w-16 shrink-0 items-center gap-1 @2xl:flex',
  status: 'flex w-28 shrink-0 flex-col items-start justify-center gap-0.5 overflow-hidden',
  chats: 'hidden w-12 shrink-0 text-right tabular-nums @5xl:block',
  activity: 'hidden w-16 shrink-0 text-right tabular-nums @xl:block',
  state: 'hidden w-28 shrink-0 @6xl:block',
  /** The row's own actions: a slot in the row (never drawn over a column), wide enough for New chat, Pin and the menu (ticket 1259: 144 px let New chat spill over Active). */
  actions: 'flex w-44 shrink-0 items-center justify-end gap-1',
  window: 'hidden w-28 shrink-0 @7xl:block',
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
    <span className={cn(COL.about)} data-project-about title={hoverText(card, now) || undefined}>
      {text ? <span className={cn('block truncate type-meta', card?.description ? 'text-foreground' : 'text-muted-foreground')}>{text}</span> : null}
      {meta ? <span className="block truncate type-caption text-subtle-foreground">{meta}</span> : null}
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

/** Waiting and running, in words: "2 need you", "1 working". Nothing at rest (an idle project is the quiet default). */
function StatusCell({ r }: { r: ProjectRow }) {
  return (
    <span className={COL.status}>
      <span data-testid="projects-col-needs" data-count={r.needs} className={cn('flex max-w-full items-center gap-1.5 overflow-hidden', r.needs === 0 && 'hidden')}>
        <StatusGlyph kind="approval" mark="dot" label={PROJECTS_PAGE.needsCount(r.needs)} />
        <span className="truncate type-meta font-medium text-attn-text">{PROJECTS_PAGE.needsShort(r.needs)}</span>
      </span>
      <span data-testid="projects-col-working" data-count={r.working} className={cn('flex max-w-full items-center gap-1.5 overflow-hidden', r.working === 0 && 'hidden')}>
        <StatusGlyph kind="working" label={PROJECTS_PAGE.workingCount(r.working)} />
        <span className="truncate type-meta text-muted-foreground">{PROJECTS_PAGE.workingCount(r.working)}</span>
      </span>
    </span>
  );
}

/** The CLIs this project's chats run on, newest first, up to three marks (always drawn: here the mark answers "which CLI", not "which is unusual"). */
function ClisCell({ agents }: { agents: readonly AgentChoice[] }) {
  return (
    <span className={COL.clis} data-testid="projects-col-clis">
      {agents.slice(0, 3).map((a) => <CliMark key={a} agent={a} always surface="panel" />)}
    </span>
  );
}

function Row({ r, now, where, active, card, agents, onHover, showWindow, showState, onAllChats }: {
  r: ProjectRow; now: number; where: 'here' | 'elsewhere' | null; active: boolean; card: ProjectCard | undefined; agents: readonly AgentChoice[]; onHover(): void; showWindow: boolean; showState: boolean; onAllChats(): void;
}) {
  const actions = useActions();
  const i = r.info;
  const name = projectLabel(i.project);
  return (
    <div role="row" data-projects-row={i.project.id} data-active={active || undefined} aria-selected={active} onMouseEnter={onHover}
      className="group relative flex h-full min-w-0 items-center gap-3 overflow-hidden border-b border-border pl-3 pr-2 transition-quick state-fill data-[active]:bg-overlay-selected">
      <span className={COL.tile} aria-hidden>
        <PlaceIcon project={i.project} className="size-icon shrink-0" />
      </span>
      <button type="button" data-projects-open={i.project.id} onClick={(e) => void (e.metaKey ? actions.openProjectWindow(i.project.id) : e.altKey ? actions.bringProjectHere(i.project.id) : actions.openChat(i.project.id))}
        className={cn(COL.name, 'h-full rounded-md text-left outline-none focus-ring')}>
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={name} className="header-title" />
          <SandboxBadge project={i.project} />
          {i.project.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-muted-foreground" /> : null}
        </span>
        <span title={i.project.path} data-project-path className="flex min-w-0"><TruncatePath path={shortPath(i.project.path)} className="type-caption text-subtle-foreground" /></span>
      </button>
      <AboutCell card={card} now={now} />
      <ClisCell agents={agents} />
      <StatusCell r={r} />
      <span className={cn(COL.chats, 'type-meta text-muted-foreground')}>{i.chats > 0 ? i.chats : null}</span>
      <span className={cn(COL.activity, 'type-meta text-muted-foreground')}>{formatAge(now - i.lastAt)}</span>
      {showState ? <StateCell card={card} now={now} name={name} /> : null}
      {showWindow ? <span className={cn(COL.window, 'type-meta text-muted-foreground')}>{where === 'elsewhere' ? PROJECTS_PAGE.window.elsewhere : where === 'here' ? PROJECTS_PAGE.window.here : PROJECTS_PAGE.window.closed}</span> : null}
      {/* The row's actions have a slot of their own (no column is ever drawn over): the menu is always there, New chat and Pin join it on hover, focus or the selected row. */}
      <div className={COL.actions} data-row-actions>
        <span className="flex items-center gap-1 opacity-0 transition-quick focus-within:opacity-100 group-hover:opacity-100 group-data-[active]:opacity-100">
          <Button size="xs" variant="secondary" data-testid="projects-new-chat" aria-label={`${PROJECTS_PAGE.newChat}: ${name}`} onClick={() => void actions.newChatInProject(i.project.id)}><MessageSquarePlus aria-hidden />{PROJECTS_PAGE.newChat}</Button>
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
    <div role="row" data-projects-no-project data-active={active || undefined} onMouseEnter={onHover} className="flex h-full items-center gap-3 pl-3 pr-2 transition-quick state-fill data-[active]:bg-overlay-selected">
      <span className={COL.tile} aria-hidden><MessageSquare className="size-icon" /></span>
      <button type="button" data-testid="projects-no-project-row" onClick={onOpen} className={cn(COL.name, 'h-full rounded-md text-left outline-none focus-ring')}>
        <Truncate text={PROJECTS_PAGE.noProjectRow(count)} className="header-title" />
        <span className="truncate type-caption text-subtle-foreground">{PROJECTS_PAGE.noProjectAbout}</span>
      </button>
    </div>
  );
}

function TableHeader({ showWindow, showState }: { showWindow: boolean; showState: boolean }) {
  return (
    <div role="row" className="flex h-9 shrink-0 items-center gap-3 border-b border-border pl-3 pr-2 whitespace-nowrap group-label text-muted-foreground">
      <span aria-hidden className={cn(COL.tile, 'h-0 bg-transparent')} />
      <span role="columnheader" className={COL.name}>{PROJECTS_PAGE.columns.name}</span>
      <span role="columnheader" className={COL.about}>{PROJECT_CARDS.copy.column}</span>
      <span role="columnheader" className={COL.clis}>{PROJECTS_PAGE.columns.clis}</span>
      <span role="columnheader" className={COL.status}>{PROJECTS_PAGE.columns.status}</span>
      <span role="columnheader" className={cn(COL.chats, 'text-right')}>{PROJECTS_PAGE.columns.chats}</span>
      <span role="columnheader" className={cn(COL.activity, 'text-right')}>{PROJECTS_PAGE.columns.activityShort}</span>
      {showState ? <span role="columnheader" className={COL.state}>{PROJECTS_PAGE.statesColumn}</span> : null}
      {showWindow ? <span role="columnheader" className={COL.window}>{PROJECTS_PAGE.columns.window}</span> : null}
      <span aria-hidden className={COL.actions} />
    </div>
  );
}

/** Search and the sort (Recent · Name · Needs you). The sort ids are the window's stored `homeSort` values. */
function TableHead({ query, setQuery, sort, setSort, onKeyDown }: { query: string; setQuery(q: string): void; sort: BrowserSort; setSort(s: BrowserSort): void; onKeyDown(e: KeyboardEvent<HTMLInputElement>): void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 pb-3">
      <div className="min-w-48 max-w-sm flex-1 basis-48">
        <SearchField label={`Search ${PROJECTS_PAGE.searchLabel}`} placeholder={`Search ${PROJECTS_PAGE.searchLabel}`} value={query} onValueChange={setQuery} onKeyDown={onKeyDown} size="sm" inputProps={{ 'data-browser-search': '' }} />
      </div>
      <span className="ml-auto" />
      <Segmented label={`Sort ${PROJECTS_PAGE.searchLabel}`} value={sort} onValueChange={setSort} options={PROJECTS_PAGE.sorts.map((o) => ({ value: o.id, label: o.label }))} />
    </div>
  );
}

type Item = { kind: 'project'; r: ProjectRow } | { kind: 'none' };

/** The card's natural height: the header row, the rows and the card's two hairlines. */
const tableHeight = (rows: number): string => `${RENDERER.projects.tableHeadPx + rows * RENDERER.projects.tableRowPx + 2}px`;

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
  const profiles = useIdx((s) => s.profiles);
  // Which CLIs each project's chats run on, newest chat first (one pass over the listed chats).
  const agentsBy = useMemo(() => {
    const out = new Map<string, AgentChoice[]>();
    for (const [pid, chats] of chatsByProject({ sessions, pendingArchive })) {
      const seen: AgentChoice[] = [];
      for (const c of [...chats].sort((a, b) => b.lastEventAt - a.lastEventAt)) { const a = agentOfSession(c, profiles); if (a && !seen.includes(a)) seen.push(a); }
      out.set(pid, seen);
    }
    return out;
  }, [sessions, pendingArchive, profiles]);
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
          // ticket 1259 (large display): what a project gives you, the two ways to start, and beside them a small projects table in use (invented rows).
          <EmptyShowcase icon={FolderPlus} title={PROJECTS_PAGE.emptyTitle} meaning={PROJECTS_PAGE.emptyHint}
            benefits={PROJECTS_PAGE.emptyBenefits.map((b, i) => ({ icon: [MessagesSquare, GitBranch, FlaskConical][i] ?? FolderPlus, text: b }))}
            action={<div className="flex items-center gap-2" data-testid="projects-empty-actions">
              <Button onClick={onAdd}><FolderPlus aria-hidden />{ACTION_COPY.addFolder}</Button>
              <Button variant="secondary" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{ACTION_COPY.newSandbox}</Button>
            </div>}
            example={(
              <Card padded={false} className="flex flex-col overflow-hidden">
                {PROJECTS_PAGE.emptyExample.map((r, i) => (
                  <div key={r.name} className={cn('flex items-center gap-3 px-4 py-3', i > 0 && 'border-t border-border')}>
                    <Folder className="size-icon shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-col"><span className="type-ui font-medium text-foreground">{r.name}</span><span className="type-caption text-subtle-foreground">{r.path}</span></span>
                    <span className={cn('ml-auto type-meta', r.attn ? 'text-foreground' : 'text-muted-foreground')}>{r.state}</span>
                  </div>
                ))}
              </Card>
            )} />
        ) : <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{ACTION_COPY.noMatch('projects', query)}</p>
      ) : (
        // The card is as tall as its rows (never a tall empty box under four projects) and scrolls inside once the page is full.
        <Card padded={false} role="table" aria-label={PROJECTS_PAGE.title} className="flex min-h-0 flex-col overflow-hidden" style={{ flex: `0 1 ${tableHeight(items.length)}` }}>
          <TableHeader showWindow={elsewhere.size > 0} showState={showState} />
          <VirtualList handle={handle} items={items} rowPx={RENDERER.projects.tableRowPx} role="list" label={PROJECTS_PAGE.title} className="min-h-0 flex-1"
            getKey={(it) => (it.kind === 'none' ? 'no-project' : it.r.info.project.id)}
            renderRow={(it, idx) => it.kind === 'none'
              ? <NoProjectRow count={noProject} active={idx === keys.active} onHover={() => keys.setActive(idx)} onOpen={() => onAllChats(null)} />
              : <Row r={it.r} now={now} card={cards[it.r.info.project.id]} agents={agentsBy.get(it.r.info.project.id) ?? []} active={idx === keys.active} onHover={() => keys.setActive(idx)} onAllChats={() => onAllChats(it.r.info.project.id)}
                where={here.includes(it.r.info.project.id) ? 'here' : elsewhere.has(it.r.info.project.id) ? 'elsewhere' : null} showWindow={elsewhere.size > 0} showState={showState} />} />
        </Card>
      )}
    </div>
  );
}
