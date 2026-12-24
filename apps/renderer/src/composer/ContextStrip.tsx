import { COMPOSER, PROJECTS_PAGE } from '#config';
import { CHAT_SURFACE, branchChipText } from '@idx/protocol/config-chatstd';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { GitBranch, Laptop, Server } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { isOwnCopyBranch, shortBranch, useBranchBadge } from '../chat/branchBadge';
import { useHostUi } from '../host/hostSession';
import { copyText } from '../lib/clipboard';
import { ProjectMenu, useDraftBranch } from '../newchat/InRow';
import { useProjectCardsSync } from '../projects/cards';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useClient, useIdx } from '../store/context';
import { homeTargetProject, isQuickChat, projectLabel } from '../store/selectors';
import { Button, DropdownMenu, Truncate, toast } from '../ui';
import type { MenuEntry } from '../ui/DropdownMenu';
import { setPendingCopyChoice } from './copyChoiceMemory';
import { FiguresMeter, StripFigures } from './pickers/Figures';

/** ticket 1707: how the figures sit at the right of the row: with their words, short (numbers only), or merged into one meter (narrow). */
export type FiguresFit = 'full' | 'short' | 'meter';
function Figures({ sessionId, fit }: { sessionId: string | null; fit: FiguresFit }) {
  return fit === 'meter' ? <FiguresMeter sessionId={sessionId} /> : <StripFigures sessionId={sessionId} short={fit === 'short'} />;
}

/** One item of the strip: a quiet button (it opens its chooser), the icon and the words. */
const item = 'type-meta font-normal min-w-0 max-w-full gap-2 px-1.5 text-muted-foreground transition-quick hover:text-foreground aria-expanded:text-foreground focus-ring';

/**
 * Where the chat runs. A new chat (ticket 1899): plain words UNDER the box, the project and the branch, each opening its chooser; the machine is named only when it
 * is not this Mac, and there is no context figure before the first message. A started chat without the At a glance card keeps the v5 strip attached above its box: it
 * keeps its project and says so, and its branch menu copies the name.
 */
export function ContextStrip({ sessionId, figures = 'full' }: { sessionId: string | null; figures?: FiguresFit }) {
  // The branch chip reads the project card. The sidebar is not always mounted, so the strip asks for the card itself.
  useProjectCardsSync();
  return sessionId ? <StartedStrip sessionId={sessionId} figures={figures} /> : <PlaceLine />;
}

function Shell({ children }: { children: ReactNode }) {
  // A tab joined to the box: raised surface, top corners rounded, the faint hairline inside, 20 px in from the box on each side.
  return (
    <div role="group" aria-label={COMPOSER.strip.label} data-composer-strip
      className="-mb-2 mx-5 flex h-9 min-w-0 items-center gap-5.5 overflow-hidden rounded-t-[calc(var(--idx-size-spacing)*4)] bg-card px-4.5 type-meta ring-1 ring-inset ring-separator">
      {children}
    </div>
  );
}

function PlaceLine() {
  const client = useClient();
  const machine = useHostUi((s) => (s.remote ? s.label : null));
  const projects = useIdx((s) => s.projects);
  const target = useIdx((s) => homeTargetProject(s));
  const project = target ? projects[target] : undefined;
  const branch = useDraftBranch();
  const [copyOn, setCopyOn] = useState(false);
  useEffect(() => {
    if (!target || !branch) { setCopyOn(false); return undefined; }
    let live = true;
    void client.call('worktree.choiceGet', { projectId: target }).then((r) => {
      if (!live || (r?.mode !== 'copy' && r?.mode !== 'folder')) return;
      setCopyOn(r.mode === 'copy');
      setPendingCopyChoice(target, r.mode);
    }, () => undefined);
    return () => { live = false; };
  }, [client, target, branch]);
  const toggle = () => {
    if (!target) return;
    const next = !copyOn;
    const mode = next ? 'copy' as const : 'folder' as const;
    setCopyOn(next);
    setPendingCopyChoice(target, mode);
    void client.call('worktree.choiceSet', { projectId: target, mode }).catch(() => undefined);
  };
  const name = project && !isQuickChat(project) ? projectLabel(project) : PROJECTS_PAGE.noProject;
  const chip = branch ? branchChipText(branch, copyOn) : '';
  const branchEntries: MenuEntry[] = branch ? [
    { kind: 'label', id: 'head', label: COMPOSER.strip.branch },
    { kind: 'item', id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, onSelect: () => void copyText(branch, 'Branch') },
    { kind: 'item', id: 'work-copy', label: CHAT_SURFACE.copy.tick, description: CHAT_SURFACE.copy.hint, checked: copyOn, onSelect: toggle },
  ] : [];
  return (
    // No fill, no rule: the words start where the typed text starts (16 + the button's own 6). 32 px tall.
    <div role="group" aria-label={COMPOSER.strip.label} data-composer-strip data-place-line className="flex h-control min-w-0 items-center gap-3 px-4 type-meta">
      <ProjectMenu side="bottom" trigger={(p) => (
        <Button variant="ghost" size="sm" {...p} data-strip="project" aria-label={`${PROJECTS_PAGE.inAria}: ${name}`} className={`${item} shrink`}>
          {project && !isQuickChat(project) ? <PlaceIcon project={project} className="size-icon-sm shrink-0" /> : <PlaceIcon project={undefined} className="size-icon-sm shrink-0" />}
          <Truncate text={name} />
        </Button>
      )} />
      {machine ? <span data-strip="where" className="flex min-w-0 shrink items-center gap-2 px-1.5 text-muted-foreground"><Server aria-hidden className="size-icon-sm shrink-0" /><Truncate text={machine} /></span> : null}
      {branch ? (
        <DropdownMenu label={COMPOSER.strip.branch} side="bottom" entries={branchEntries} trigger={(p) => (
          <Button variant="ghost" size="sm" look="text" {...p} data-strip="branch" aria-label={`${COMPOSER.strip.branch}: ${chip}`} className={`${item} shrink-0`}><GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={chip} /></Button>
        )} />
      ) : null}
      <FiguresMeter sessionId={null} />
    </div>
  );
}

function StartedStrip({ sessionId, figures }: { sessionId: string; figures: FiguresFit }) {
  const client = useClient();
  const project = useIdx((s) => {
    const id = s.sessions[sessionId]?.projectId;
    return id ? s.projects[id] : undefined;
  });
  const badge = useBranchBadge(sessionId);
  const card = useIdx((st) => (project ? st.projectCards[project.id] : undefined));
  // ticket 1707: the row shows on a started chat too: it carries the chat's figures. A chat with no project shows the figures alone.
  if (!project) return <Shell><Figures sessionId={sessionId} fit={figures} /></Shell>;
  const place = isQuickChat(project) ? PROJECTS_PAGE.noProject : projectLabel(project);
  const branchName = badge?.branch ?? null;
  const ownCopy = branchName ? isOwnCopyBranch({ copy: badge?.copy ?? false, branch: branchName }) : false;
  const projectBranch = card?.git && card.branch ? shortBranch(card.branch) : null;
  const visible = ownCopy ? projectBranch : (branchName && !ownCopy ? shortBranch(branchName) : projectBranch);
  const showBranch = card?.git === true && visible !== null;
  const chip = visible ? branchChipText(visible, ownCopy) : '';
  const raw = ownCopy ? branchName : null;
  const bring = (asUncommitted = false): void => {
    void client.call('worktree.bringIn', { id: sessionId, ...(asUncommitted ? { asUncommitted: true } : {}) }).then((out) => {
      const safe = (message: string) => (raw && message.includes(raw) ? CHAT_SURFACE.copy.couldNot : message);
      if (out.ok) {
        toast({ title: out.alreadyIn || out.files.length === 0 ? CHAT_SURFACE.copy.nothing : CHAT_SURFACE.copy.brought(out.files.length) });
        return;
      }
      if (out.offerUncommitted && !asUncommitted) {
        toast({ title: safe(out.message), action: { label: WORKTREE_TASK.bring.applyUnsaved, onClick: () => bring(true) } });
        return;
      }
      toast({ title: safe(out.message), tone: 'error' });
    }, () => toast({ title: CHAT_SURFACE.copy.couldNot, tone: 'error' }));
  };
  const fixed: MenuEntry[] = [{ kind: 'label', id: 'head', label: COMPOSER.whereFixed }];
  const branchEntries: MenuEntry[] = visible ? [
    { kind: 'item', id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, onSelect: () => void copyText(visible, 'Branch') },
    { kind: 'item', id: 'work-copy', label: CHAT_SURFACE.copy.tick, description: CHAT_SURFACE.copy.hint, checked: ownCopy, disabled: true, onSelect: () => undefined },
    ...(ownCopy ? [{ kind: 'item' as const, id: 'bring', label: CHAT_SURFACE.copy.bring, onSelect: () => bring() }] : []),
  ] : [];
  return (
    <Shell>
      <DropdownMenu label={COMPOSER.whereMenu} side="bottom" entries={fixed} trigger={(p) => (
        <Button variant="ghost" size="sm" {...p} data-strip="project" aria-label={`${COMPOSER.whereMenu}: ${place}`} className={`${item} shrink text-foreground`}>
          <PlaceIcon project={isQuickChat(project) ? undefined : project} className="size-icon-sm shrink-0" /><Truncate text={place} />
        </Button>
      )} />
      <DropdownMenu label={COMPOSER.whereMenu} side="bottom" entries={fixed} trigger={(p) => (
        <Button variant="ghost" size="sm" look="text" {...p} data-strip="where" aria-label={`${COMPOSER.whereMenu}: ${COMPOSER.strip.thisMac}`} className={`${item} shrink-0`}>
          <Laptop aria-hidden className="size-icon-sm shrink-0" />{COMPOSER.strip.thisMac}
        </Button>
      )} />
      {showBranch ? (
        <DropdownMenu label={COMPOSER.strip.branch} side="bottom" entries={branchEntries} trigger={(p) => (
          <Button variant="ghost" size="sm" look="text" {...p} data-strip="branch" aria-label={COMPOSER.branchOnly(chip)} className={`${item} shrink-0`}>
            <GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={chip} />
          </Button>
        )} />
      ) : null}
      <Figures sessionId={sessionId} fit={figures} />
    </Shell>
  );
}
