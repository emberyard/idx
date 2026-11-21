import { COMPOSER, PROJECTS_PAGE } from '#config';
import { GitBranch, Laptop } from 'lucide-react';
import { type ReactNode } from 'react';
import { copyText } from '../lib/clipboard';
import { shortBranch, useBranchBadge } from '../chat/branchBadge';
import { ProjectMenu, useDraftBranch } from '../newchat/InRow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useIdx } from '../store/context';
import { homeTargetProject, isQuickChat, projectLabel } from '../store/selectors';
import { Button, DropdownMenu, Truncate } from '../ui';
import type { MenuEntry } from '../ui/DropdownMenu';

/** One item of the strip: a quiet button (it opens its chooser), the icon and the words. */
const item = 'h-7 min-w-0 max-w-full gap-2 rounded-md px-1.5 font-normal text-muted-foreground transition-quick hover:text-foreground aria-expanded:text-foreground focus-ring';

/**
 * v5: the strip attached above the message box, narrower than the box by 14 px each side: the project, where the chat runs, and the branch (a git
 * project only). It replaces the "project · branch" text that sat in the bottom row. On a new chat each item opens its chooser (the project chooser,
 * where it runs, the branch); a started chat keeps its project and says so, and its branch menu copies the name.
 */
export function ContextStrip({ sessionId }: { sessionId: string | null }) {
  return sessionId ? <StartedStrip sessionId={sessionId} /> : <DraftStrip />;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div role="group" aria-label={COMPOSER.strip.label} data-composer-strip
      className="-mb-2 mx-3.5 flex h-9.5 items-center gap-5 rounded-t-[calc(var(--idx-size-spacing)*3.5)] bg-card px-4.5 type-meta ring-1 ring-inset ring-separator">
      {children}
    </div>
  );
}

function DraftStrip() {
  const projects = useIdx((s) => s.projects);
  const target = useIdx((s) => homeTargetProject(s));
  const project = target ? projects[target] : undefined;
  const branch = useDraftBranch();
  const name = project && !isQuickChat(project) ? projectLabel(project) : PROJECTS_PAGE.noProject;
  const whereEntries: MenuEntry[] = [{ kind: 'label', id: 'where', label: COMPOSER.strip.runsHere }];
  const branchEntries: MenuEntry[] = branch ? [
    { kind: 'label', id: 'head', label: COMPOSER.strip.branch },
    { kind: 'item', id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, description: branch, onSelect: () => void copyText(branch, 'Branch') },
  ] : [];
  return (
    <Shell>
      <ProjectMenu side="bottom" trigger={(p) => (
        <Button variant="ghost" {...p} data-strip="project" aria-label={`${PROJECTS_PAGE.inAria}: ${name}`} className={`${item} !font-medium text-foreground`}>
          {project && !isQuickChat(project) ? <PlaceIcon project={project} className="size-icon-sm shrink-0" /> : <PlaceIcon project={undefined} className="size-icon-sm shrink-0" />}
          <Truncate text={name} />
        </Button>
      )} />
      <DropdownMenu label={COMPOSER.whereMenu} side="bottom" entries={whereEntries} trigger={(p) => (
        <Button variant="ghost" {...p} data-strip="where" aria-label={`${COMPOSER.whereMenu}: ${COMPOSER.strip.thisMac}`} className={item}><Laptop aria-hidden className="size-icon-sm shrink-0" />{COMPOSER.strip.thisMac}</Button>
      )} />
      {branch ? (
        <DropdownMenu label={COMPOSER.strip.branch} side="bottom" entries={branchEntries} trigger={(p) => (
          <Button variant="ghost" {...p} data-strip="branch" aria-label={`${COMPOSER.strip.branch}: ${branch}`} className={item}><GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={branch} /></Button>
        )} />
      ) : null}
    </Shell>
  );
}

function StartedStrip({ sessionId }: { sessionId: string }) {
  const project = useIdx((s) => {
    const id = s.sessions[sessionId]?.projectId;
    return id ? s.projects[id] : undefined;
  });
  const badge = useBranchBadge(sessionId);
  if (!project) return null;
  const place = isQuickChat(project) ? PROJECTS_PAGE.noProject : projectLabel(project);
  const shown = badge ? shortBranch(badge.branch) : null;
  const fixed: MenuEntry[] = [{ kind: 'label', id: 'head', label: COMPOSER.whereFixed }];
  const copy: MenuEntry[] = badge ? [{ kind: 'item', id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, description: badge.branch, onSelect: () => void copyText(badge.branch, 'Branch') }] : [];
  return (
    <Shell>
      <DropdownMenu label={COMPOSER.whereMenu} side="bottom" entries={fixed} trigger={(p) => (
        <Button variant="ghost" {...p} data-strip="project" aria-label={`${COMPOSER.whereMenu}: ${place}`} className={`${item} !font-medium text-foreground`}>
          <PlaceIcon project={isQuickChat(project) ? undefined : project} className="size-icon-sm shrink-0" /><Truncate text={place} />
        </Button>
      )} />
      <DropdownMenu label={COMPOSER.whereMenu} side="bottom" entries={[...fixed, ...copy]} trigger={(p) => (
        <Button variant="ghost" {...p} data-strip="where" aria-label={`${COMPOSER.whereMenu}: ${badge?.copy ? COMPOSER.ownCopy : COMPOSER.strip.thisMac}`} className={item}>
          <Laptop aria-hidden className="size-icon-sm shrink-0" />{badge?.copy ? COMPOSER.ownCopy : COMPOSER.strip.thisMac}
        </Button>
      )} />
      {badge && shown ? (
        <DropdownMenu label={COMPOSER.strip.branch} side="bottom" entries={[...fixed, ...copy]} trigger={(p) => (
          <Button variant="ghost" {...p} data-strip="branch" aria-label={`${COMPOSER.whereMenu}: ${COMPOSER.branchOnly(badge.branch)}`} className={item}>
            <GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={shown} />
          </Button>
        )} />
      ) : null}
    </Shell>
  );
}
