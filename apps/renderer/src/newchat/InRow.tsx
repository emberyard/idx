import { PROJECTS_PAGE, RENDERER } from '#config';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { PlaceIcon } from '../shell/PlaceIcon';
import { draftMemory } from '../store/restoreMemory';
import { useActions, useIdx } from '../store/context';
import { useFrecencyScores } from '../store/frecency';
import { projectLabel, stripProjectIds } from '../store/selectors';
import { Truncate } from '../ui';

/**
 * ticket 456 the New chat page's "In:" row: where the chat goes. No project (the default, the state of this page) or one of the
 * projects open in this window, most recently opened first. Choosing a project opens that project's blank chat and carries what
 * was typed; nothing is created until the first send.
 */
export function InRow() {
  const actions = useActions();
  const width = useReadingWidth();
  const projects = useIdx((s) => s.projects);
  const here = useIdx((s) => s.windowProjectIds);
  // ticket 539: with Labs ▸ Frecency on, the projects you open most (and lately) come first; Off keeps most recently opened.
  const fre = useFrecencyScores();
  const open = useMemo(
    () => stripProjectIds(here, projects).map((id) => projects[id]!)
      .sort((a, b) => (fre ? (fre.project[b.id] ?? 0) - (fre.project[a.id] ?? 0) : 0) || b.lastOpenedAt - a.lastOpenedAt).slice(0, RENDERER.projects.inRowMax),
    [here, projects, fre],
  );
  const pick = (projectId: string) => {
    // What is typed here moves with the choice: the composer keeps one draft per place.
    const typed = draftMemory.get('');
    if (typed && typed.text.trim()) draftMemory.set(projectId, typed, true);
    void actions.newChatInProject(projectId);
  };
  return (
    <div role="radiogroup" aria-label={PROJECTS_PAGE.inAria} data-in-row className={cn('mx-auto flex w-full flex-wrap items-center gap-1 px-gutter pb-2 [&>:first-child]:-ml-2', width)}>
      {open.map((p) => (
        <button key={p.id} type="button" role="radio" aria-checked={false} data-in-option={p.id} onClick={() => pick(p.id)}
          className={cn('flex h-control-xs max-w-48 items-center gap-1.5 rounded-sm px-2 text-xs text-muted-foreground transition-quick hover:bg-overlay-hover hover:text-foreground')}>
          <PlaceIcon project={p} className="size-icon-sm shrink-0" />
          <Truncate text={projectLabel(p)} />
        </button>
      ))}
      {/* R2-17: No project is the last choice, not the first; it stays the selected one on this page. */}
      <button type="button" role="radio" aria-checked data-in-option="none"
        className="flex h-control-xs items-center rounded-sm bg-overlay-selected px-2 text-xs text-foreground-strong">{PROJECTS_PAGE.noProject}</button>
    </div>
  );
}
