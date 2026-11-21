import { PROJECTS_PAGE } from '#config';
import { BookOpen, Bug, FlaskConical, GitCompare, ListChecks, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useActions, useIdx } from '../store/context';
import { useNewChatText } from '../store/newChatText';
import { homeTargetProject, isListedProject, isSandbox, projectLabel } from '../store/selectors';

import { PlaceIcon } from '../shell/PlaceIcon';
import { Button, Tooltip } from '../ui';
import { HomeBoard } from './HomeBoard';

/** A folder under another tool's `sandboxes` (or a `scratch`) folder is a throwaway, not a place to start in. */
const SCRATCH = /\/(sandboxes|scratch)\//i;

/**
 * ticket 1259 (round 2): what sits under the New chat box. Directly under it, one quiet line of task starters and the recent folders to start in;
 * then the board (what needs you, what is working, what finished), which uses the width of a big window. The starters step aside while the person
 * types (the matching-chat suggestions take that place); the board stays.
 */
export function NewChatDeck({ starters = true }: { starters?: boolean }) {
  const typing = useNewChatText((t) => t.text.trim() !== '');
  return (
    <div data-new-chat-deck className="flex w-full flex-col">
      {starters && !typing ? <Starts /> : null}
      <HomeBoard />
    </div>
  );
}

const STARTER_ICON: Record<(typeof PROJECTS_PAGE.starters)[number]['id'], LucideIcon> = { bug: Bug, review: GitCompare, plan: ListChecks, explain: BookOpen, test: FlaskConical };

/** Starters (a click puts a sentence in the message box, focused, to finish and send; nothing is sent by itself) and the recent folders (a click moves the new chat there). */
function Starts() {
  const actions = useActions();
  const width = useReadingWidth();
  const target = useIdx((s) => homeTargetProject(s));
  const projects = useIdx((s) => s.projects);
  // Sandboxes and scratch folders (the app's own, or another tool's `sandboxes` folder) are not places a person picks to start in.
  const places = useMemo(() => Object.values(projects).filter((p) => isListedProject(p) && !isSandbox(p) && !SCRATCH.test(p.path) && p.id !== target)
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, PROJECTS_PAGE.startInMax), [projects, target]);
  return (
    <div data-home-starts className={cn('mx-auto flex w-full flex-col gap-1 px-gutter pt-4', width)}>
      <section aria-label={PROJECTS_PAGE.startersHeading} data-deck-starters className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
        {PROJECTS_PAGE.starters.map((x) => {
          const Icon = STARTER_ICON[x.id];
          return (
            <Button key={x.id} size="sm" variant="quiet" data-starter={x.id} aria-label={`${x.label}: ${PROJECTS_PAGE.starterHint}`} onClick={() => actions.mentionInComposer(x.text)}
              className="text-muted-foreground hover:text-foreground">
              <Icon aria-hidden />{x.label}
            </Button>
          );
        })}
      </section>
      {places.length > 0 ? (
        <section aria-label={PROJECTS_PAGE.startInHeading} data-deck-places className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
          <span className="px-2 type-caption text-subtle-foreground">{PROJECTS_PAGE.startInHeading}</span>
          {places.map((p) => (
            <Tooltip key={p.id} label={p.path}>
              <Button size="sm" variant="quiet" data-deck-place={p.id} aria-label={PROJECTS_PAGE.startInOpen(projectLabel(p))}
                onClick={() => actions.placeNewChat(p.id)} className="max-w-56 text-muted-foreground hover:text-foreground">
                <PlaceIcon project={p} className="size-icon-sm shrink-0" /><span className="truncate">{projectLabel(p)}</span>
              </Button>
            </Tooltip>
          ))}
        </section>
      ) : null}
    </div>
  );
}
