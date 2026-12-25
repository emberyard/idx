import { useFoldRegion } from '../store/foldRegions';
import { ACTION_COPY, ALL_CHATS, CHAT_LIST, CHAT_SECTIONS, GLOSSARY, keysFor, PROJECT_CLOSE, RENDERER, shortcutInfo, SIDEBAR_COLUMN, SIDEBAR_NAV } from '#config';
import { cn } from '../lib/cn';
import { Folders, ChevronsDownUp, CircleCheckBig, ListStart, ChevronsUpDown, Clock, FlaskConical, FolderPlus, GripVertical, LayoutList } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNow } from '../lib/useNow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { FolderFlask } from '../shell/SandboxIcons';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { isListedProject, pinnedProjectIds, projectLabel, selectActiveSessionId, stripProjectIds } from '../store/selectors';
import { DropdownMenu, Fold, IconButton, type MenuEntry, menuModel, Row, StatusGlyph, TextLink, Tooltip, Truncate } from '../ui';
import { ProjectRow } from './ProjectRow';
import { usePrefs } from '../theme/prefs';
import { rollupFor, useAttentionByProject } from '../store/attention';
import { SectionRollup } from './RollupMark';
import { reorderKeys } from './reorder';
import { ParkOldChats } from './ParkOldChats';
import { sectionOps } from './sections';
import { sharedProjectOrder } from './projectOrder';
import { useIdleSystem } from './useIdleHide';
import { SectionFold } from './SectionFold';
import { useSectionOpen } from './columnSections';
import { useNeedsYouList } from '../store/attention';
import { isQuickChat } from '../store/selectors';
import { ICON_SLOT, LABEL_PAD, ROW_PAD, ROW_SHELF, SECTION_HEAD } from './geometry';
import { chatSortChoice, effectiveProjectSort, type ProjectSort } from '../store/nav';
import { MoreIcon } from '../ui/icons';

/**
 * ticket 415 OPEN PROJECTS (was "Other projects"): exactly the projects open in this window, in the SAME order as the project tab strip
 * (one shared order: pinned first, then Manual or opening order; ticket 383), minus the one in "This project". Closing a project (tab ×, its
 * menu, ⌘W) removes it here; its chats keep running and nothing is deleted. Other projects open from Projects (⌘0, the top row),
 * ⌘K, ⌘P, the strip's + (recent first) or a dropped folder, and join the end of this list. A chat working in a closed project is listed
 * under "Running in closed projects"; one that needs you stays in Needs you. A row opens that project; the chevron opens its chats in place.
 */
export function OtherProjects({ currentId, labelled = false }: { currentId: string | null; /** Design v5: the list under its own "Projects" label (a link to the Projects page) and a + that adds a folder; every open project is a row, the one in front included. */ labelled?: boolean }) {
  const actions = useActions();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const here = useIdx((s) => s.windowProjectIds);
  const sort = useIdx((s) => effectiveProjectSort(s.nav));
  const sortChoice = useIdx((s) => s.nav.projectSort);
  const manual = useIdx((s) => s.nav.order.projects);
  // ticket 1728: a project holding a pinned chat is listed here even when its tab is closed, so the pinned chat stays reachable (it is not a tab again).
  const allSessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const withPins = useMemo(() => pinnedProjectIds({ sessions: allSessions, pendingArchive }), [allSessions, pendingArchive]);
  const ordered = useMemo(
    () => sharedProjectOrder([...stripProjectIds(here, projects), ...withPins.filter((id) => !here.includes(id) && isListedProject(projects[id]))], projects, { projectSort: sortChoice, order: { projects: manual, chats: {} } }).filter((id) => id !== currentId),
    [here, projects, sortChoice, manual, currentId, withPins],
  );
  const pinned = ordered.flatMap((id) => (projects[id]?.pinned ? [projects[id]!] : []));
  const active = ordered.flatMap((id) => (projects[id] && !projects[id]!.pinned ? [projects[id]!] : []));
  const pinnedIds = pinned.map((p) => p.id);
  const label = currentId ? SIDEBAR_NAV.copy.otherProjects : SIDEBAR_NAV.copy.projects;
  const open = useIdx((s) => s.nav.otherOpen);
  const expanded = useIdx((s) => s.nav.expanded);
  const ids = ordered;
  useFoldRegion('sidebar', { expand: () => actions.setNav({ expanded: ids }), collapse: () => actions.setNav({ expanded: [] }) });
  // ticket 652: folded, its projects' chats roll up onto the header (needs you wins, else the new-reply dot). The mark sits beside the label,
  // before the actions, never inside the header button: the button shrinks to its label at narrow widths and would clip it.
  const byProject = useAttentionByProject();
  // ticket 925 (first run): with no project at all there is nothing to list or reopen, and Home already offers Open a folder; an empty
  // "Open projects 0" heading with a how-to note repeated it. The section comes back with the first project.
  const anyProject = useIdx((s) => Object.values(s.projects).some(isListedProject));
  const anyWorking = useIdx((s) => Object.values(s.sessions).some((x) => x.status === 'working' && !x.archived));
  const closed = useClosedRunning(here, labelled ? null : currentId);
  // ticket 1571: a project with no chat activity for a while (and nothing running, waiting or open in it) folds into one closed group at the bottom of the list.
  const idleSystem = useIdleSystem(now);
  const quietIds = idleSystem.quiet(active);
  const loud = active.filter((p) => !quietIds.has(p.id));
  const quiet = active.filter((p) => quietIds.has(p.id));
  // Design v5: the project holding the chat on screen is open (a deliberate fold of it holds until another chat comes to the front).
  const frontProject = useIdx((s) => (s.activeProjectId && ordered.includes(s.activeProjectId) ? s.activeProjectId : null));
  const frontChat = useIdx((s) => (frontProject ? selectActiveSessionId(s) : null));
  const sectionOpen = useSectionOpen('projects');
  const waitingList = useNeedsYouList();
  const needsInProjects = waitingList.filter((e) => { const p = projects[e.projectId]; return p !== undefined && !isQuickChat(p); }).length;
  useEffect(() => {
    if (!labelled || !frontProject) return;
    if (!store.getState().nav.expanded.includes(frontProject)) actions.toggleExpanded(frontProject, true);
  }, [labelled, frontProject, frontChat]); // eslint-disable-line react-hooks/exhaustive-deps -- only a change of the chat in front opens its project
  // ticket 2005: with no project yet, one plain row adds a folder; it leaves with the first project.
  if (labelled && !anyProject) return <AddFirstFolder />;
  if (!anyProject && !anyWorking) return null;
  const body = (
    <>
      {pinned.length > 0 ? (
        <ul aria-label="Pinned projects" className="flex flex-col gap-0">
          {pinned.map((p) => <ProjectRow key={p.id} project={p} now={now} reorder={{ list: reorderKeys.pinnedProjects, visible: pinnedIds }} />)}
        </ul>
      ) : null}
      {loud.length > 0 ? (
        <ul aria-label={label} className="flex flex-col gap-0">
          {loud.map((p) => <ProjectRow key={p.id} project={p} now={now} reorder={{ list: reorderKeys.activeProjects, visible: active.map((a) => a.id) }} />)}
        </ul>
      ) : null}
      {quiet.length > 0 ? (
        <Fold defaultOpen={false} data-testid="quiet-projects" title={CHAT_LIST.copy.quietHint} headerClassName={cn(LABEL_PAD, 'type-meta text-sidebar-subtle-foreground hover:text-sidebar-foreground')}
          label={<span data-quiet-count={quiet.length}>{CHAT_LIST.copy.quietGroup(quiet.length)}</span>}>
          <ul aria-label={CHAT_LIST.copy.quietGroup(quiet.length)} className="flex flex-col gap-0">
            {quiet.map((p) => <ProjectRow key={p.id} project={p} now={now} reorder={{ list: reorderKeys.activeProjects, visible: active.map((a) => a.id) }} />)}
          </ul>
        </Fold>
      ) : null}
      {/* ticket 817: with a project in front, an empty Other projects list says nothing (Projects above and ⌘P open more); with none, it says how to open one. */}
      {/* ticket 1259: the empty note says what will appear and offers the way to make it appear (Projects), not only a how-to sentence. */}
      {ordered.length === 0 && !currentId && closed.length === 0 ? (
        <div data-open-projects-empty className={cn(LABEL_PAD, 'flex flex-col items-start gap-1 py-1 pr-2 type-meta text-sidebar-subtle-foreground')}>
          <p>{PROJECT_CLOSE.copy.noneOpen}</p>
          <TextLink onClick={() => actions.openProjects()}>{PROJECT_CLOSE.copy.noneOpenAction}</TextLink>
        </div>
      ) : null}
      {labelled ? null : <ClosedRunning rows={closed} />}
    </>
  );
  if (labelled) {
    return (
      <SectionFold id="projects" icon={<Folders />} label={SIDEBAR_COLUMN.projects} needs={needsInProjects} open={sectionOpen.open} onOpenChange={sectionOpen.set} testId="projects-head"
        // ticket 1772: the heading's hover actions, left to right: Open a project folder (folder + plus), New sandbox (the sandbox's own folder + flask), Collapse / Expand all (R2), then the list menu (R1).
        fold={<ProjectCreateButtons />}
        add={<FoldAllButton ids={ids} expandedCount={ids.filter((id) => expanded.includes(id)).length} />}
        menu={(m) => <HeaderActions ids={ids} expandedCount={ids.filter((id) => expanded.includes(id)).length} sort={sort} open={m.open} onOpenChange={m.setOpen} />}>
        {/* ticket 1814: the same hierarchy hairline as the Chats shelf, from the Projects heading's icon down its project rows. */}
        <div data-fold-region="sidebar" className="relative flex flex-col gap-0">{body}</div>
      </SectionFold>
    );
  }
  // Design v5: the list is the one list under the project headers; its name would only repeat them. Its menu (sort, Put away, collapse, new sandbox) is a quiet
  // ⋯ that shows on hover or focus, at the list's corner.
  return (
    <section data-reveal-group="" aria-label={label} data-sidebar-section="other-projects" data-fold-region="sidebar" data-no-header className="group/other relative flex flex-col gap-0">
      <div data-reveal="" data-header-actions-corner className="absolute -top-1 right-0 layer-sticky transition-quick"><HeaderActions ids={ids} expandedCount={ids.filter((id) => expanded.includes(id)).length} sort={sort} /></div>
      <div className="flex flex-col gap-0">{body}</div>
    </section>
  );
}

function AddFirstFolder() {
  const actions = useActions();
  const label = SIDEBAR_NAV.copy.openProjectFolder;
  return (
    <div className="mt-3">
      <Tooltip label={label} keys={keysFor('project.open')}>
        <Row variant="list" size="md" title={label} leading={<FolderPlus aria-hidden className="size-icon text-sidebar-muted-foreground" />}
          onClick={() => void actions.addFolder()} controlProps={{ 'data-testid': 'sidebar-add-folder', 'data-roving': 'chat', className: ROW_SHELF }} />
      </Tooltip>
    </div>
  );
}

/**
 * ticket 415: chats still working in a project that is not open here (it was closed). One quiet line per project; a click reopens the
 * project and focuses the working chat. Chats that need you are not here: they stay in Needs you (their row reopens the project too).
 */
function useClosedRunning(openIds: readonly string[], currentId: string | null) {
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const openByWindow = useIdx((s) => s.openByWindow);
  return useMemo(() => {
    const elsewhere = new Set(Object.values(openByWindow).flat());
    const open = new Set(openIds);
    const by = new Map<string, { sessionId: string; n: number }>();
    for (const x of Object.values(sessions)) {
      if (x.status !== 'working' || x.archived) continue;
      const p = projects[x.projectId];
      if (!isListedProject(p) || open.has(x.projectId) || elsewhere.has(x.projectId) || x.projectId === currentId) continue;
      const cur = by.get(x.projectId);
      by.set(x.projectId, { sessionId: cur?.sessionId ?? x.id, n: (cur?.n ?? 0) + 1 });
    }
    return [...by].map(([projectId, v]) => ({ projectId, ...v }));
  }, [sessions, projects, openIds, openByWindow, currentId]);
}

function ClosedRunning({ rows }: { rows: { projectId: string; sessionId: string; n: number }[] }) {
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  if (rows.length === 0) return null;
  return (
    <div data-closed-running className="mt-1 flex flex-col gap-0">
      <p className={cn(LABEL_PAD, 'pr-2 pt-1 text-2xs font-medium text-sidebar-subtle-foreground')}>{PROJECT_CLOSE.copy.closedRunning}</p>
      {rows.map((r) => (
        <Row key={r.projectId} variant="list" size="sm" title={projectLabel(projects[r.projectId]!)} leading={<PlaceIcon project={projects[r.projectId]!} className="size-icon" />}
          meta={<span className="flex items-center gap-1.5"><StatusGlyph kind="running" label="Working" /><span className="tabular-nums">{r.n}</span></span>}
          onClick={() => void actions.openChat(r.projectId, r.sessionId)}
          controlProps={{ 'data-closed-running-row': r.projectId, 'aria-description': `${projectLabel(projects[r.projectId]!)} is closed; ${r.n === 1 ? 'a chat is' : `${r.n} chats are`} still working. Click to reopen it.` }} />
      ))}
    </div>
  );
}

/**
 * ticket 1772: the two create actions of the Projects heading, each with a hover name (the bare + said nothing about what it adds).
 * Open a project folder = the old + (same action, same key); New sandbox = the same action as the list menu's entry. The flask is only
 * an action's mark here, so it carries the sandbox's own folder-with-flask icon (the one its rows wear), not a bare flask.
 */
function ProjectCreateButtons() {
  const actions = useActions();
  return (
    <>
      <Tooltip label={SIDEBAR_NAV.copy.openProjectFolder} keys={keysFor('project.open')}>
        <IconButton label={SIDEBAR_NAV.copy.openProjectFolder} size="xs" variant="quiet" data-testid="projects-add" onClick={() => void actions.addFolder()}><FolderPlus /></IconButton>
      </Tooltip>
      <Tooltip label={ACTION_COPY.newSandbox} keys={keysFor('sandbox.new')}>
        <IconButton label={ACTION_COPY.newSandbox} size="xs" variant="quiet" data-testid="projects-new-sandbox" onClick={() => void actions.newSandbox()}><FolderFlask /></IconButton>
      </Tooltip>
    </>
  );
}

/** ticket 1769: one state-aware button in the Projects heading: Collapse all while any project is open, Expand all when every one is closed (same as the list menu and the two keys). */
function FoldAllButton({ ids, expandedCount }: { ids: string[]; expandedCount: number }) {
  const actions = useActions();
  const collapse = expandedCount > 0;
  const label = collapse ? SIDEBAR_NAV.copy.collapseAll : SIDEBAR_NAV.copy.expandAll;
  const Icon = collapse ? ChevronsDownUp : ChevronsUpDown;
  return (
    <Tooltip label={label} keys={keysFor(collapse ? 'folds.collapseAll' : 'folds.expandAll')}>
      <IconButton label={label} size="xs" variant="quiet" data-testid="projects-fold-all" data-state={collapse ? 'collapse' : 'expand'} disabled={ids.length === 0}
        onClick={() => actions.setNav({ expanded: collapse ? [] : ids })}><Icon /></IconButton>
    </Tooltip>
  );
}

/** ticket 109: a project needs no folder of yours: a sandbox is one the app keeps for you (Keep it later to move it out). */
function HeaderActions({ ids = [], expandedCount = 0, sort, open: openIn, onOpenChange }: { ids?: string[]; expandedCount?: number; sort?: ProjectSort; /** ticket 1757: the shelf heading owns the open state (its hover actions stay shown while the menu is open). */ open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const actions = useActions();
  const fallback = usePrefs((p) => p.chatOrder);
  const chatSort = useIdx((s) => chatSortChoice(s.nav, fallback));
  const [ownOpen, setOwnOpen] = useState(false);
  const menuOpen = openIn ?? ownOpen;
  const setMenuOpen = onOpenChange ?? setOwnOpen;
  const [parkOpen, setParkOpen] = useState(false);
  // ticket 639: the list menu follows the menu model (Collapse all / Expand all only when they would change something).
  const entries = (): MenuEntry[] => menuModel([
    // ticket 1757: the Projects page and New sandbox moved here from the heading's icons (one + and one menu).
    ...(openIn !== undefined ? [
      { kind: 'item', id: 'projects-page', label: shortcutInfo('projects.go').label, icon: LayoutList, keys: keysFor('projects.go'), onSelect: () => actions.openProjects() } satisfies MenuEntry,
      { kind: 'separator', id: 'sep-page' } satisfies MenuEntry,
    ] : []),
    // ticket 383: two choices only; the order is one per window, the tab strip follows it.
    { kind: 'item', id: 'sort-recent', label: SIDEBAR_NAV.copy.sortRecent, icon: Clock, checked: sort === 'recent', onSelect: () => actions.setNav({ projectSort: 'recent' }) },
    { kind: 'item', id: 'sort-manual', label: SIDEBAR_NAV.copy.sortManual, icon: GripVertical, checked: sort === 'manual', onSelect: () => actions.setNav({ projectSort: 'manual' }) },
    // ticket 563: the same choices for the chats under every project and under Chats. ticket 1650: no Manual for chats; Pin is the only hand control.
    // ticket 617: Newest first (creation time) is the default: no row ever moves. Recent first and Your turn first are opt-in.
    { kind: 'item', id: 'chat-sort-created', label: CHAT_LIST.copy.sortCreated, icon: ListStart, checked: chatSort === 'created', onSelect: () => actions.setNav({ chatSort: 'created' }) },
    { kind: 'item', id: 'chat-sort-recent', label: CHAT_LIST.copy.sortRecent, icon: Clock, checked: chatSort === 'recent', onSelect: () => actions.setNav({ chatSort: 'recent' }) },
    // ticket 737 (Simpler layout): no "Your turn first": Needs you lists those chats; a stored choice reads as Latest activity (effectiveChatSort).
    { kind: 'separator', id: 'sep-sort' },
    // ticket 1264 (part 2): a section of your own in the chat list (chats move in from their menu).
    { kind: 'item', id: 'new-section', label: CHAT_SECTIONS.copy.newSection, icon: FolderPlus, onSelect: () => void sectionOps.create() },
    { kind: 'item', id: 'new-sandbox', label: ACTION_COPY.newSandbox, icon: FlaskConical, keys: keysFor('sandbox.new'), onSelect: () => void actions.newSandbox() },
    { kind: 'item', id: 'add-folder', label: ACTION_COPY.addFolderAsProject, icon: FolderPlus, keys: keysFor('project.open'), onSelect: () => void actions.addFolder() },
    // ticket 617: park the chats nobody used for a while (preview, then Undo in the toast).
    { kind: 'item', id: 'park-old', label: CHAT_LIST.copy.parkBulk, icon: CircleCheckBig, onSelect: () => setParkOpen(true) },
    { kind: 'item', id: 'collapse-all', label: SIDEBAR_NAV.copy.collapseAll, icon: ChevronsDownUp, disabled: expandedCount === 0, onSelect: () => actions.setNav({ expanded: [] }) },
    { kind: 'item', id: 'expand-all', label: SIDEBAR_NAV.copy.expandAll, icon: ChevronsUpDown, disabled: ids.length === 0 || expandedCount === ids.length, onSelect: () => actions.setNav({ expanded: ids }) },
  ]);
  return (
    <div data-header-actions className={openIn !== undefined ? 'contents' : cn('flex shrink-0 items-center gap-0.5 pr-1 transition-quick', menuOpen && 'opacity-100!')}>
      <ParkOldChats open={parkOpen} onOpenChange={setParkOpen} />
      {/* ticket 617: always there (sorts and Park chats not used for… apply with no other project open too). */}
      <DropdownMenu label={SIDEBAR_NAV.copy.listOptions} align="end" open={menuOpen} onOpenChange={setMenuOpen} entries={menuOpen ? entries() : []}
        trigger={(p) => <IconButton {...p} label={SIDEBAR_NAV.copy.listOptions} size="xs" variant="quiet" data-testid="projects-head-menu"><MoreIcon /></IconButton>} />
    </div>
  );
}
