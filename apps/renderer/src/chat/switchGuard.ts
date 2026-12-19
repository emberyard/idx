import type { IdxState } from '../store/store';
import { chatAgentsOf, runningChatAgents } from './chatAgents';

/** IDX-1840: why switching this chat between Chat and Terminal would cut something off, or null for a quiet chat. Read at click time. */
export type SwitchBusy = 'working' | 'waiting' | 'background';

export function chatSwitchBusy(s: Pick<IdxState, 'sessions' | 'chatAgents'>, sessionId: string): SwitchBusy | null {
  const session = s.sessions[sessionId];
  if (!session) return null;
  if (session.status === 'needs_you') return 'waiting';
  if (session.status === 'working') return 'working';
  if (runningChatAgents(chatAgentsOf(s, sessionId)).length > 0) return 'background';
  return null;
}
