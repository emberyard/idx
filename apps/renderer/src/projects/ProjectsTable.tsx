import { ACTION_COPY, LISTS, PROJECTS_PAGE, RENDERER, TOP_BAR } from '#config';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { FlaskConical, FolderPlus, GitBranch, MessagesSquare, Pin } from 'lucide-react';
import { Fragment, type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { ProjectManageMenu } from '../browse/RowMenus';
import { folderIdTail, shortPath, useListKeys } from '../browse/Browser';
import type { ProjectCard } from '../host/rpc';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { useAppEntries, useNoTopBar } from '../shell/TopBar';
import { useActions, useIdx } from '../store/context';
import { needsYouByProject, useNeedsYouList } from '../store/attention';
import type { OpenMode } from '../store/actions';
import { useTryHideRev } from '../compare/tryHide';
import { type BrowserSort, isListedProject, isSandbox, projectInfos, projectLabel, sidebarChats } from '../store/selectors';
import { merge, useSidebarHold } from '../sidebar/stableOrder';
import { Button, DropdownMenu, EmptyState, IconButton, type MenuEntry, SearchField, SkeletonList, TextLink, Tooltip, Truncate, TruncatePath, type VirtualListHandle, VirtualList } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { hoverText, sinceLine, unsavedWhy } from './cards';
import { rowWhenLine } from '../sidebar/marks';
import { useOutsideCount, useOutsideCountsSync } from './outsideCounts';
import { type ProjectRow, projectRows, sortProjectRows, workingByProject } from './table';
import { MoreIcon, NewChatIcon } from '../ui/icons';

/** What the project's card has to say beyond "active": its state word, and the one-click Archive suggestion. Nothing for an active project. */
function StateNote({ card, now, name }: { card: ProjectCard | undefined; now: number; name: string }) {
  const actions = useActions();
  if (!card || card.computedAt === null || (card.state === 'active' && !card.suggestArchive)) return null;
  return (
    <span className="flex min-w-0 items-center gap-2 type-caption text-subtle-foreground" data-project-state={card.state}>
      {card.state === 'active' ? null : <Tooltip bare label={sinceLine(card, now)}><span aria-description={sinceLine(card, now)} className="truncate">{PROJECT_CARDS.copy.states[card.state]}</span></Tooltip>}
      {card.suggestArchive ? (
        <Tooltip label={PROJECT_CARDS.copy.suggestArchiveHint}>
          <TextLink data-project-suggest-archive={card.projectId} aria-label={`${PROJECT_CARDS.copy.suggestArchive}: ${name}`}
            onClick={() => void actions.archiveProject(card.projectId)} className="truncate type-caption no-underline hover:underline">
            {PROJECT_CARDS.copy.suggestArchive}
          </TextLink>
        </Tooltip>
      ) : null}
    </span>
  );
}

/** ticket 1555: how many chats the agents saved in this folder outside the app. Nothing at all when unknown or none. */
function FromTerminals({ folder }: { folder: string }) {
  const n = useOutsideCount(folder);
  if (!n) return null;
  return (
    <Tooltip bare label={PROJECTS_PAGE.fromTerminalsHint}>
      <span data-testid="projects-col-terminals" data-count={n} className="min-w-0 truncate type-meta text-muted-foreground">{PROJECTS_PAGE.fromTerminals(n)}</span>
    </Tooltip>
  );
}

/** The branches a line leaves unsaid. */
const USUAL_BRANCHES: ReadonlySet<string> = new Set(['main', 'master']);
const folderName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/**
 * ticket 2030: one project in the list: its folder, its whole name, and under it how many chats it has and how many work. What the count does not
 * say (a path the name does not, a branch other than main, unsaved work, a dormant folder) follows on the same line, and only then. New chat and
 * the menu are at the right.
 */
function Row({ r, now, where, active, selected, card, clash, sameName, wrap, onHover, onSelect, onAllChats }: {
  /** Another row shows the same readable path: add the folder number's last digits. */
  clash: boolean;
  /** Another project has the same name, so the path is what tells them apart. */
  sameName: boolean;
  /** Every row is in the DOM, so a long name takes a second line instead of being cut. */
  wrap: boolean;
  r: ProjectRow; now: number; where: 'here' | 'elsewhere' | null; active: boolean; selected: boolean; card: ProjectCard | undefined; onHover(): void; onSelect(): void; onAllChats(): void;
}) {
  const actions = useActions();
  const [renaming, setRenaming] = useState(false);
  const i = r.info;
  const name = projectLabel(i.project);
  // A sandbox is the app's own folder: its path is an id and its branch says nothing, so the line names it a sandbox instead.
  const sandbox = isSandbox(i.project);
  const branch = !sandbox && card && card.computedAt !== null && card.git && card.branch && !USUAL_BRANCHES.has(card.branch) ? card.branch : null;
  // The path is said only when the name does not already say it.
  const showPath = !sandbox && (clash || sameName || folderName(i.project.path) !== name);
  const hover = [hoverText(card, now), where === 'elsewhere' ? PROJECTS_PAGE.window.elsewhere : ''].filter(Boolean).join('\n');
  // The card's reading state: still reading, read with nothing to say, or read. A host that is done never leaves "reading" behind.
  const load = useIdx((s) => s.projectCardsLoad);
  const pending = !card || card.computedAt === null;
  const aboutState = pending && !card?.folderMissing ? (load === 'error' || load === 'settled' ? 'empty' : 'loading') : card?.description ? '' : 'empty';
  const tip = [hover, rowWhenLine(i.lastAt, now, ''), i.project.path].filter(Boolean).join('\n');
  const parts = [
    <span key="chats" data-project-chats-count={i.chats}>{PROJECTS_PAGE.chatsCount(i.chats)}</span>,
    r.working > 0 ? <span key="working" data-testid="projects-col-working" data-count={r.working}>{PROJECTS_PAGE.workingCount(r.working)}</span> : null,
    sandbox ? <span key="path" data-project-path aria-description={i.project.path}>{PROJECTS_PAGE.page.sandboxLine}</span>
      : <span key="path" data-project-path aria-description={i.project.path} className={showPath ? 'flex min-w-0 shrink' : 'sr-only'}>{showPath ? <TruncatePath path={`${shortPath(i.project.path)}${clash && folderIdTail(i.project.path) ? ` ${folderIdTail(i.project.path)}` : ''}`} className="pointer-events-none type-meta text-muted-foreground" /> : i.project.path}</span>,
    branch ? <span key="branch" className="flex min-w-0 shrink items-center gap-1"><GitBranch aria-hidden className="size-icon-status shrink-0" /><span className="truncate">{branch}</span></span> : null,
    card?.unsaved ? <Tooltip key="unsaved" bare describe={false} label={unsavedWhy(card).join('; ')}><span data-project-unsaved aria-description={unsavedWhy(card).join('; ')} className="shrink-0">{PROJECT_CARDS.copy.unsaved}</span></Tooltip> : null,
  ].filter((x) => x !== null);
  return (
    <div role="row" data-projects-row={i.project.id} data-active={active || undefined} data-selected={selected || undefined} aria-selected={selected} onMouseEnter={onHover}
      className="group relative flex h-full min-w-0 items-center gap-2 rounded-md p-2 transition-quick hover:bg-overlay-hover data-[active]:bg-overlay-hover data-[selected]:bg-overlay-selected">
      <PlaceIcon project={i.project} className="size-3.5 shrink-0" />
      {renaming ? (
        <div className="flex min-w-16 flex-1 items-center">
          <InlineEdit value={name} label={PROJECTS_PAGE.renameLabel} className="w-full" onDone={(next) => { setRenaming(false); if (next) void actions.renameProject(i.project.id, next); }} />
        </div>
      ) : (
        <div className="flex min-w-16 flex-1 flex-col">
          <button type="button" data-projects-open={i.project.id} onClick={(e) => (e.metaKey ? void actions.openProjectWindow(i.project.id) : e.altKey ? void actions.bringProjectHere(i.project.id) : onSelect())}
            className="flex w-full min-w-16 flex-col rounded-md text-left outline-none focus-ring">
            <span className="flex min-w-0 max-w-full items-center gap-1.5">
              {wrap ? <span className="min-w-0 break-words type-ui project-title text-foreground">{name}</span> : <Truncate text={name} className="type-ui project-title text-foreground" />}
              <SandboxBadge project={i.project} />
              {i.project.pinned ? <Pin aria-label="Pinned" role="img" className="size-icon-status shrink-0 text-muted-foreground" /> : null}
            </span>
            {/* ticket 1191: one kit tooltip for the line: the card's hover text, when it was last active, the full path. */}
            <Tooltip bare label={tip}>
              <span data-project-about={aboutState} aria-description={hover || undefined} className="flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 type-meta text-muted-foreground">
                {parts.map((part, n) => <Fragment key={part.key}>{n > 0 && (part.key !== 'path' || sandbox || showPath) ? <span aria-hidden>{'\u00b7'}</span> : null}{part}</Fragment>)}
              </span>
            </Tooltip>
          </button>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 empty:hidden">
            <StateNote card={card} now={now} name={name} />
            <FromTerminals folder={i.project.path} />
          </span>
        </div>
      )}
      <div className="flex w-14 shrink-0 items-center justify-end" data-row-actions>
        <Tooltip label={PROJECTS_PAGE.newChat}>
          <IconButton size="xs" variant="quiet" data-testid="projects-new-chat" label={`${PROJECTS_PAGE.newChat}: ${name}`} onClick={() => void actions.newChatInProject(i.project.id)}><NewChatIcon className="size-3.5" /></IconButton>
        </Tooltip>
        <ProjectManageMenu project={i.project} onAllChats={onAllChats} onRename={() => setRenaming(true)} />
      </div>
    </div>
  );
}

/** ticket 2044: the page's own menu: the order of the list, and the chats that belong to no project. */
export function ProjectsMenu({ onNoProject, className }: { onNoProject(): void; className?: string }) {
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const sort: BrowserSort = useIdx((s) => s.nav.homeSort);
  const hideRev = useTryHideRev();
  const noProject = useMemo(() => sidebarChats({ projects, sessions, pendingArchive }).length, [projects, sessions, pendingArchive, hideRev]);
  const listed = Object.values(projects).some(isListedProject);
  const noBar = useNoTopBar();
  const app = useAppEntries();
  const entries: MenuEntry[] = [
    ...(listed ? [
      { kind: 'label' as const, id: 'sort', label: `Sort ${PROJECTS_PAGE.searchLabel}` },
      ...PROJECTS_PAGE.sorts.map((o): MenuEntry => ({ kind: 'item', id: `sort-${o.id}`, label: o.label, checked: sort === o.id, onSelect: () => actions.setNav({ homeSort: o.id }) })),
    ] : []),
    ...(noProject > 0 ? [{ kind: 'separator' as const, id: 'no-project-sep' }, { kind: 'item' as const, id: 'no-project', label: PROJECTS_PAGE.noProjectRow(noProject), onSelect: onNoProject }] : []),
    // With no header over the page, the window's own rows are here.
    ...(noBar ? [{ kind: 'separator' as const, id: 'app-sep' }, ...app()] : []),
  ].filter((e, k, all) => e.kind !== 'separator' || (k > 0 && all[k - 1]!.kind !== 'separator' && k < all.length - 1));
  if (entries.length === 0) return null;
  return (
    <DropdownMenu label={PROJECTS_PAGE.title} align="end" openOn="first" entries={entries}
      trigger={(p) => <IconButton {...p} label={TOP_BAR.copy.moreMenu} size="sm" variant="quiet" data-testid="projects-menu" {...(className ? { className } : {})}><MoreIcon /></IconButton>} />
  );
}

const rowId = (r: ProjectRow): string => r.info.project.id;

/** The list's natural height when it is windowed. */
const tableHeight = (rows: number): string => `${rows * RENDERER.projects.tableRowPx}px`;

/**
 * ticket 1165 (wave 4): the Projects tab. One table of every project (open or not). The "Needs you" sort reads the single Needs you list, Working the
 * sidebar's chat list; the "No project" row opens the chats that belong to no folder. Virtualised, so hundreds of projects scroll at frame rate.
 */
export function ProjectsTable({ onAllChats, onAdd, selectedId, onSelect, below }: { onAllChats(projectId: string | null): void; onAdd(): void; /** Under the rows: the archived fold. */ below?: ReactNode; /** The project whose page shows (beside the list, or instead of it). */ selectedId?: string | null | undefined; onSelect(projectId: string): void }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const chatAgents = useIdx((s) => s.chatAgents);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const here = useIdx((s) => s.windowProjectIds);
  const myId = useIdx((s) => s.windowId);
  const cards = useIdx((s) => s.projectCards);
  useOutsideCountsSync();
  const openByWindow = useIdx((s) => s.openByWindow);
  const load = useIdx((s) => s.recentLoad);
  const query = useIdx((s) => s.nav.homeFilter);
  const sort: BrowserSort = useIdx((s) => s.nav.homeSort);
  const needsList = useNeedsYouList();
  const hideRev = useTryHideRev();
  const infos = useMemo(() => projectInfos({ projects, sessions, pendingArchive, attention, permissions }), [projects, sessions, pendingArchive, attention, permissions, hideRev]);
  const rows = useMemo(() => projectRows(infos, needsYouByProject(needsList), workingByProject({ sessions, pendingArchive, chatAgents })), [infos, needsList, sessions, pendingArchive, chatAgents, hideRev]);
  const list = useMemo(() => sortProjectRows(rows, query, sort), [rows, query, sort]);

  // ticket 1960: no row changes place while the pointer or the keyboard is here; a new search or sort applies at once.
  const root = useRef<HTMLDivElement>(null);
  const held = useSidebarHold(root);
  const order = useRef<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const orderKey = `${sort}\n${query}`;
  const wanted = list.map(rowId);
  order.current = { key: orderKey, ids: held && order.current.key === orderKey ? merge(order.current.ids, wanted, true) : wanted };
  const byId = new Map(list.map((r) => [rowId(r), r]));
  const items = order.current.ids.flatMap((id) => byId.get(id) ?? []);
  const elsewhere = useMemo(() => new Set(Object.entries(openByWindow).filter(([w]) => w !== myId).flatMap(([, ids]) => ids)), [openByWindow, myId]);
  const handle = useRef<VirtualListHandle>(null);
  const open = (idx: number, mode: OpenMode) => {
    const r = items[idx];
    if (!r) return;
    const id = r.info.project.id;
    // The keyboard keeps its meaning (Enter opens the project); a click on the name shows the project's page.
    void (mode === 'newWindow' ? actions.openProjectWindow(id) : mode === 'bringHere' ? actions.bringProjectHere(id) : actions.openChat(id));
  };
  const keys = useListKeys(order.current.ids, handle, open);
  const shownPaths = useMemo(() => { const m = new Map<string, number>(); for (const r of items) { const k = shortPath(r.info.project.path); m.set(k, (m.get(k) ?? 0) + 1); } return m; }, [items]);
  const sharedNames = useMemo(() => { const seen = new Set<string>(); const twice = new Set<string>(); for (const r of rows) { const n = projectLabel(r.info.project); if (seen.has(n)) twice.add(n); seen.add(n); } return twice; }, [rows]);
  const wrap = items.length <= LISTS.virtualizeOver;
  const firstLoad = load.status !== 'ready' && load.status !== 'error' && Object.keys(sessions).length === 0;
  return (
    <div ref={root} className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-1" data-project-browser data-projects-table>
      {/* ticket 1183 r2: with no project there is nothing to search or sort. */}
      {infos.length === 0 && !firstLoad ? null : (
        <SearchField label={`Search ${PROJECTS_PAGE.searchLabel}`} placeholder={PROJECTS_PAGE.find} className="border-border [&>svg]:size-icon-sm" value={query} onValueChange={(q) => actions.setNav({ homeFilter: q })} inputProps={{ 'data-browser-search': '' }}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Escape' && query) { e.stopPropagation(); actions.setNav({ homeFilter: '' }); return; } keys.onKeyDown(e); }} />
      )}
      {firstLoad ? <SkeletonList rows={3} rowClassName="h-session-card" label="Loading projects" /> : items.length === 0 ? (
        infos.length === 0 ? (
          // First launch: one centred block with the two ways to start (the polish pass's empty state).
          // ticket 1259 (large display): what a project gives you, the two ways to start, and beside them a small projects table in use (invented rows).
          <EmptyState variant="page" icon={FolderPlus} title={PROJECTS_PAGE.emptyTitle} description={PROJECTS_PAGE.emptyHint}
            benefits={PROJECTS_PAGE.emptyBenefits.map((b, i) => ({ icon: [MessagesSquare, GitBranch, FlaskConical][i] ?? FolderPlus, text: b }))}
            action={<div className="flex items-center gap-2" data-testid="projects-empty-actions">
              <Button variant="primary" data-makes onClick={onAdd}><FolderPlus aria-hidden />{ACTION_COPY.addFolder}</Button>
              <Button variant="secondary" data-makes onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{ACTION_COPY.newSandbox}</Button>
            </div>} />
        ) : <p role="status" className="px-2 py-4 text-sm text-muted-foreground">{ACTION_COPY.noMatch('projects', query)}</p>
      ) : (
        // ticket 2030: rows sit on the page with no lines between them; the list is as tall as its rows and scrolls inside once the page is full.
        <div role="table" aria-label={PROJECTS_PAGE.title} data-projects-list className="flex min-h-0 min-w-0 flex-col" style={{ flex: wrap ? '0 1 auto' : `0 1 ${tableHeight(items.length)}` }}>
          <VirtualList handle={handle} items={items} rowPx={RENDERER.projects.tableRowPx} grow role="list" label={PROJECTS_PAGE.title} className="min-h-0 flex-1"
            getKey={rowId}
            renderRow={(r, idx) => <Row r={r} wrap={wrap} clash={(shownPaths.get(shortPath(r.info.project.path)) ?? 0) > 1} sameName={sharedNames.has(projectLabel(r.info.project))} now={now} card={cards[r.info.project.id]} active={idx === keys.active} onHover={() => keys.setActive(idx)} onAllChats={() => onAllChats(r.info.project.id)}
              selected={selectedId === r.info.project.id} onSelect={() => onSelect(r.info.project.id)}
              where={here.includes(r.info.project.id) ? 'here' : elsewhere.has(r.info.project.id) ? 'elsewhere' : null} />} />
        </div>
      )}
      {below}
    </div>
  );
}
