import { PROJECTS_PAGE } from '#config';
import { ChevronDown } from 'lucide-react';
import { useMemo } from 'react';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { useFrecencyScores } from '../store/frecency';
import { homeTargetProject, projectLabel, stripProjectIds } from '../store/selectors';
import { DropdownMenu, Truncate } from '../ui';

/**
 * The new-chat place chip, the first item in the message box's option row. It shows where the first send will go
 * ("In: <project>" or "In: No project") and can switch before anything is created.
 */
export function InRow() {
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
  const current = target ? projects[target] : undefined;
  const name = current ? projectLabel(current) : PROJECTS_PAGE.noProject;
  return (
    <div data-testid="in-row" className="flex min-w-0 shrink items-center">
      <DropdownMenu label={PROJECTS_PAGE.inAria} entries={[
        ...open.map((p) => ({
          kind: 'item' as const, id: p.id, label: projectLabel(p), checked: target === p.id,
          glyph: <PlaceIcon project={p} className="size-icon-sm shrink-0" />,
          onSelect: () => { if (target !== p.id) pick(p.id); },
        })),
        { kind: 'item' as const, id: 'none', label: PROJECTS_PAGE.noProject, checked: target === null, onSelect: () => { if (target !== null) pick(null); } },
      ]} trigger={(p) => (
        <button type="button" {...p} data-testid="in-chip" aria-label={`${PROJECTS_PAGE.inAria}: ${name}`} className="flex h-control-sm max-w-full items-center gap-1.5 rounded-md px-2 type-meta text-muted-foreground transition-quick hover:bg-overlay-hover hover:text-foreground focus-ring">
          {/* ticket 1259: the project shows once on New chat, here, as its folder and name (the header crumb steps aside). */}
          {current ? <PlaceIcon project={current} className="size-icon-sm shrink-0" /> : null}
          <Truncate text={name} />
          <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        </button>
      )} />
    </div>
  );
}
