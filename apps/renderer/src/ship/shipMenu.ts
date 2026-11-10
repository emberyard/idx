import { REVIEW } from '@idx/protocol/config-review';
import { GitCommitHorizontal, GitPullRequest } from 'lucide-react';
import type { MenuEntry } from '../ui';
import { openSheet } from './shipStore';

/**
 * ticket 1166: "Commit…" and "Open pull request…" in the chat menu (header ⋯ and sidebar row alike). Each only opens its sheet in the Changes
 * view, which shows exactly what would happen and asks first; neither commits or sends anything itself.
 */
export function shipMenuEntries(sessionId: string, openChanges: () => void): MenuEntry[] {
  return [
    { kind: 'item', id: 'ship-commit', label: REVIEW.copy.card.commit, icon: GitCommitHorizontal, onSelect: () => { openSheet(sessionId, 'commit'); openChanges(); } },
    { kind: 'item', id: 'ship-open-pr', label: REVIEW.copy.card.openPullRequest, icon: GitPullRequest, onSelect: () => { openSheet(sessionId, 'ship'); openChanges(); } },
  ];
}
