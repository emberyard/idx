import { ArchivedTab } from './ArchivedTab';
import { ACTION_COPY, keysFor, PRODUCT_NAME, PROJECTS_PAGE, RENDERER } from '#config';
import { FOUND_FOLDERS } from '@idx/protocol/config-found-folders';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { FlaskConical, FolderPlus, Pin, PinOff } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ProjectRowMenu } from '../browse/RowMenus';
import { ChatBrowserList, ListHeader, shortPath, statusText, useListKeys } from '../browse/Browser';
import type { OpenMode } from '../store/actions';
import { aboutLine, hoverText, metaLine, sinceLine, unsavedWhy, useProjectCardsSync } from './cards';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import type { ProjectCard } from '../host/rpc';
import { useElementWidth } from '../lib/useElementWidth';
import { useNow } from '../lib/useNow';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { useLab } from '../store/labs';
import { FoundFoldersPanel } from './FoundFolders';
import { browseProjects, type BrowserSort, homeRecents, isListedProject, isQuickChat, projectInfos, type ProjectInfo, projectLabel, sessionLabel, sidebarChats } from '../store/selectors';
import { Button, EmptyState, IconButton, SkeletonList, StatusGlyph, Tooltip, Truncate, VirtualList, type VirtualListHandle, WaitingMark } from '../ui';
import { ChatMark } from '../sidebar/marks';
import { rovingTab } from '../ui/tablist';
import { YantraHomeButton } from '../yantra-import/YantraPicker';
import { CliMark } from '../ui/CliMark';

/** One set of column classes shared by the header and every row, so they line up. */
const COL = {
  status: 'flex size-icon shrink-0 items-center justify-center',
  name: 'flex min-w-0 flex-[3] items-center gap-1.5',
  about: 'hidden min-w-0 flex-[3] @xl:block',
  path: 'hidden min-w-0 flex-[2] @5xl:block',
  state: 'hidden w-32 shrink-0 @2xl:block',
  chats: 'hidden w-16 shrink-0 text-right tabular-nums @lg:block',
  activity: 'hidden w-24 shrink-0 text-right tabular-nums @xl:block',
  window: 'hidden w-36 shrink-0 @3xl:block',
  actions: 'flex w-44 shrink-0 items-center justify-end gap-1',
} as const;

function WindowCell({ where }: { where: 'here' | 'elsewhere' | null }) {
  return <span className="text-xs text-muted-foreground">{where === 'elsewhere' ? PROJECTS_PAGE.window.elsewhere : where === 'here' ? PROJECTS_PAGE.window.here : PROJECTS_PAGE.window.closed}</span>;
}

/** ticket 706 the "What it is" cell: the one line, then stack and remote under it. Both truncate with the full text on hover. */
function AboutCell({ card, now }: { card: ProjectCard | undefined; now: number }) {
  const meta = metaLine(card);
  return (
    <span className={cn(COL.about, 'flex-col justify-center')} data-project-about title={hoverText(card, now) || undefined}>
      <Truncate text={aboutLine(card)} className={cn('block text-sm', card?.description ? 'text-foreground' : 'text-muted-foreground')} />
      {meta ? <Truncate text={meta} className="block text-xs text-muted-foreground" /> : null}
    </span>
  );
}

/** ticket 706 the State cell: Active / Quiet / Dormant, then what is unsaved, or the quiet "Suggest archive" for a long-dormant folder with nothing to lose. */
function StateCell({ card, now, name }: { card: ProjectCard | undefined; now: number; name: string }) {
  const actions = useActions();
  if (!card || card.computedAt === null) return <span className={COL.state} />;
  const why = unsavedWhy(card).join('; ');
  return (
    <span className={cn(COL.state, 'min-w-0')} data-project-state={card.state}>
      <span title={sinceLine(card, now)} className="block truncate text-xs text-muted-foreground">{PROJECT_CARDS.copy.states[card.state]}</span>
      {card.unsaved ? <span data-project-unsaved title={why} className="block truncate text-xs font-medium text-foreground">{PROJECT_CARDS.copy.unsaved}</span> : null}
      {card.suggestArchive ? (
        <button type="button" data-project-suggest-archive={card.projectId} title={PROJECT_CARDS.copy.suggestArchiveHint} aria-label={`${PROJECT_CARDS.copy.suggestArchive}: ${name}`}
          onClick={() => void actions.archiveProject(card.projectId)} className="block max-w-full truncate rounded-sm text-left text-xs text-muted-foreground underline-offset-2 transition-quick hover:text-foreground hover:underline focus-ring">
          {PROJECT_CARDS.copy.suggestArchive}
        </button>
      ) : null}
    </span>
  );
}

function Row({ i, now, where, active, card, onHover, showWindow }: { i: ProjectInfo; now: number; where: 'here' | 'elsewhere' | null; active: boolean; card: ProjectCard | undefined; onHover(): void; showWindow: boolean }) {
  const actions = useActions();
  const name = projectLabel(i.project);
  const glyph = i.status === 'waiting' ? { kind: 'approval' as const, label: statusText(i) } : i.status === 'working' ? glyphFor('working') : null;
  return (
    <div role="row" data-projects-row={i.project.id} data-active={active || undefined} aria-selected={active} onMouseEnter={onHover} className="group flex h-full items-center gap-3 rounded-md px-3 text-sm transition-quick state-fill data-[active]:bg-tab-active">
      <span className={COL.status}>
        {i.status === 'waiting' ? <WaitingMark count={i.waiting} label={statusText(i)} /> : glyph ? <StatusGlyph kind={glyph.kind} label={glyph.label} /> : <PlaceIcon project={i.project} className="size-icon text-muted-foreground" />}
      </span>
      <button type="button" data-projects-open={i.project.id} onClick={(e) => void (e.metaKey ? actions.openProjectWindow(i.project.id) : e.altKey ? actions.bringProjectHere(i.project.id) : actions.openChat(i.project.id))}
        className={cn(COL.name, 'h-full rounded-md text-left outline-none focus-ring')}>
        <Truncate text={name} className="font-medium text-foreground" />
        <SandboxBadge project={i.project} />
        {i.project.pinned ? <Pin aria-label="Pinned" className="size-icon-status shrink-0 text-muted-foreground" /> : null}
      </button>
      <AboutCell card={card} now={now} />
      <StateCell card={card} now={now} name={name} />
      <span title={i.project.path} className={cn(COL.path, 'truncate text-xs text-muted-foreground')}>{shortPath(i.project.path)}</span>
      <span className={cn(COL.chats, 'text-xs text-muted-foreground')}>{i.chats}</span>
      <span className={cn(COL.activity, 'text-xs text-muted-foreground')}>{formatAge(now - i.lastAt)}</span>
      {showWindow ? <span className={COL.window}><WindowCell where={where} /></span> : null}
      <div className={COL.actions}>
        <Button size="xs" variant="outline" onClick={() => void actions.openChat(i.project.id)}>{where === 'elsewhere' ? 'Focus' : 'Open'}</Button>
        <Tooltip label={i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pinProject}>
          <IconButton label={`${i.project.pinned ? ACTION_COPY.unpin : ACTION_COPY.pin}: ${name}`} size="xs" variant="ghost-muted" onClick={() => void actions.pinProject(i.project.id, !i.project.pinned)}>
            {i.project.pinned ? <PinOff /> : <Pin />}
          </IconButton>
        </Tooltip>
        <ProjectRowMenu project={i.project} />
      </div>
    </div>
  );
}

/** ticket 925: the Window column only when another window holds a project; with one window every row said "This window". */
function TableHeader({ showWindow }: { showWindow: boolean }) {
  return (
    <div role="row" className="flex items-center gap-3 border-b border-border px-4 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">
      <span aria-hidden className={COL.status} />
      <span role="columnheader" className={COL.name}>{PROJECTS_PAGE.columns.name}</span>
      <span role="columnheader" className={COL.about}>{PROJECT_CARDS.copy.column}</span>
      <span role="columnheader" className={COL.state}>{PROJECT_CARDS.copy.stateColumn}</span>
      <span role="columnheader" className={COL.path}>{PROJECTS_PAGE.columns.path}</span>
      <span role="columnheader" className={COL.chats}>{PROJECTS_PAGE.columns.chats}</span>
      <span role="columnheader" className={COL.activity}>{PROJECTS_PAGE.columns.activity}</span>
      {showWindow ? <span role="columnheader" className={COL.window}>{PROJECTS_PAGE.columns.window}</span> : null}
      <span role="columnheader" aria-label={PROJECTS_PAGE.columns.actions} className={COL.actions} />
    </div>
  );
}

function ProjectsTable() {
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
  const infos = useMemo(() => projectInfos({ projects, sessions, pendingArchive, attention, permissions }), [projects, sessions, pendingArchive, attention, permissions]);
  const list = useMemo(() => browseProjects(infos, query, sort), [infos, query, sort]);
  const elsewhere = useMemo(() => new Set(Object.entries(openByWindow).filter(([w]) => w !== myId).flatMap(([, ids]) => ids)), [openByWindow, myId]);
  const handle = useRef<VirtualListHandle>(null);
  // Up / Down move the highlighted row (from the search box, where focus starts), Enter opens it, the new-window key opens it in a new window.
  const open = (idx: number, mode: OpenMode) => {
    const p = list[idx]?.project;
    if (!p) return;
    void (mode === 'newWindow' ? actions.openProjectWindow(p.id) : mode === 'bringHere' ? actions.bringProjectHere(p.id) : actions.openChat(p.id));
  };
  const keys = useListKeys(list.length, handle, open);
  const firstLoad = load.status !== 'ready' && load.status !== 'error' && Object.keys(sessions).length === 0;
  return (
    <div className="@container flex min-h-0 flex-1 flex-col" data-project-browser data-projects-table>
      <ListHeader label={PROJECTS_PAGE.searchLabel} query={query} setQuery={(q) => actions.setNav({ homeFilter: q })} sort={sort} setSort={(v) => actions.setNav({ homeSort: v })}
        onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); actions.setNav({ homeFilter: '' }); return; } keys.onKeyDown(e); }} count={list.length} autoFocus />
      {firstLoad ? <SkeletonList rows={3} rowClassName="h-session-card" label="Loading projects" /> : list.length === 0 ? (
        infos.length === 0 ? (
          // ticket 1178 E1: first launch. One centred block with the two ways to start, instead of one grey line in a big empty card.
          <EmptyState variant="page" icon={FolderPlus} title={PROJECTS_PAGE.emptyTitle} description={PROJECTS_PAGE.emptyHint}
            action={<div className="flex items-center gap-2" data-testid="projects-empty-actions">
              <Button size="sm" onClick={() => void actions.addFolder()}><FolderPlus aria-hidden />{ACTION_COPY.addFolder}</Button>
              <Button size="sm" variant="ghost" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{ACTION_COPY.newSandbox}</Button>
            </div>} />
        ) : <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{ACTION_COPY.noMatch('projects', query)}</p>
      ) : (
        <div role="table" aria-label={PROJECTS_PAGE.title} className="flex min-h-0 flex-1 flex-col">
          <TableHeader showWindow={elsewhere.size > 0} />
          <VirtualList handle={handle} items={list} rowPx={RENDERER.projects.tableRowPx} role="list" label={PROJECTS_PAGE.title} className="min-h-0 flex-1 px-1 pb-1" getKey={(i) => i.project.id}
            renderRow={(i, idx) => <Row i={i} now={now} card={cards[i.project.id]} active={idx === keys.active} onHover={() => keys.setActive(idx)} where={here.includes(i.project.id) ? 'here' : elsewhere.has(i.project.id) ? 'elsewhere' : null} showWindow={elsewhere.size > 0} />} />
        </div>
      )}
    </div>
  );
}

/** Newest chats across every project, from a wide pane: it fills the space with something useful instead of padding. */
function RecentChats() {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const recents = useMemo(() => homeRecents({ sessions, projects, pendingArchive }, RENDERER.projects.recentChats), [sessions, projects, pendingArchive]);
  return (
    <aside aria-label={PROJECTS_PAGE.recentTitle} data-projects-recent className="flex w-page-side shrink-0 flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-card p-2">
      <h2 className="section-title px-2 pb-1 pt-1">{PROJECTS_PAGE.recentTitle}</h2>
      {recents.length === 0 ? <p className="px-2 py-2 text-xs text-muted-foreground">{PROJECTS_PAGE.recentEmpty}</p> : null}
      <ul className="flex flex-col gap-px">
        {recents.map((x) => {
          const p = projects[x.projectId];
          const g = glyphFor(x.status);
          const quick = isQuickChat(p);
          return (
            <li key={x.id}>
              <button type="button" data-projects-recent-chat={x.id} onClick={() => void (quick ? actions.openChat(x.projectId) : actions.openChat(x.projectId, x.id))}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-quick state-fill focus-ring">
                <span className="flex size-icon shrink-0 items-center justify-center"><ChatMark kind={g.kind} label={g.label} /></span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-center gap-2">
                    <Truncate text={quick ? (p ? projectLabel(p) : sessionLabel(x)) : sessionLabel(x)} className="min-w-0 flex-1 text-sm text-foreground" />
                    <CliMark session={x} surface="panel" />
                  </span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">{quick || !p ? PROJECTS_PAGE.noProject : projectLabel(p)}</span>
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatAge(now - x.lastEventAt)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

/** The tabs this page shows today: the two that lane L4 replaces (`noProject`, `found`) still live here, so nothing is lost before it lands. */
type ShownTab = 'projects' | 'noProject' | 'found' | 'archived';

function Tab({ id, current, count, children }: { id: ShownTab; current: ShownTab; count: number | null; children: ReactNode }) {
  const store = useIdxStore();
  const on = id === current;
  const choose = () => store.setState((s) => ({
    projectsTab: id === 'archived' ? 'archived' : 'projects',
    projectsLegacyTab: id === 'noProject' || id === 'found' ? id : null,
    // The page can be showing as the Archive view (a link opened it): any tab click makes it the Projects page.
    ...(s.view === 'archive' ? { view: 'projects' as const } : {}),
  }));
  return (
    <button type="button" id={`projects-tab-${id}`} role="tab" aria-selected={on} tabIndex={on ? 0 : -1} data-projects-tab={id} data-testid={`projects-tab-${id}`} onClick={choose}
      className={cn('idx-tab flex h-control-sm items-center gap-1.5 rounded-md px-2.5 text-sm transition-quick', on ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
      {children}{count === null ? null : <span className="tabular-nums text-muted-foreground">{count}</span>}
    </button>
  );
}

/**
 * ticket 456 Projects (the launch page, ⌘0): every project in one full-width table (status shape, name, path, chats, last
 * activity, the window it is in, Open / Open in new window / Pin) with search and sort, and a second tab for the chats with
 * no project. From a wide pane a Recent chats column sits beside it. It replaces Home and "All projects…".
 */
export function ProjectsPage() {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const tab = useIdx((s) => s.projectsTab);
  const legacyTab = useIdx((s) => s.projectsLegacyTab);
  const archiveView = useIdx((s) => s.view === 'archive');
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const total = useMemo(() => Object.values(projects).filter(isListedProject).length, [projects]);
  const noProject = useMemo(() => sidebarChats({ projects, sessions, pendingArchive }).length, [projects, sessions, pendingArchive]);
  // ticket 725: the Found folders tab exists only while its Labs switch is not Off; its count is read from the host's cache (no scan is started for a count).
  const foundOn = useLab(FOUND_FOLDERS.labId).state !== 'off';
  const [foundCount, setFoundCount] = useState<number | null>(null);
  useEffect(() => {
    if (!foundOn) { setFoundCount(null); return; }
    let live = true;
    void client.call('found.list', {}).then((r) => { if (live) setFoundCount(r.folders.length); }).catch(() => undefined);
    return () => { live = false; };
  }, [client, foundOn]);
  // ticket 1165: `view: 'archive'` (an old link) shows Projects ▸ Archived; `past` is lane L4's tab and reads as Projects until it lands.
  const shownTab: ShownTab = archiveView || tab === 'archived' ? 'archived' : legacyTab === 'found' && !foundOn ? 'projects' : legacyTab ?? 'projects';
  const root = useRef<HTMLElement>(null);
  const width = useElementWidth(root);
  const wide = width !== null && width >= RENDERER.projects.recentChatsMinWidth;
  // Chats of projects that are not open in this window are not in the store yet.
  useEffect(() => { void loadAllSessions(client, store); }, [client, store]);
  useProjectCardsSync(); // ticket 706
  return (
    <section ref={root} aria-label={PROJECTS_PAGE.title} data-projects-page className="@container flex h-full min-h-0 w-full flex-col gap-3 px-page-gutter pb-3 pt-3">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="page-title mr-auto">{PROJECTS_PAGE.title}</h1>
        <Tooltip label={ACTION_COPY.newSandboxHint(PRODUCT_NAME)} keys={keysFor('sandbox.new')}>
          <Button size="xs" variant="ghost" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />{ACTION_COPY.newSandbox}</Button>
        </Tooltip>
        <Tooltip label={ACTION_COPY.addFolderAsProject} keys={keysFor('project.open')}>
          <Button size="xs" variant="outline" onClick={() => void actions.addFolder()}><FolderPlus aria-hidden />{ACTION_COPY.addFolder}</Button>
        </Tooltip>
        <YantraHomeButton />
      </header>
      <div role="tablist" aria-label="Projects page" className="flex items-center gap-1"
        onKeyDown={(e) => {
          const next = rovingTab(e.nativeEvent);
          if (!next) return;
          const id = next.getAttribute('data-projects-tab');
          if (id === 'projects' || id === 'noProject' || id === 'found' || id === 'archived') (next as HTMLButtonElement).click();
          next.focus();
        }}>
        <Tab id="projects" current={shownTab} count={total}>{PROJECTS_PAGE.tabs.projects}</Tab>
        <Tab id="noProject" current={shownTab} count={noProject}>{PROJECTS_PAGE.tabs.noProject}</Tab>
        {foundOn ? <Tab id="found" current={shownTab} count={foundCount}>{FOUND_FOLDERS.copy.tab}</Tab> : null}
        <Tab id="archived" current={shownTab} count={null}>Archived</Tab>
      </div>
      <div className="flex min-h-0 flex-1 gap-4">
        <div role="tabpanel" aria-labelledby={`projects-tab-${shownTab}`} className={cn('flex min-h-0 min-w-0 flex-1 flex-col', shownTab !== 'archived' && 'rounded-lg border border-border bg-card')}>
          {shownTab === 'projects' ? <ProjectsTable /> : shownTab === 'found' ? <FoundFoldersPanel onCount={setFoundCount} /> : shownTab === 'archived' ? <ArchivedTab /> : <ChatBrowserList key="none" projectId={null} onDone={() => undefined} />}
        </div>
        {wide && shownTab !== 'archived' ? <RecentChats /> : null}
      </div>
    </section>
  );
}
