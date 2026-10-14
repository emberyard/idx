import { useEdgeFadeY } from '../lib/useEdgeFade';
import { openShortcutsGuide } from '../keys/guideStore';
import { hintShortcut } from '../keys/hints';
import { DAY_MS, keysFor, LISTS, RENDERER, SHORTCUT_LEARNING } from '#config';
import { Archive, ChevronDown, FlaskConical, FolderPlus, House, Keyboard, LayoutList, Settings, SquarePen } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useFolderDrop } from '../lib/useFolderDrop';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { chatSections, focusedProjectId, projectChats, projectLabel, selectActiveSessionId, sidebarSections } from '../store/selectors';
import { Button, IconButton, Tooltip, Truncate } from '../ui';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeNoun } from '../shell/placeMenu';
import { ChatsList } from './ChatsList';
import { ProjectRow, ShowAllChats } from './ProjectRow';
import { SessionRow } from './SessionRow';
import { SidebarHold, useSidebarHold, useStableOrder } from './stableOrder';
import { WindowsTip } from './WindowsTip';
import { UpdateFooter } from '../shell/UpdateFooter';

function NavItem({ icon, label, keys, current, onClick }: { icon: ReactNode; label: string; keys: string; current: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-current={current || undefined} onClick={() => { onClick(); hintShortcut(keys, label); }}
      className={cn('group flex h-row-slim w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-medium text-sidebar-foreground transition-quick',
        current ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
      {icon}
      <span className="flex-1">{label}</span>
      <span className="hidden text-xs text-sidebar-muted-foreground group-hover:inline group-focus-visible:inline">{formatShortcut(keys)}</span>
    </button>
  );
}

/**
 * ticket 76 sidebar. A main window: Home and New chat, then **Pinned** projects (manual order), **Active** projects (open in
 * any window, waiting on you, working, or used in the last `LISTS.activeDays` days; capped) and "All projects…" (the
 * project browser), then Quick chats. A project's own window: a compact switcher (the project's name ▾ opens the project
 * browser), that project's chats only, and Quick chats collapsed at the bottom. Rows never move under the pointer
 * (stableOrder.ts). `rail` is kept for callers that still pass one.
 */
export function Sidebar({ rail }: { rail?: ReactNode }) {
  const focused = useIdx(focusedProjectId);
  const onHome = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const ref = useRef<HTMLElement>(null);
  const hold = useSidebarHold(ref);
  const scroller = useRef<HTMLDivElement>(null);
  const scrollFade = useEdgeFadeY(scroller);
  // ticket 99: a folder dragged from Finder onto the sidebar becomes a project.
  const folderDrop = useFolderDrop();
  // Every project's chats (status dots, counts, expansion): one cross-project list, shared with Home.
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  return (
    <SidebarHold.Provider value={hold}>
      <nav ref={ref} aria-label="Sidebar" data-home={onHome || undefined} data-window-role={focused ? 'project' : 'main'}
        data-folder-drop={folderDrop.over || undefined} {...folderDrop.handlers}
        className={cn('surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
          folderDrop.over && 'ring-2 ring-inset ring-ring/60')}>
        {focused ? <ProjectSwitcher projectId={focused} /> : (
          <div className="flex flex-col gap-0.5 px-2 pt-2">
            <NavItem icon={<House aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Home" keys={keysFor('home.go')} current={onHome} onClick={() => actions.goHome()} />
            <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={keysFor('chat.new')} current={false} onClick={() => void actions.newChat()} />
          </div>
        )}
        {rail}
        {/* ticket 82: rows scrolled under Home / New chat fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          className="edge-fade-y min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <div>
            {focused ? <FocusedProjectChats projectId={focused} /> : <ProjectSections />}
            <div className="mt-3 border-t border-sidebar-border pt-2"><ChatsList /></div>
          </div>
        </div>
        <WindowsTip />
        <ArchivedEntry />
        <UpdateFooter />
        <footer className="flex h-control items-center gap-1 px-2 pb-2">
          <Tooltip label="Settings" keys={keysFor('settings.open')}>
            <IconButton label="Settings" size="sm" variant="ghost-muted" onClick={() => actions.openSettings()}><Settings /></IconButton>
          </Tooltip>
          {/* ticket 183: the guide is always one click away. Footer next to Settings: rarely used, so out of the way of the daily controls and no risk of a misclick. */}
          <Tooltip label="All keyboard shortcuts" keys={keysFor('shortcuts.guide')}>
            <Button size="sm" variant="ghost-muted" data-testid="shortcuts-button" onClick={() => openShortcutsGuide()}>
              <Keyboard aria-hidden />{SHORTCUT_LEARNING.copy.shortcutsButton}
            </Button>
          </Tooltip>
        </footer>
      </nav>
    </SidebarHold.Provider>
  );
}

/** ticket 174: archived things are hidden, never deleted: this entry (always there, with the count) is where they are. */
function ArchivedEntry() {
  const actions = useActions();
  const current = useIdx((s) => s.view === 'archive');
  const store = useIdxStore();
  const entries = useArchive().data?.entries;
  const count = entries?.length ?? 0;
  useEffect(() => {
    if (!entries) return;
    const byProject: Record<string, number> = {};
    for (const e of entries) if (e.kind === 'session') byProject[e.projectId] = (byProject[e.projectId] ?? 0) + 1;
    store.setState({ archiveByProject: byProject });
  }, [entries, store]);
  return (
    <div className="px-2 pb-1">
      <button type="button" data-archived-entry aria-current={current || undefined} onClick={() => actions.openArchive()}
        className={cn('flex h-control-sm w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground',
          current && 'bg-sidebar-row-active text-sidebar-foreground')}>
        <Archive aria-hidden className="size-icon-sm shrink-0" />
        <span className="flex-1">Archived <span className="tabular-nums text-sidebar-subtle-foreground">({count})</span></span>
      </button>
    </div>
  );
}

function SectionHeader({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="flex h-control-sm items-center gap-1 pl-2.5 pr-1">
      <h2 className="group-label flex-1 text-sidebar-muted-foreground">{label}</h2>
      {children}
    </div>
  );
}

/** ticket 76 main window: Pinned, Active and "All projects…". */
function ProjectSections() {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const here = useIdx((s) => s.windowProjectIds);
  const openByWindow = useIdx((s) => s.openByWindow);
  // Activity windows are in days: re-evaluate membership on a slow tick, not every age tick.
  const day = Math.floor(now / LISTS.resortIdleMs);
  const sections = useMemo(() => sidebarSections(
    { projects, sessions, pendingArchive, attention },
    { here: new Set(here), anywhere: new Set(Object.values(openByWindow).flat()) },
    day * LISTS.resortIdleMs,
    { days: LISTS.activeDays, cap: LISTS.sidebarActiveProjects, dayMs: DAY_MS },
  ), [projects, sessions, pendingArchive, attention, here, openByWindow, day]);
  const activeOrder = useStableOrder(useMemo(() => sections.active.map((i) => i.project.id), [sections.active]));
  const pinned = sections.pinned.map((i) => i.project);
  const active = activeOrder.flatMap((id) => { const p = projects[id]; return p ? [p] : []; });
  const hiddenCount = sections.total - pinned.length - active.length;
  return (
    <div className="flex flex-col gap-3">
      {pinned.length > 0 ? (
        <section aria-label="Pinned" className="flex flex-col gap-0.5">
          <SectionHeader label="Pinned" />
          <ul aria-label="Pinned projects" className="flex flex-col gap-0.5">
            {pinned.map((p, i) => <ProjectRow key={p.id} project={p} now={now} pin={{ first: i === 0, last: i === pinned.length - 1 }} />)}
          </ul>
        </section>
      ) : null}
      <section aria-label="Active" className="flex flex-col gap-0.5">
        <SectionHeader label={pinned.length > 0 ? 'Active' : 'Projects'}>
          {/* ticket 109: a project needs no folder of yours: a sandbox is one the app keeps for you (Keep it later to move it out). */}
          <Tooltip label="New sandbox" keys={keysFor('sandbox.new')}>
            <IconButton label="New sandbox" size="xs" variant="ghost-muted" onClick={() => void actions.newSandbox()}><FlaskConical /></IconButton>
          </Tooltip>
          <Tooltip label="Add folder as project" keys={keysFor('project.open')}>
            <IconButton label="Add folder as project" size="xs" variant="ghost-muted" onClick={() => void actions.addFolder()}><FolderPlus /></IconButton>
          </Tooltip>
        </SectionHeader>
        {sections.total === 0 ? (
          <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">Add a folder ({formatShortcut(keysFor('project.open'))}) or drop one here, or start a sandbox ({formatShortcut(keysFor('sandbox.new'))}).</p>
        ) : active.length === 0 ? (
          <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">Nothing active in the last {LISTS.activeDays} days.</p>
        ) : (
          <ul aria-label="Active projects" className="flex flex-col gap-0.5">
            {active.map((p) => <ProjectRow key={p.id} project={p} now={now} />)}
          </ul>
        )}
        {sections.total > 0 ? (
          <button type="button" data-all-projects onClick={() => actions.openBrowser({ kind: 'projects' })}
            className="flex h-control-sm items-center gap-1.5 rounded-md px-2.5 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
            <LayoutList aria-hidden className="size-icon-sm" />
            <span className="flex-1 text-left">All projects…</span>
            <span className="tabular-nums text-sidebar-subtle-foreground">{hiddenCount > 0 ? `${sections.total} · ${hiddenCount} more` : sections.total}</span>
          </button>
        ) : null}
      </section>
    </div>
  );
}

/** ticket 76 a project's own window: the project's name ▾ (opens the project browser) and its New chat. */
function ProjectSwitcher({ projectId }: { projectId: string }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[projectId]);
  const name = projectLabel(project);
  return (
    <div className="flex flex-col gap-0.5 px-2 pt-2" data-project-switcher={projectId}>
      <button type="button" aria-haspopup="dialog" aria-label={`Project: ${name}. Switch project`} onClick={() => actions.openBrowser({ kind: 'projects' })}
        className="flex h-row-slim w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-semibold text-sidebar-foreground transition-quick hover:bg-sidebar-row-hover">
        <PlaceIcon project={project} className="size-icon shrink-0 text-sidebar-muted-foreground" />
        <Truncate text={name} className="min-w-0 flex-1" />
        <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-sidebar-muted-foreground" />
      </button>
      <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={`New chat in this ${placeNoun(project)}`} keys={keysFor('session.new')} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
    </div>
  );
}

/** ticket 76 a project's own window: its chats only (pinned, then active, capped; the rest in the chat browser). */
function FocusedProjectChats({ projectId }: { projectId: string }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const sessions = useIdx((s) => s.sessions);
  const pending = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const activeSession = useIdx((s) => (s.activeProjectId === projectId ? selectActiveSessionId(s) : null));
  const chats = useMemo(() => projectChats({ sessions, pendingArchive: pending }, projectId), [sessions, pending, projectId]);
  const sections = useMemo(() => chatSections(chats, { attention }, activeSession, now, { days: LISTS.activeDays, cap: LISTS.sidebarProjectChats, dayMs: DAY_MS }),
    [chats, attention, activeSession, now]);
  const byId = useMemo(() => new Map(chats.map((x) => [x.id, x])), [chats]);
  const pinnedIds = useStableOrder(useMemo(() => sections.pinned.map((x) => x.id), [sections.pinned]));
  const order = useStableOrder(useMemo(() => sections.active.map((x) => x.id), [sections.active]));
  const row = (id: string) => {
    const x = byId.get(id);
    return x ? <SessionRow key={x.id} session={x} now={now} active={activeSession === x.id} onSelect={() => void actions.openChat(projectId, x.id)} /> : null;
  };
  return (
    <div className="flex flex-col gap-3" data-focused-project={projectId}>
      {pinnedIds.length > 0 ? (
        <section aria-label="Pinned chats" className="flex flex-col gap-0.5">
          <SectionHeader label="Pinned" />
          {pinnedIds.map(row)}
        </section>
      ) : null}
      <section aria-label="Chats" className="flex flex-col gap-0.5">
        <SectionHeader label="Chats" />
        {chats.length === 0 ? <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">No chats yet.</p> : order.map(row)}
        {chats.length > pinnedIds.length + order.length ? <ShowAllChats projectId={projectId} total={chats.length} /> : null}
      </section>
    </div>
  );
}
