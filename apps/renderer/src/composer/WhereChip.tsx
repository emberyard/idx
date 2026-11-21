import { COMPOSER } from '#config';
import { GitBranch } from 'lucide-react';
import { useBranchBadge } from '../chat/branchBadge';
import { copyText } from '../lib/clipboard';
import { useIdx } from '../store/context';
import { Button, DropdownMenu, Truncate } from '../ui';

/**
 * ticket 1259: the left of the status row under a started chat's message box says which git branch the chat runs on. It is a menu, like
 * every item on the row: copy the branch name. ticket 1207 (lead ruling): the project is named once, by the header crumb, so this item shows
 * only the branch (git icon + name), and nothing when the project is not a git repository.
 */
export function WhereChip({ sessionId }: { sessionId: string }) {
  const project = useIdx((s) => {
    const id = s.sessions[sessionId]?.projectId;
    return id ? s.projects[id] : undefined;
  });
  const badge = useBranchBadge(sessionId);
  if (!project || !badge) return null;
  const shown = COMPOSER.ownCopyPattern.test(badge.branch) ? COMPOSER.ownCopy : badge.branch;
  return (
    <DropdownMenu label={COMPOSER.whereMenu} side="top" entries={[
      { kind: 'label', id: 'head', label: COMPOSER.whereFixed },
      { kind: 'item' as const, id: 'copy-branch', label: COMPOSER.copyBranch, icon: GitBranch, description: badge.branch, onSelect: () => void copyText(badge.branch, 'Branch') },
    ]} trigger={(p) => (
      <Button {...p} variant="quiet" size="sm" data-testid="where-chip" aria-label={`${COMPOSER.whereMenu}: ${shown === badge.branch ? COMPOSER.branchOnly(badge.branch) : `${shown}, ${COMPOSER.branchOnly(badge.branch)}`}`} className="min-w-0 max-w-full gap-1.5 font-normal">
        <GitBranch aria-hidden className="size-icon-sm shrink-0" />
        <Truncate text={shown} />
      </Button>
    )} />
  );
}
