import { useFoldRegion } from '../store/foldRegions';
import { DAY_MS, keysFor, LISTS, RENDERER, SIDEBAR_NAV } from '#config';
import { ChevronsDownUp, ChevronsUpDown, Clock, Ellipsis, FlaskConical, FolderPlus, GripVertical, LayoutList } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatShortcut } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { sidebarSections } from '../store/selectors';
import { DropdownMenu, Fold, IconButton, type MenuEntry, Tooltip } from '../ui';
import { applyManualOrder } from './manualOrder';
import { ProjectRow } from './ProjectRow';
import { reorderKeys } from './reorder';
import { useStableOrder } from './stableOrder';
import { SECTION_HEADER, SectionLabel } from './marks';
import { effectiveProjectSort, type ProjectSort } from '../store/nav';

/**
 * ticket 295 OTHER PROJECTS (PROJECTS when no project is in front): every project but the one in "This project", one closed line each
 * (status dot, chats waiting on you, time). Pinned projects first in their manual order, then the active ones (open in any window,
 * waiting, working, or used in the last `LISTS.activeDays` days; capped). A fold: collapse it when you only want the project you are
 * in. A row opens that project through the one open rule (focus the window that has it, else here); the chevron opens its chats in place.
 */
export function OtherProjects({ currentId }: { currentId: string | null }) {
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
  const sort = useIdx((s) => effectiveProjectSort(s.nav));
  const manual = useIdx((s) => s.nav.order.projects);
  const manualKey = `${sort}\n${manual.join('\n')}`;
  // Active projects: Manual = the ones you moved first (your list, the tab strip's order too, ticket 383), the rest in the stable recency
  // order; Recent = recency only. A move or a sort change shows at once.
  const activeOrder = useStableOrder(useMemo(() => {
    const recent = sections.active.map((i) => i.project.id).filter((id) => id !== currentId);
    return sort === 'manual' ? applyManualOrder(recent, manual) : recent;
  }, [sections.active, currentId, manualKey]), manualKey); // eslint-disable-line react-hooks/exhaustive-deps -- `manualKey` is `sort` + `manual` by value
  const pinned = sections.pinned.map((i) => i.project).filter((p) => p.id !== currentId);
  const active = activeOrder.flatMap((id) => { const p = projects[id]; return p ? [p] : []; });
  const pinnedIds = pinned.map((p) => p.id);
  const total = sections.total - (currentId && projects[currentId] ? 1 : 0);
  const shown = pinned.length + active.length;
  const label = currentId ? SIDEBAR_NAV.copy.otherProjects : SIDEBAR_NAV.copy.projects;
  const open = useIdx((s) => s.nav.otherOpen);
  const expanded = useIdx((s) => s.nav.expanded);
  const ids = [...pinned, ...active].map((p) => p.id);
  // ticket 252: ⌥⌘E / ⇧⌥⌘E act on the projects while focus is in this list.
  useFoldRegion('sidebar', { expand: () => actions.setNav({ expanded: ids }), collapse: () => actions.setNav({ expanded: [] }) });
  const waiting = useMemo(() => new Set(attention.filter((a) => a.kind !== 'done' && a.projectId !== currentId).map((a) => a.sessionId)).size, [attention, currentId]);
  if (sections.total === 0) {
    return (
      <section aria-label={label} data-sidebar-section="other-projects" className="flex flex-col gap-0.5">
        <Header label={label} count={0} />
        <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">Add a folder ({formatShortcut(keysFor('project.open'))}) or drop one here, or start a sandbox ({formatShortcut(keysFor('sandbox.new'))}).</p>
      </section>
    );
  }
  return (
    <section aria-label={label} data-sidebar-section="other-projects" data-fold-region="sidebar" className="flex flex-col gap-0.5">
      <Fold id="other-projects" defaultOpen title={SIDEBAR_NAV.copy.otherProjectsHint} memory={{ value: open, set: (v) => actions.setNav({ otherOpen: v }) }}
        label={<><SectionLabel label={label} count={total} />{waiting > 0 ? <span className="sr-only">, {SIDEBAR_NAV.copy.needsYouRow(waiting)}</span> : null}</>}
        headerClassName={SECTION_HEADER} panelClassName="flex flex-col gap-px"
        actions={<HeaderActions ids={ids} expandedCount={ids.filter((id) => expanded.includes(id)).length} sort={sort} />}>
        {pinned.length > 0 ? (
          <ul aria-label="Pinned projects" className="flex flex-col gap-px">
            {pinned.map((p) => <ProjectRow key={p.id} project={p} now={now} reorder={{ list: reorderKeys.pinnedProjects, visible: pinnedIds }} />)}
          </ul>
        ) : null}
        {active.length > 0 ? (
          <ul aria-label="Active projects" className="flex flex-col gap-px">
            {active.map((p) => <ProjectRow key={p.id} project={p} now={now} reorder={{ list: reorderKeys.activeProjects, visible: active.map((a) => a.id) }} />)}
          </ul>
        ) : pinned.length === 0 && total > 0 ? (
          <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">Nothing active in the last {LISTS.activeDays} days.</p>
        ) : null}
        <button type="button" data-all-projects onClick={() => actions.openBrowser({ kind: 'projects' })}
          className="flex h-control-sm items-center gap-1.5 rounded-md pl-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
          <span aria-hidden className="size-control-xs shrink-0" />
          <LayoutList aria-hidden className="size-icon shrink-0" />
          <span className="flex-1 text-left">All projects…</span>
          <span className="tabular-nums text-sidebar-subtle-foreground">{total - shown > 0 ? `${total} · ${total - shown} more` : total}</span>
        </button>
      </Fold>
    </section>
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

function Header({ label, count }: { label: string; count: number }) {
  return (
    <div className="flex h-control-sm items-center gap-1.5 pl-1.5 pr-1">
      <span aria-hidden className="size-icon shrink-0" />
      <h2 className="flex flex-1 items-center gap-1.5"><SectionLabel label={label} {...(count > 0 ? { count } : {})} /></h2>
      <HeaderActions />
    </div>
  );
}
