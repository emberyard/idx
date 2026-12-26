import { COMPOSER, PROJECTS_PAGE, WORDS } from '#config';
import { CHAT_SURFACE, branchChipText } from '@idx/protocol/config-chatstd';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { ChevronDown, GitBranch, Server } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { registerHeaderBranch } from '../ship/shipStore';
import { useHostUi } from '../host/hostSession';
import { copyText } from '../lib/clipboard';
import { ProjectMenu, useDraftBranch } from '../newchat/InRow';
import { isOwnCopyBranch, shortBranch, useBranchBadge } from '../chat/branchBadge';
import { cn } from '../lib/cn';
import { useProjectCardsSync } from '../projects/cards';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useClient, useIdx } from '../store/context';
import { homeTargetProject, isListedProject, isQuickChat, projectLabel } from '../store/selectors';
import { ChatSuggestions } from '../newchat/ChatSuggestions';
import { SurfaceSwitch } from './SurfaceSwitch';
import { Button, DropdownMenu, Tooltip, Truncate, toast } from '../ui';
import type { MenuEntry } from '../ui/DropdownMenu';
import { setPendingCopyChoice } from './copyChoiceMemory';

/** One item of the strip: a quiet button (it opens its chooser), the icon and the words. */
const item = 'text-meta font-normal min-w-0 max-w-full gap-1.5 px-2 [&_svg]:size-icon-sm [&_.lucide-chevron-down]:size-icon-status text-muted-foreground transition-quick hover:text-foreground aria-expanded:text-foreground focus-ring';

/**
 * Under a draft's box: the project and the branch in plain words, each opening its chooser; the machine is named only when it is not this Mac.
 * A started chat has nothing above or below its box: its branch is in the header.
 */
export function ContextStrip({ view = true }: { /** Chat | Terminal stands on the line (an Antigravity start has no choice). */ view?: boolean } = {}) {
  // The branch chip reads the project card. The sidebar is not always mounted, so the strip asks for the card itself.
  useProjectCardsSync();
  return <PlaceLine view={view} />;
}

function PlaceLine({ view }: { view: boolean }) {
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
  const noProjectYet = useIdx((s) => !Object.values(s.projects).some((p) => isListedProject(p)));
  const actions = useActions();
  const branchEntries: MenuEntry[] = branch ? [
    { kind: 'label', id: 'head', label: COMPOSER.strip.branch },
    { kind: 'item', id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, onSelect: () => void copyText(branch, 'Branch') },
    { kind: 'item', id: 'work-copy', label: CHAT_SURFACE.copy.tick, description: CHAT_SURFACE.copy.hint, checked: copyOn, onSelect: toggle },
  ] : [];
  return (
    // The place line: where the chat goes, on which branch and as what. The first chip's icon stands on the typed text's edge (9 + 8).
    <div role="group" aria-label={COMPOSER.strip.label} data-composer-strip data-place-line className="mt-[calc(var(--spacing)*0.75)] flex min-h-control flex-wrap items-center gap-2 px-[calc(var(--spacing)*2.25)] type-meta">
      <ProjectMenu side="bottom" trigger={(p) => (
        <Button variant="ghost" size="sm" {...p} data-strip="project" aria-label={`${PROJECTS_PAGE.inAria}: ${name}`} className={`${item} shrink`}>
          <PlaceIcon project={project && !isQuickChat(project) ? project : undefined} className="size-icon-sm shrink-0" />
          <Truncate text={project && !isQuickChat(project) ? WORDS.newChat.placeIn(name) : name} />
          <ChevronDown aria-hidden className="size-icon-sm shrink-0" />
        </Button>
      )} />
      {machine ? <span data-strip="where" className="flex min-w-0 shrink items-center gap-1.5 px-2 text-muted-foreground"><Server aria-hidden className="size-icon-sm shrink-0" /><Truncate text={machine} /></span> : null}
      {branch ? (
        <DropdownMenu label={COMPOSER.strip.branch} side="bottom" entries={branchEntries} trigger={(p) => (
          <Button variant="ghost" size="sm" look="text" {...p} data-strip="branch" aria-label={`${COMPOSER.strip.branch}: ${chip}`} className={`${item} shrink-0`}>
            <GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={WORDS.newChat.placeOn(chip)} />
            <ChevronDown aria-hidden className="size-icon-sm shrink-0" />
          </Button>
        )} />
      ) : null}
      {view ? <SurfaceSwitch /> : null}
      <span className="ml-auto flex min-w-0 items-center gap-2">
        <ChatSuggestions />
        {noProjectYet ? <Button size="sm" variant="secondary" look="card" data-add-project onClick={() => { void actions.addFolder(); }}>{WORDS.newChat.addProject}</Button> : null}
      </span>
    </div>
  );
}

/** The branch a started chat's header names: the chat's own, else its project's (a chat in its own copy never shows the copy's internal name). Null: no git, or not known. */
export function useShownBranch(sessionId: string): { visible: string; /** What the chat commits on. */ branchName: string | null; ownCopy: boolean; chip: string } | null {
  const badge = useBranchBadge(sessionId);
  const projectBranch = useIdx((s) => { const id = s.sessions[sessionId]?.projectId; const c = id ? s.projectCards[id] : undefined; return c?.git && c.branch ? shortBranch(c.branch) : null; });
  const branchName = badge?.branch ?? null;
  const ownCopy = branchName ? isOwnCopyBranch({ copy: badge?.copy ?? false, branch: branchName }) : false;
  const visible = ownCopy || !branchName ? projectBranch : branchName;
  return visible ? { visible, branchName, ownCopy, chip: branchChipText(shortBranch(visible), ownCopy) } : null;
}

/**
 * A started chat's branch, after its title: a press copies the name. A chat that works in its own copy shows the project's branch (never the copy's
 * internal name) and offers to bring its changes in; copying gives the branch the chat commits on, named in its menu row. No git: nothing.
 */
export function HeaderBranch({ sessionId, compact, tight = false, className, lead = null, line = false }: { sessionId: string; compact: boolean; tight?: boolean; className?: string | undefined; /** Drawn before the branch, only when there is one (the header's "·"). */ lead?: ReactNode; /** On the header's second line. */ line?: boolean }) {
  const client = useClient();
  useProjectCardsSync();
  const shown = useShownBranch(sessionId);
  const said = shown !== null && !compact && !(tight && !shown.ownCopy);
  useEffect(() => (said ? registerHeaderBranch(sessionId) : undefined), [said, sessionId]);
  // ticket 2008: with no room, only a chat in its own copy keeps the button (icon): it is the one way to bring its changes in.
  if (!shown || (tight && !shown.ownCopy)) return null;
  const { visible, branchName, ownCopy, chip } = shown;
  const commitsOn = branchName ?? visible;
  const copy = (): void => void copyText(commitsOn, 'Branch');
  const bring = (asUncommitted = false): void => {
    void client.call('worktree.bringIn', { id: sessionId, ...(asUncommitted ? { asUncommitted: true } : {}) }).then((out) => {
      const safe = (message: string) => (ownCopy && branchName && message.includes(branchName) ? CHAT_SURFACE.copy.couldNot : message);
      if (out.ok) toast({ title: out.alreadyIn || out.files.length === 0 ? CHAT_SURFACE.copy.nothing : CHAT_SURFACE.copy.brought(out.files.length) });
      else if (out.offerUncommitted && !asUncommitted) toast({ title: safe(out.message), action: { label: WORKTREE_TASK.bring.applyUnsaved, onClick: () => bring(true) } });
      else toast({ title: safe(out.message), tone: 'error' });
    }, () => toast({ title: CHAT_SURFACE.copy.couldNot, tone: 'error' }));
  };
  const name = `${COMPOSER.copyBranch}: ${chip}`;
  const words = (
    <>
      <GitBranch aria-hidden className="size-icon-sm shrink-0" />
      {compact ? null : <Truncate text={chip} />}
    </>
  );
  const look = cn('min-w-0 max-w-48 gap-1', !line && 'text-xs font-normal text-muted-foreground', className);
  const buttonLook = line ? 'line' : 'text';
  if (!ownCopy) {
    return (
      <>{lead}<Tooltip label={`${COMPOSER.copyBranch}: ${visible}`} className={compact ? 'shrink-0' : 'min-w-0 shrink-[2]'}>
        <Button look={buttonLook} variant="quiet" size="sm" data-testid="header-branch" aria-label={name} onClick={copy} className={look}>{words}</Button>
      </Tooltip></>
    );
  }
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, description: commitsOn, onSelect: copy },
    { kind: 'item', id: 'bring', label: CHAT_SURFACE.copy.bring, onSelect: () => bring() },
  ];
  return (
    <>{lead}<DropdownMenu label={COMPOSER.strip.branch} side="bottom" entries={entries} trigger={(p) => (
      <Button look={buttonLook} variant="quiet" size="sm" {...p} data-testid="header-branch" aria-label={COMPOSER.branchOnly(chip)} className={cn(look, compact && 'shrink-0')}>{words}</Button>
    )} /></>
  );
}
