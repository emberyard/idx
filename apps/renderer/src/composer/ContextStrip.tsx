import { COMPOSER, PROJECTS_PAGE } from '#config';
import { GitBranch, Laptop } from 'lucide-react';
import { type ReactNode } from 'react';
import { copyText } from '../lib/clipboard';
import { isOwnCopyBranch, shortBranch, useBranchBadge } from '../chat/branchBadge';
import { ProjectMenu, useDraftBranch } from '../newchat/InRow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useIdx } from '../store/context';
import { homeTargetProject, isQuickChat, projectLabel } from '../store/selectors';
import { Button, DropdownMenu, Truncate } from '../ui';
import type { MenuEntry } from '../ui/DropdownMenu';

/** One item of the strip: a quiet button (it opens its chooser), the icon and the words. */
const item = 'h-7 min-w-0 max-w-full gap-2 px-1.5 font-normal text-muted-foreground transition-quick hover:text-foreground aria-expanded:text-foreground focus-ring';

/**
 * v5: the strip attached above the message box, narrower than the box by 14 px each side: the project, where the chat runs, and the branch (a git
 * project only). It replaces the "project · branch" text that sat in the bottom row. On a new chat each item opens its chooser (the project chooser,
 * where it runs, the branch); a started chat keeps its project and says so, and its branch menu copies the name.
 */
export function ContextStrip({ sessionId }: { sessionId: string | null }) {
  return sessionId ? <StartedStrip sessionId={sessionId} /> : <DraftStrip />;
}

function Shell({ children, chat = false }: { children: ReactNode; chat?: boolean }) {
  // A tab joined to the box: raised surface, top corners rounded, the faint hairline inside, narrower than the box (22 px in on New chat, 20 in a chat).
  return (
    <div role="group" aria-label={COMPOSER.strip.label} data-composer-strip
      className={`-mb-2 flex items-center gap-5.5 rounded-t-[calc(var(--idx-size-spacing)*4)] bg-card type-meta ring-1 ring-inset ring-separator ${chat ? 'mx-5 h-9 px-4.5' : 'mx-5.5 h-9.5 px-5'}`}>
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
  const cardBranch = useIdx((st) => { const c = project ? st.projectCards[project.id] : undefined; return c?.git && c.branch ? c.branch : null; });
  if (!project) return null;
  const place = isQuickChat(project) ? PROJECTS_PAGE.noProject : projectLabel(project);
  const branchName = badge?.branch ?? cardBranch;
  // An app-made copy reads "Own working copy" (the second chip); its raw id is only in the menu.
  const ownCopy = branchName ? isOwnCopyBranch({ copy: badge?.copy ?? false, branch: branchName }) : false;
  const shown = branchName && !ownCopy ? shortBranch(branchName) : null;
  const fixed: MenuEntry[] = [{ kind: 'label', id: 'head', label: COMPOSER.whereFixed }];
  const copy: MenuEntry[] = branchName ? [{ kind: 'item', id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, description: branchName, onSelect: () => void copyText(branchName, 'Branch') }] : [];
  return (
    <Shell chat>
      <DropdownMenu label={COMPOSER.whereMenu} side="bottom" entries={fixed} trigger={(p) => (
        <Button variant="ghost" {...p} data-strip="project" aria-label={`${COMPOSER.whereMenu}: ${place}`} className={`${item} !font-medium text-foreground`}>
          <PlaceIcon project={isQuickChat(project) ? undefined : project} className="size-icon-sm shrink-0" /><Truncate text={place} />
        </Button>
      )} />
      <DropdownMenu label={COMPOSER.whereMenu} side="bottom" entries={[...fixed, ...copy]} trigger={(p) => (
        <Button variant="ghost" {...p} data-strip="where" aria-label={`${COMPOSER.whereMenu}: ${ownCopy ? COMPOSER.ownCopy : COMPOSER.strip.thisMac}`} className={item}>
          <Laptop aria-hidden className="size-icon-sm shrink-0" />{ownCopy ? COMPOSER.ownCopy : COMPOSER.strip.thisMac}
        </Button>
      )} />
      {branchName && shown ? (
        <DropdownMenu label={COMPOSER.strip.branch} side="bottom" entries={[...fixed, ...copy]} trigger={(p) => (
          <Button variant="ghost" {...p} data-strip="branch" aria-label={`${COMPOSER.whereMenu}: ${COMPOSER.branchOnly(branchName)}`} className={item}>
            <GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={shown} />
          </Button>
        )} />
      ) : null}
    </Shell>
  );
}
