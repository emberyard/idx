import { ACTION_COPY, PROJECTS_PAGE } from '#config';
import { ChevronDown, FolderPlus, GitBranch } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { useFrecencyScores } from '../store/frecency';
import { homeTargetProject, projectLabel, stripProjectIds } from '../store/selectors';
import { DropdownMenu, Truncate } from '../ui';

/** The branch a draft in a git project will run on, read from the project's card (the host's cached project.cards; no extra call). None when not git or not read yet. */
export function useDraftBranch(): string | null {
  const target = useIdx((s) => homeTargetProject(s));
  return useIdx((s) => {
    const card = target ? s.projectCards[target] : undefined;
    return card?.git && card.branch ? card.branch : null;
  });
}

/**
 * The project chooser of a new chat: the folders open in this window (each with its path, searchable), No project, and Add folder.
 * `trigger` draws whatever opens it (the place chip, or the context strip above the message box).
 */
export function ProjectMenu({ trigger, side, canAdd = true }: { trigger: (p: Record<string, unknown>) => ReactNode; side?: 'top' | 'bottom'; /** ticket 1908: Quick entry only chooses. */ canAdd?: boolean }) {
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  const here = useIdx((s) => s.windowProjectIds);
  const target = useIdx((s) => homeTargetProject(s));
  const fre = useFrecencyScores();
  const open = useMemo(
    () => stripProjectIds(here, projects).map((id) => projects[id]!)
      .sort((a, b) => (fre ? (fre.project[b.id] ?? 0) - (fre.project[a.id] ?? 0) : 0) || b.lastOpenedAt - a.lastOpenedAt),
    [here, projects, fre],
  );
  // The store moves what is typed and the picked CLI, model and mode with the draft.
  const pick = (projectId: string | null) => {
    actions.placeNewChat(projectId);
  };
  return (
    <DropdownMenu label={PROJECTS_PAGE.inAria} {...(side ? { side } : {})} entries={[
      // Each folder shows its full path in secondary ink (two projects can share a name); search and Add folder like a folder picker.
      ...open.map((p) => ({
        kind: 'item' as const, id: p.id, label: projectLabel(p), checked: target === p.id, description: p.path, searchExtra: p.path,
        glyph: <PlaceIcon project={p} className="size-icon-sm shrink-0" />,
        onSelect: () => { if (target !== p.id) pick(p.id); },
      })),
      { kind: 'item' as const, id: 'none', label: PROJECTS_PAGE.noProject, checked: target === null, onSelect: () => { if (target !== null) pick(null); } },
      ...(canAdd ? [{ kind: 'item' as const, id: 'add-folder', label: ACTION_COPY.addFolder, icon: FolderPlus, pin: 'end' as const, onSelect: () => { void actions.addFolder(); } }] : []),
    ]} search={{ label: PROJECTS_PAGE.inSearch, placeholder: PROJECTS_PAGE.inSearch, empty: PROJECTS_PAGE.inSearchEmpty }} trigger={trigger as never} />
  );
}

/**
 * The new-chat place chip: it shows where the first send will go ("<project>" or "No project") and can switch before anything is created.
 */
export function InRow() {
  const projects = useIdx((s) => s.projects);
  const target = useIdx((s) => homeTargetProject(s));
  const current = target ? projects[target] : undefined;
  const branch = useDraftBranch();
  const name = current ? projectLabel(current) : PROJECTS_PAGE.noProject;
  return (
    <div data-testid="in-row" className="flex min-w-0 shrink items-center">
      <ProjectMenu trigger={(p) => (
        <button type="button" {...p} data-testid="in-chip" aria-label={`${PROJECTS_PAGE.inAria}: ${name}${branch ? `, ${branch}` : ''}`} className="flex h-control-sm max-w-full items-center gap-1.5 rounded-md px-2 type-meta text-muted-foreground transition-quick hover:bg-overlay-hover hover:text-foreground focus-ring">
          {/* The project shows once on New chat, here, as its folder and name (the header crumb steps aside). */}
          {current ? <PlaceIcon project={current} className="size-icon-sm shrink-0" /> : null}
          <Truncate text={name} />
          {branch ? <span data-testid="in-branch" className="flex min-w-0 items-center gap-1"><GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={branch} /></span> : null}
          <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        </button>
      )} />
    </div>
  );
}
