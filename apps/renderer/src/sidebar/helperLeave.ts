import { CHAT_LIST } from '#config';
import type { Session } from '../host/rpc';
import { type IdleFacts, IDLE_RULE, isActiveChat } from '../store/idleHide';
import { activityAt } from '../store/selectors';
import type { ChildStatus } from './nest';

/**
 * Ticket 2022: a helper chat whose work is over leaves the list under its chat, like an idle chat leaves its project's (ticket 1571); without this
 * it stood there for ever. A display rule only: nothing is archived, and it is back at once with any activity. One that works, waits on the
 * person, has an unread reply, a draft or a running program, is pinned or in front always stays. A failed one stays as long as any idle chat.
 * The host not having answered yet is unknown: nothing leaves.
 */
export function helperLeaves(x: Session, status: ChildStatus, f: IdleFacts): boolean {
  if (!IDLE_RULE.on || f.busy === null || status === 'working' || status === 'needs' || isActiveChat(x, f)) return false;
  return f.now - activityAt(x) >= (status === 'failed' ? f.idleMs : Math.min(CHAT_LIST.helperHideMs, f.idleMs));
}
