import { PROJECTS_PAGE } from '#config';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useIdx } from '../store/context';
import { isQuickChat, projectLabel } from '../store/selectors';
import { Truncate } from '../ui';

/**
 * ticket 1162: where a new chat in a project goes, as a chip directly above the message box (Home has the "In:" row there instead).
 * The CLI chip is already in the box's toolbar. The branch is not shown: a draft has no chat yet to read it from.
 */
export function WhereRow() {
  const width = useReadingWidth();
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  if (!project) return null;
  const quick = isQuickChat(project);
  return (
    <div data-testid="where-row" className={cn('mx-auto flex w-full items-center gap-1.5 px-gutter pb-2', width)}>
      <span className="text-xs text-muted-foreground">{PROJECTS_PAGE.inLabel}</span>
      <span data-testid="where-project" className="flex h-control-xs max-w-64 items-center gap-1.5 rounded-full border border-border bg-hover px-2.5 text-xs font-medium text-foreground">
        {quick ? null : <PlaceIcon project={project} className="size-icon-sm shrink-0" />}
        <Truncate text={quick ? PROJECTS_PAGE.noProject : projectLabel(project)} />
      </span>
    </div>
  );
}
