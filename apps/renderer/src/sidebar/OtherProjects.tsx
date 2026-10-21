import { useFoldRegion } from '../store/foldRegions';
import { keysFor, PROJECT_CLOSE, RENDERER, SIDEBAR_NAV } from '#config';
import { ChevronsDownUp, ChevronsUpDown, Clock, Ellipsis, FlaskConical, FolderPlus, GripVertical, LayoutList, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNow } from '../lib/useNow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { isListedProject, projectLabel, stripProjectIds } from '../store/selectors';
import { DropdownMenu, Fold, IconButton, type MenuEntry, StatusGlyph, Tooltip, Truncate } from '../ui';
import { ProjectRow } from './ProjectRow';
import { reorderKeys } from './reorder';
import { sharedProjectOrder } from './projectOrder';
import { SECTION_HEADER, SectionLabel } from './marks';
import { effectiveProjectSort, type ProjectSort } from '../store/nav';

/**
 * ticket 415 OPEN PROJECTS (was "Other projects"): exactly the projects open in this window, in the SAME order as the project tab strip
 * (one shared order: pinned first, then Manual or opening order; ticket 383), minus the one in "This project". Closing a project (tab ×, its
 * menu, ⌘W) removes it here; its chats keep running and nothing is deleted. Other projects open from All projects (kept at the foot),
 * ⌘K, Open project… (recent first) or a dropped folder, and join the end of this list. A chat working in a closed project is listed
 * under "Running in closed projects"; one that needs you stays in Needs you. A row opens that project; the chevron opens its chats in place.
 */
export function OtherProjects({ currentId }: { currentId: string | null }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const attention = useIdx((s) => s.attention);
  const here = useIdx((s) => s.windowProjectIds);
  const sort = useIdx((s) => effectiveProjectSort(s.nav));
  const sortChoice = useIdx((s) => s.nav.projectSort);
  const manual = useIdx((s) => s.nav.order.projects);
  const ordered = useMemo(
    () => sharedProjectOrder(stripProjectIds(here, projects), projects, { projectSort: sortChoice, order: { projects: manual, chats: {} } }).filter((id) => id !== currentId),
    [here, projects, sortChoice, manual, currentId],
  );
  const pinned = ordered.flatMap((id) => (projects[id]?.pinned ? [projects[id]!] : []));
  const active = ordered.flatMap((id) => (projects[id] && !projects[id]!.pinned ? [projects[id]!] : []));
  const pinnedIds = pinned.map((p) => p.id);
  const label = currentId ? SIDEBAR_NAV.copy.otherProjects : SIDEBAR_NAV.copy.projects;
  const open = useIdx((s) => s.nav.otherOpen);
  const expanded = useIdx((s) => s.nav.expanded);
  const ids = ordered;
  const totalListed = useMemo(() => Object.values(projects).filter(isListedProject).length, [projects]);
  useFoldRegion('sidebar', { expand: () => actions.setNav({ expanded: ids }), collapse: () => actions.setNav({ expanded: [] }) });
  const waiting = useMemo(() => new Set(attention.filter((a) => a.kind !== 'done' && a.projectId !== currentId).map((a) => a.sessionId)).size, [attention, currentId]);
  return (
    <section aria-label={label} data-sidebar-section="other-projects" data-fold-region="sidebar" className="flex flex-col gap-0.5">
      <Fold id="other-projects" defaultOpen title={SIDEBAR_NAV.copy.otherProjectsHint} memory={{ value: open, set: (v) => actions.setNav({ otherOpen: v }) }}
        label={<><SectionLabel label={label} count={ordered.length} />{waiting > 0 ? <span className="sr-only">, {SIDEBAR_NAV.copy.needsYouRow(waiting)}</span> : null}</>}
        headerClassName={SECTION_HEADER} panelClassName="flex flex-col gap-px"
        actions={<HeaderActions ids={ids} expandedCount={ids.filter((id) => expanded.includes(id)).length} sort={sort} />}>
        {pinned.length > 0 ? (
          <ul aria-label="Pinned projects" className="flex flex-col gap-px">
            {pinned.map((p) => <ProjectRow key={p.id} project={p} now={now} reorder={{ list: reorderKeys.pinnedProjects, visible: pinnedIds }} />)}
          </ul>
        ) : null}
        {active.length > 0 ? (
          <ul aria-label="Open projects" className="flex flex-col gap-px">
            {active.map((p) => <ProjectRow key={p.id} project={p} now={now} reorder={{ list: reorderKeys.activeProjects, visible: active.map((a) => a.id) }} />)}
          </ul>
        ) : null}
        {ordered.length === 0 ? <p data-open-projects-empty className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">{PROJECT_CLOSE.copy.emptyOthers}</p> : null}
        <ClosedRunning openIds={here} currentId={currentId} />
        <button type="button" data-open-project onClick={() => actions.setPaletteOpen(true, 'projects')}
          className="flex h-control-sm items-center gap-1.5 rounded-md pl-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
          <span aria-hidden className="size-control-xs shrink-0" />
          <Search aria-hidden className="size-icon shrink-0" />
          <span className="flex-1 text-left">{PROJECT_CLOSE.copy.openProject}</span>
        </button>
        <button type="button" data-all-projects onClick={() => actions.openBrowser({ kind: 'projects' })}
          className="flex h-control-sm items-center gap-1.5 rounded-md pl-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
          <span aria-hidden className="size-control-xs shrink-0" />
          <LayoutList aria-hidden className="size-icon shrink-0" />
          <span className="flex-1 text-left">All projects…</span>
          <span className="tabular-nums text-sidebar-subtle-foreground">{totalListed}</span>
        </button>
      </Fold>
    </section>
  );
}

/**
 * ticket 415: chats still working in a project that is not open here (it was closed). One quiet line per project; a click reopens the
 * project and focuses the working chat. Chats that need you are not here: they stay in Needs you (their row reopens the project too).
 */
function ClosedRunning({ openIds, currentId }: { openIds: readonly string[]; currentId: string | null }) {
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const openByWindow = useIdx((s) => s.openByWindow);
  const rows = useMemo(() => {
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
  if (rows.length === 0) return null;
  return (
    <div data-closed-running className="mt-1 flex flex-col gap-px">
      <p className="px-2.5 pt-1 text-2xs font-medium uppercase tracking-wide text-sidebar-subtle-foreground">{PROJECT_CLOSE.copy.closedRunning}</p>
      {rows.map((r) => (
        <button key={r.projectId} type="button" data-closed-running-row={r.projectId} onClick={() => void actions.openChat(r.projectId, r.sessionId)}
          title={`${projectLabel(projects[r.projectId]!)} is closed; ${r.n === 1 ? 'a chat is' : `${r.n} chats are`} still working. Click to reopen it.`}
          className="flex h-control-sm items-center gap-2 rounded-md pl-2.5 pr-2 text-left text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
          <PlaceIcon project={projects[r.projectId]!} className="size-icon-sm shrink-0" />
          <Truncate text={projectLabel(projects[r.projectId]!)} className="min-w-0 flex-1" />
          <StatusGlyph kind="working" label="Working" />
          <span className="tabular-nums">{r.n}</span>
        </button>
      ))}
    </div>
  );
}

/** ticket 109: a project needs no folder of yours: a sandbox is one the app keeps for you (Keep it later to move it out). */
function HeaderActions({ ids = [], expandedCount = 0, sort }: { ids?: string[]; expandedCount?: number; sort?: ProjectSort }) {
  const actions = useActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const entries = (): MenuEntry[] => [
    // ticket 383: two choices only; the order is one per window, the tab strip follows it.
    { kind: 'item', id: 'sort-recent', label: SIDEBAR_NAV.copy.sortRecent, icon: Clock, checked: sort === 'recent', onSelect: () => actions.setNav({ projectSort: 'recent' }) },
    { kind: 'item', id: 'sort-manual', label: SIDEBAR_NAV.copy.sortManual, icon: GripVertical, checked: sort === 'manual', onSelect: () => actions.setNav({ projectSort: 'manual' }) },
    { kind: 'separator', id: 'sep-sort' },
    { kind: 'item', id: 'collapse-all', label: SIDEBAR_NAV.copy.collapseAll, icon: ChevronsDownUp, disabled: expandedCount === 0, onSelect: () => actions.setNav({ expanded: [] }) },
    { kind: 'item', id: 'expand-all', label: SIDEBAR_NAV.copy.expandAll, icon: ChevronsUpDown, disabled: ids.length === 0 || expandedCount === ids.length, onSelect: () => actions.setNav({ expanded: ids }) },
    { kind: 'separator', id: 'sep-all' },
    { kind: 'item', id: 'open-project', label: PROJECT_CLOSE.copy.openProject, description: PROJECT_CLOSE.copy.openProjectHint, icon: Search, onSelect: () => actions.setPaletteOpen(true, 'projects') },
    { kind: 'item', id: 'all-projects', label: 'All projects…', icon: LayoutList, onSelect: () => actions.openBrowser({ kind: 'projects' }) },
  ];
  return (
    <div className="flex shrink-0 items-center gap-0.5 pr-1">
      {ids.length > 0 ? (
        <DropdownMenu label={SIDEBAR_NAV.copy.listOptions} align="end" open={menuOpen} onOpenChange={setMenuOpen} entries={menuOpen ? entries() : []}
          trigger={(p) => <IconButton {...p} label={SIDEBAR_NAV.copy.listOptions} size="xs" variant="ghost-muted"><Ellipsis /></IconButton>} />
      ) : null}
      <Tooltip label="New sandbox" keys={keysFor('sandbox.new')}>
        <IconButton label="New sandbox" size="xs" variant="ghost-muted" onClick={() => void actions.newSandbox()}><FlaskConical /></IconButton>
      </Tooltip>
      <Tooltip label="Add folder as project" keys={keysFor('project.open')}>
        <IconButton label="Add folder as project" size="xs" variant="ghost-muted" onClick={() => void actions.addFolder()}><FolderPlus /></IconButton>
      </Tooltip>
    </div>
  );
}
