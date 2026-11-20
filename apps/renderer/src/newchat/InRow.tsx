import { PROJECTS_PAGE } from '#config';
import { ChevronDown } from 'lucide-react';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { PlaceIcon } from '../shell/PlaceIcon';
import { draftMemory } from '../store/restoreMemory';
import { useActions, useIdx } from '../store/context';
import { useFrecencyScores } from '../store/frecency';
import { homeTargetProject, projectLabel, stripProjectIds } from '../store/selectors';
import { DropdownMenu, Truncate } from '../ui';

/**
 * The new-chat place chip, above the message box. It shows where the first send will go
 * ("In: <project>" or "In: No project") and can switch before anything is created.
 */
export function InRow() {
  const actions = useActions();
  const width = useReadingWidth();
  const projects = useIdx((s) => s.projects);
  const here = useIdx((s) => s.windowProjectIds);
  const target = useIdx((s) => homeTargetProject(s));
  const fre = useFrecencyScores();
  const open = useMemo(
    () => stripProjectIds(here, projects).map((id) => projects[id]!)
      .sort((a, b) => (fre ? (fre.project[b.id] ?? 0) - (fre.project[a.id] ?? 0) : 0) || b.lastOpenedAt - a.lastOpenedAt),
    [here, projects, fre],
  );
  const pick = (projectId: string | null) => {
    const from = target ?? '';
    const typed = draftMemory.get(from);
    if (projectId && typed && typed.text.trim()) draftMemory.set(projectId, typed, true);
    actions.placeNewChat(projectId);
  };
  const current = target ? projects[target] : undefined;
  const name = current ? projectLabel(current) : PROJECTS_PAGE.noProject;
  return (
    <div data-testid="in-row" className={cn('mx-auto flex w-full items-center px-gutter pb-2', width)}>
      <DropdownMenu label={PROJECTS_PAGE.inAria} entries={[
        ...open.map((p) => ({
          kind: 'item' as const, id: p.id, label: projectLabel(p), checked: target === p.id,
          glyph: <PlaceIcon project={p} className="size-icon-sm shrink-0" />,
          onSelect: () => { if (target !== p.id) pick(p.id); },
        })),
        { kind: 'item' as const, id: 'none', label: PROJECTS_PAGE.noProject, checked: target === null, onSelect: () => { if (target !== null) pick(null); } },
      ]} trigger={(p) => (
        <button type="button" {...p} data-testid="in-chip" className="flex h-control-xs max-w-full items-center gap-1 rounded-sm px-2 text-sm text-foreground hover:bg-overlay-hover">
          <Truncate text={PROJECTS_PAGE.inLabel(name)} />
          <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        </button>
      )} />
    </div>
  );
}
