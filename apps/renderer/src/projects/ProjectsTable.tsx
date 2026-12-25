import { ACTION_COPY, PROJECTS_PAGE, RENDERER } from '#config';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { FlaskConical, Folder, FolderPlus, GitBranch, MessageSquare, MessagesSquare, Pin } from 'lucide-react';
import { Fragment, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { ProjectManageMenu } from '../browse/RowMenus';
import { folderIdTail, shortPath, useListKeys } from '../browse/Browser';
import type { ProjectCard } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { needsYouByProject, useNeedsYouList } from '../store/attention';
import type { OpenMode } from '../store/actions';
import { useTryHideRev } from '../compare/tryHide';
import { type BrowserSort, chatsByProject, isSandbox, projectInfos, projectLabel, sidebarChats } from '../store/selectors';
import { merge, useSidebarHold } from '../sidebar/stableOrder';
import type { AgentChoice } from '#config';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { Badge, Button, Card, EmptyState, IconButton, SearchField, Segmented, Skeleton, SkeletonList, StatusGlyph, TextLink, Tooltip, Truncate, TruncatePath, type VirtualListHandle, VirtualList } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { aboutLine, hoverText, metaLine, sinceLine, unsavedWhy } from './cards';
import { useOutsideCount, useOutsideCountsSync } from './outsideCounts';
import { type ProjectRow, projectRows, sortProjectRows, workingByProject } from './table';
import { NewChatIcon } from '../ui/icons';

/**
 * ticket 1259 round 2: a project row is a plain line on the page, no table around it: the project's mark, its name over one quiet line that says only
 * what the name does not (path, a branch other than main, "Unsaved work"), what runs (only then), when it last moved, and on hover its actions. The
 * description is the row's hover text and leads the project page.
 */
const COL = {
  status: 'flex shrink-0 items-center gap-3 overflow-hidden',
  activity: 'hidden w-14 shrink-0 text-right tabular-nums @md:block',
  /** The row's own actions: a slot of its own (never drawn over another column); shown on hover, focus or the selected row. */
  actions: 'flex w-28 shrink-0 items-center justify-end gap-0.5',
} as const;

/** The project's own words only: no filler for a missing description, and "No git" is not worth a line. */
function quietMeta(card: ProjectCard | undefined): string {
  const m = metaLine(card);
  return m === PROJECT_CARDS.copy.noGit ? '' : m.replace(new RegExp(` · ${PROJECT_CARDS.copy.noGit}$`), '');
}

/** A path that keeps its last folder: the front is cut with "…", never the end (the folder is what tells two projects apart). */
export function MiddlePath({ path, className }: { path: string; className?: string }) {
  const i = path.lastIndexOf('/');
  const head = i > 0 ? shortPath(path.slice(0, i)) + '/' : '';
  const tail = i >= 0 ? path.slice(i + 1) : path;
  return (
    <Tooltip bare label={path}>
      <span aria-description={path} className={cn('flex w-full min-w-0 text-xs text-muted-foreground', className)}>
        <span className="min-w-0 truncate">{head}</span><span className="max-w-full shrink-0 truncate">{tail}</span>
      </span>
    </Tooltip>
  );
}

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
      <span data-testid="projects-col-terminals" data-count={n} className="hidden shrink-0 truncate type-meta text-muted-foreground @2xl:block">{PROJECTS_PAGE.fromTerminals(n)}</span>
    </Tooltip>
  );
}

/** Running, in words: "1 working". Nothing at rest (an idle project is the quiet default). ticket 1950: what waits is counted on the Inbox button only. */
function StatusCell({ r }: { r: ProjectRow }) {
  if (r.working === 0) return null;
  return (
    <span className={COL.status}>
      <span data-testid="projects-col-working" data-count={r.working} className="flex items-center gap-1.5">
        <StatusGlyph kind="working" label={PROJECTS_PAGE.workingCount(r.working)} />
        <span className="truncate type-meta text-muted-foreground">{PROJECTS_PAGE.workingCount(r.working)}</span>
      </span>
    </span>
  );
}

/** The branches a line leaves unsaid. */
const USUAL_BRANCHES: ReadonlySet<string> = new Set(['main', 'master']);
const folderName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

function Row({ r, now, where, active, selected, card, agents, clash, sameName, onHover, onSelect, onAllChats }: {
  /** Another row shows the same readable path: add the folder number's last digits. */
  clash: boolean;
  /** Another project has the same name, so the path is what tells them apart. */
  sameName: boolean;
  r: ProjectRow; now: number; where: 'here' | 'elsewhere' | null; active: boolean; selected: boolean; card: ProjectCard | undefined; agents: readonly AgentChoice[]; onHover(): void; onSelect(): void; onAllChats(): void;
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
  const secondLine = sandbox || showPath || branch !== null || Boolean(card?.unsaved);
  const hover = [hoverText(card, now), where === 'elsewhere' ? PROJECTS_PAGE.window.elsewhere : ''].filter(Boolean).join('\n');
  // The card's reading state on the quiet line: still reading, read with nothing to say, or read. A host that is done never leaves "reading" behind.
  const load = useIdx((s) => s.projectCardsLoad);
  const pending = !card || card.computedAt === null;
  const aboutState = pending && !card?.folderMissing ? (load === 'error' || load === 'settled' ? 'empty' : 'loading') : card?.description ? '' : 'empty';
  return (
    <div role="row" data-projects-row={i.project.id} data-active={active || undefined} data-selected={selected || undefined} aria-selected={selected} onMouseEnter={onHover}
      data-reveal-group="" data-reveal-on={active || selected ? '' : undefined} className="group relative flex h-full min-w-0 items-center gap-3 border-b border-border px-3 transition-quick hover:bg-overlay-hover data-[active]:bg-overlay-hover data-[selected]:bg-overlay-selected">
      <PlaceIcon project={i.project} className="size-icon shrink-0 text-muted-foreground" />
      {renaming ? (
        <div className="flex h-full min-w-16 flex-1 items-center @2xl:min-w-40">
          <InlineEdit value={name} label={PROJECTS_PAGE.renameLabel} className="w-full" onDone={(next) => { setRenaming(false); if (next) void actions.renameProject(i.project.id, next); }} />
        </div>
      ) : (
      <button type="button" data-projects-open={i.project.id} onClick={(e) => (e.metaKey ? void actions.openProjectWindow(i.project.id) : e.altKey ? void actions.bringProjectHere(i.project.id) : onSelect())}
        className="flex h-full min-w-16 flex-1 flex-col justify-center gap-0.5 rounded-md text-left outline-none focus-ring @2xl:min-w-40">
        {/* ticket 1191: one kit tooltip for the line (the card's hover text, then the full path); a row with no second line carries it on the name. */}
        {(() => {
          const tip = [hover, i.project.path].filter(Boolean).join('\n');
          const title = (
            <span className="flex min-w-0 items-center gap-1.5">
              <Truncate text={name} className="type-ui font-medium text-foreground" />
              <SandboxBadge project={i.project} />
              {i.project.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-muted-foreground" /> : null}
            </span>
          );
          const path = sandbox ? <span data-project-path aria-description={i.project.path} className="shrink-0">{PROJECTS_PAGE.page.sandboxLine}</span>
            : <span data-project-path aria-description={i.project.path} className={showPath ? 'flex min-w-0 shrink' : 'sr-only'}>{showPath ? <TruncatePath path={`${shortPath(i.project.path)}${clash && folderIdTail(i.project.path) ? ` ${folderIdTail(i.project.path)}` : ''}`} className="pointer-events-none type-caption text-subtle-foreground" /> : i.project.path}</span>;
          const parts = [
            sandbox || showPath ? <Fragment key="path">{path}</Fragment> : null,
            branch ? <span key="branch" className="flex min-w-0 max-w-1/3 shrink-0 items-center gap-1"><GitBranch aria-hidden className="size-icon-status shrink-0" /><span className="truncate">{branch}</span></span> : null,
            card?.unsaved ? <Tooltip key="unsaved" bare describe={false} label={unsavedWhy(card).join('; ')}><span data-project-unsaved aria-description={unsavedWhy(card).join('; ')} className="shrink-0">{PROJECT_CARDS.copy.unsaved}</span></Tooltip> : null,
          ].filter((x) => x !== null);
          const about = (
            <span data-project-about={aboutState} aria-description={hover || undefined} className={secondLine ? 'flex min-w-0 items-center gap-1.5 type-caption text-subtle-foreground' : 'sr-only'}>
              {sandbox || showPath ? null : path}
              {parts.map((part, n) => <Fragment key={part.key}>{n > 0 ? <span aria-hidden>·</span> : null}{part}</Fragment>)}
            </span>
          );
          return secondLine
            ? <>{title}<Tooltip bare label={tip}>{about}</Tooltip></>
            : <Tooltip bare label={tip}><span className="flex min-w-0 flex-col">{title}{about}</span></Tooltip>;
        })()}
      </button>
      )}
      <StateNote card={card} now={now} name={name} />
      <FromTerminals folder={i.project.path} />
      <StatusCell r={r} />
      <span className={cn(COL.activity, 'type-meta text-muted-foreground')}>{formatAge(now - i.lastAt)}</span>
      {/* The row's actions have a slot of their own (no column is ever drawn over): shown on hover, focus or the keyboard row. */}
      <div className={COL.actions} data-row-actions>
        <span data-reveal="" className="flex items-center gap-0.5 transition-quick">
          <Tooltip label={PROJECTS_PAGE.newChat}>
            <IconButton size="xs" variant="quiet" data-testid="projects-new-chat" label={`${PROJECTS_PAGE.newChat}: ${name}`} onClick={() => void actions.newChatInProject(i.project.id)}><NewChatIcon /></IconButton>
          </Tooltip>
          <Tooltip label={i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pinProject}>
            <IconButton label={`${i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pin}: ${name}`} size="xs" variant="quiet" onClick={() => void actions.pinProject(i.project.id, !i.project.pinned)}>
              <Pin />
            </IconButton>
          </Tooltip>
        </span>
        {/* ticket 1259 round 2 (owner sweep): every row action, the menu too, shows on hover, focus or the keyboard row; the list at rest is names only. */}
        <span data-reveal="" className="transition-quick"><ProjectManageMenu project={i.project} onAllChats={onAllChats} onRename={() => setRenaming(true)} /></span>
      </div>
    </div>
  );
}

function NoProjectRow({ count, active, onOpen, onHover }: { count: number; active: boolean; onOpen(): void; onHover(): void }) {
  return (
    <div role="row" data-projects-no-project data-active={active || undefined} onMouseEnter={onHover} className="flex h-full items-center gap-3 px-3 transition-quick hover:bg-overlay-hover data-[active]:bg-overlay-hover">
      <MessageSquare aria-hidden className="size-icon shrink-0 text-muted-foreground" />
      <button type="button" data-testid="projects-no-project-row" onClick={onOpen} className="flex h-full min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-md text-left outline-none focus-ring">
        <Truncate text={PROJECTS_PAGE.noProjectRow(count)} className="type-ui font-medium text-foreground" />
        <span className="truncate type-caption text-subtle-foreground">{PROJECTS_PAGE.noProjectAbout}</span>
      </button>
    </div>
  );
}

/** Search and the sort (Recent · Name · Needs you) as quiet text: no field box beyond the search's own, no segmented frame. The sort ids are the window's stored `homeSort` values. */
function TableHead({ query, setQuery, sort, setSort, onKeyDown }: { query: string; setQuery(q: string): void; sort: BrowserSort; setSort(s: BrowserSort): void; onKeyDown(e: KeyboardEvent<HTMLInputElement>): void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 pb-2">
      <div className="min-w-0 max-w-sm flex-1">
        <SearchField label={`Search ${PROJECTS_PAGE.searchLabel}`} placeholder={`Search ${PROJECTS_PAGE.searchLabel}`} value={query} onValueChange={setQuery} onKeyDown={onKeyDown} size="sm" inputProps={{ 'data-browser-search': '' }} />
      </div>
      <div role="group" aria-label={`Sort ${PROJECTS_PAGE.searchLabel}`} data-projects-sort className="ml-auto flex items-center gap-0.5">
        {PROJECTS_PAGE.sorts.map((o) => (
          <Button key={o.id} size="xs" variant="quiet" look="text" aria-pressed={sort === o.id} data-sort={o.id} onClick={() => setSort(o.id)}
            className={sort === o.id ? 'text-foreground' : 'text-muted-foreground'}>{o.label}</Button>
        ))}
      </div>
    </div>
  );
}

type Item = { kind: 'project'; r: ProjectRow } | { kind: 'none' };
const itemId = (it: Item): string => (it.kind === 'none' ? 'no-project' : it.r.info.project.id);

/** The list's natural height: the rows and the hairline above them. */
const tableHeight = (rows: number): string => `${rows * RENDERER.projects.tableRowPx + 1}px`;

/**
 * ticket 1165 (wave 4): the Projects tab. One table of every project (open or not). The "Needs you" sort reads the single Needs you list, Working the
 * sidebar's chat list; the "No project" row opens the chats that belong to no folder. Virtualised, so hundreds of projects scroll at frame rate.
 */
export function ProjectsTable({ onAllChats, onAdd, selectedId, onSelect }: { onAllChats(projectId: string | null): void; onAdd(): void; /** The project whose page shows (beside the list, or instead of it). */ selectedId?: string | null | undefined; onSelect(projectId: string): void }) {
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
  const noProject = useMemo(() => sidebarChats({ projects, sessions, pendingArchive }).length, [projects, sessions, pendingArchive, hideRev]);
  const sorted = useMemo<Item[]>(() => [...list.map((r): Item => ({ kind: 'project', r })), ...(noProject > 0 && query.trim() === '' ? [{ kind: 'none' } as Item] : [])], [list, noProject, query]);
  // ticket 1960: no row changes place while the pointer or the keyboard is here; a new search or sort applies at once.
  const root = useRef<HTMLDivElement>(null);
  const held = useSidebarHold(root);
  const order = useRef<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const orderKey = `${sort}\n${query}`;
  const wanted = sorted.map(itemId);
  order.current = { key: orderKey, ids: held && order.current.key === orderKey ? merge(order.current.ids, wanted, true) : wanted };
  const byId = new Map(sorted.map((it) => [itemId(it), it]));
  const items = order.current.ids.flatMap((id) => byId.get(id) ?? []);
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
  }, [sessions, pendingArchive, profiles, hideRev]);
  const handle = useRef<VirtualListHandle>(null);
  const open = (idx: number, mode: OpenMode) => {
    const it = items[idx];
    if (!it) return;
    if (it.kind === 'none') { onAllChats(null); return; }
    const id = it.r.info.project.id;
    // The keyboard keeps its meaning (Enter opens the project); a click on the name shows the project's page.
    void (mode === 'newWindow' ? actions.openProjectWindow(id) : mode === 'bringHere' ? actions.bringProjectHere(id) : actions.openChat(id));
  };
  const keys = useListKeys(order.current.ids, handle, open);
  const shownPaths = useMemo(() => { const m = new Map<string, number>(); for (const it of items) if (it.kind !== 'none') { const k = shortPath(it.r.info.project.path); m.set(k, (m.get(k) ?? 0) + 1); } return m; }, [items]);
  const sharedNames = useMemo(() => { const seen = new Set<string>(); const twice = new Set<string>(); for (const r of rows) { const n = projectLabel(r.info.project); if (seen.has(n)) twice.add(n); seen.add(n); } return twice; }, [rows]);
  const firstLoad = load.status !== 'ready' && load.status !== 'error' && Object.keys(sessions).length === 0;
  return (
    <div ref={root} className="@container flex min-h-0 min-w-0 flex-1 flex-col" data-project-browser data-projects-table>
      {/* ticket 1183 r2: with no project there is nothing to search or sort. */}
      {infos.length === 0 && !firstLoad ? null : <TableHead query={query} setQuery={(q) => actions.setNav({ homeFilter: q })} sort={sort} setSort={(v) => actions.setNav({ homeSort: v })}
        onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); actions.setNav({ homeFilter: '' }); return; } keys.onKeyDown(e); }} />}
      {firstLoad ? <SkeletonList rows={3} rowClassName="h-session-card" label="Loading projects" /> : items.length === 0 ? (
        infos.length === 0 ? (
          // First launch: one centred block with the two ways to start (the polish pass's empty state).
          // ticket 1259 (large display): what a project gives you, the two ways to start, and beside them a small projects table in use (invented rows).
          <EmptyState variant="page" icon={FolderPlus} title={PROJECTS_PAGE.emptyTitle} description={PROJECTS_PAGE.emptyHint}
            benefits={PROJECTS_PAGE.emptyBenefits.map((b, i) => ({ icon: [MessagesSquare, GitBranch, FlaskConical][i] ?? FolderPlus, text: b }))}
            action={<div className="flex items-center gap-2" data-testid="projects-empty-actions">
              <Button variant="primary" onClick={onAdd}><FolderPlus aria-hidden />{ACTION_COPY.addFolder}</Button>
              <Button variant="secondary" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{ACTION_COPY.newSandbox}</Button>
            </div>} />
        ) : <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{ACTION_COPY.noMatch('projects', query)}</p>
      ) : (
        // ticket 1259 round 2: no box around the list: rows sit on the page with a hairline under each; the list is as tall as its rows and scrolls inside once the page is full.
        <div role="table" aria-label={PROJECTS_PAGE.title} data-projects-list className="flex min-h-0 min-w-0 flex-col border-t border-border" style={{ flex: `0 1 ${tableHeight(items.length)}` }}>
          <VirtualList handle={handle} items={items} rowPx={RENDERER.projects.tableRowPx} role="list" label={PROJECTS_PAGE.title} className="min-h-0 flex-1"
            getKey={itemId}
            renderRow={(it, idx) => it.kind === 'none'
              ? <NoProjectRow count={noProject} active={idx === keys.active} onHover={() => keys.setActive(idx)} onOpen={() => onAllChats(null)} />
              : <Row r={it.r} clash={(shownPaths.get(shortPath(it.r.info.project.path)) ?? 0) > 1} sameName={sharedNames.has(projectLabel(it.r.info.project))} now={now} card={cards[it.r.info.project.id]} agents={agentsBy.get(it.r.info.project.id) ?? []} active={idx === keys.active} onHover={() => keys.setActive(idx)} onAllChats={() => onAllChats(it.r.info.project.id)}
                selected={selectedId === it.r.info.project.id} onSelect={() => onSelect(it.r.info.project.id)}
                where={here.includes(it.r.info.project.id) ? 'here' : elsewhere.has(it.r.info.project.id) ? 'elsewhere' : null} />} />
        </div>
      )}
    </div>
  );
}
