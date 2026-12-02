import { MASTER_CHAT } from '@idx/protocol/config-master';
import { labs } from '../store/labs';
import { byActivity } from '../store/selectors';
import type { IdxState } from '../store/store';

/**
 * ticket 1264: the pinned chats, from every project (a project's own window: that project's), newest activity first. A pinned chat is listed here
 * and not in its project group, so its project name rides along as quiet text. A chat that waits on you is in Needs you instead (one row per chat).
 * Pure, for the walk keys and tests.
 */
export function pinnedChatIds(st: Pick<IdxState, 'sessions' | 'projects' | 'pendingArchive'>, waiting: ReadonlySet<string>, openId: string | null = null, only: string | null = null): string[] {
  // ticket 1587: a pinned master chat is already first under its project (the Master row): it is not listed a second time here.
  const masters = labs.allows(MASTER_CHAT.labId);
  return Object.values(st.sessions)
    .filter((x) => x.pinned && !(masters && x.role === 'master') && !x.archived && !st.pendingArchive[x.id] && x.kind !== 'shell' && st.projects[x.projectId] !== undefined && !st.projects[x.projectId]!.archived
      && (only === null || x.projectId === only) && (x.id === openId || !waiting.has(x.id)))
    .sort(byActivity)
    .map((x) => x.id);
}

