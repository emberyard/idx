import { ACTION_COPY, PROJECTS_PAGE } from '#config';
import { FolderPlus } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { useFrecencyScores } from '../store/frecency';
import { homeTargetProject, isListedProject, projectLabel, stripProjectIds } from '../store/selectors';
import { DropdownMenu } from '../ui';

/** The branch a draft in a git project will run on, read from the project's card (the host's cached project.cards; no extra call). None when not git or not read yet. */
export function useDraftBranch(): string | null {
  const target = useIdx((s) => homeTargetProject(s));
  return useIdx((s) => {
    const card = target ? s.projectCards[target] : undefined;
    return card?.git && card.branch ? card.branch : null;
  });
}

/**
 * The project chooser of a new chat: every project the app knows (the ones open in this window first, then the rest by last use; each with its path,
 * searchable), No project, and Add folder.
 * `trigger` draws whatever opens it (the place chip, or the context strip above the message box).
 */
export function ProjectMenu({ trigger, side, canAdd = true, onPick }: { trigger: (p: Record<string, unknown>) => ReactNode; side?: 'top' | 'bottom'; /** ticket 1908: Quick entry only chooses. */ canAdd?: boolean; /** ticket 1969: a box with its own words places only itself. */ onPick?: (projectId: string | null) => void }) {
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  const here = useIdx((s) => s.windowProjectIds);
  const target = useIdx((s) => homeTargetProject(s));
  const fre = useFrecencyScores();
  const known = useMemo(() => {
    const byUse = (a: { id: string; lastOpenedAt: number }, b: { id: string; lastOpenedAt: number }) => (fre ? (fre.project[b.id] ?? 0) - (fre.project[a.id] ?? 0) : 0) || b.lastOpenedAt - a.lastOpenedAt;
    const open = stripProjectIds(here, projects).map((id) => projects[id]!).sort(byUse);
    return [...open, ...Object.values(projects).filter((p) => isListedProject(p) && !open.includes(p)).sort(byUse)];
  }, [here, projects, fre]);
  // The store moves what is typed and the picked CLI, model and mode with the draft.
  const pick = (projectId: string | null) => {
    if (onPick) onPick(projectId);
    else actions.placeNewChat(projectId);
  };
  return (
    <DropdownMenu label={PROJECTS_PAGE.inAria} {...(side ? { side } : {})} entries={[
      // Each folder shows its full path in secondary ink (two projects can share a name); search and Add folder like a folder picker.
      ...known.map((p) => ({
        kind: 'item' as const, id: p.id, label: projectLabel(p), checked: target === p.id, description: p.path, searchExtra: p.path,
        glyph: <PlaceIcon project={p} className="size-icon-sm shrink-0" />,
        onSelect: () => { if (target !== p.id) pick(p.id); },
      })),
      { kind: 'item' as const, id: 'none', label: PROJECTS_PAGE.noProject, checked: target === null, onSelect: () => { if (target !== null) pick(null); } },
      ...(canAdd ? [{ kind: 'item' as const, id: 'add-folder', label: ACTION_COPY.addFolder, icon: FolderPlus, pin: 'end' as const, onSelect: () => { void actions.addFolder(); } }] : []),
    ]} search={{ label: PROJECTS_PAGE.inSearch, placeholder: PROJECTS_PAGE.inSearch, empty: PROJECTS_PAGE.inSearchEmpty }} trigger={trigger as never} />
  );
}
