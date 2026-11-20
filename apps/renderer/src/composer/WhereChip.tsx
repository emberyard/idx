import { COMPOSER } from '#config';
import { GitBranch } from 'lucide-react';
import { useBranchBadge } from '../chat/branchBadge';
import { copyText } from '../lib/clipboard';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, DropdownMenu, Truncate } from '../ui';

/**
 * ticket 1259: the left of the status row under a started chat's message box says where the chat runs: its project and, when the chat
 * is on a git branch, that branch. It is a menu, like every item on the row: copy the branch name (the project cannot change once a chat exists).
 */
export function WhereChip({ sessionId }: { sessionId: string }) {
  const project = useIdx((s) => {
    const id = s.sessions[sessionId]?.projectId;
    return id ? s.projects[id] : undefined;
  });
  const badge = useBranchBadge(sessionId);
  if (!project) return null;
  const name = projectLabel(project);
  const label = badge ? COMPOSER.where(name, badge.branch) : name;
  return (
    <DropdownMenu label={COMPOSER.whereMenu} side="top" entries={[
      { kind: 'label', id: 'head', label: COMPOSER.whereFixed },
      ...(badge ? [{ kind: 'item' as const, id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, description: badge.branch, onSelect: () => void copyText(badge.branch, 'Branch') }] : []),
    ]} trigger={(p) => (
      <Button {...p} variant="quiet" size="sm" data-testid="where-chip" aria-label={`${COMPOSER.whereMenu}: ${label}`} className="min-w-0 max-w-full gap-1.5 font-normal">
        <PlaceIcon project={project} className="size-icon-sm shrink-0" />
        <Truncate text={name} />
        {badge ? <><GitBranch aria-hidden className="size-icon-sm shrink-0" /><Truncate text={badge.branch} /></> : null}
      </Button>
    )} />
  );
}
