import type { IdxState } from '../store/store';
import { type WaitFacts, waitingChats } from '../store/needsYou';
import { chatAgentsOf, runningChatAgents } from './chatAgents';

/** ticket 1840: why switching this chat between Chat and Terminal would cut something off, or null for a quiet chat. Read at click time. */
export type SwitchBusy = 'working' | 'waiting' | 'background';

export function chatSwitchBusy(s: WaitFacts & Pick<IdxState, 'chatAgents'>, sessionId: string): SwitchBusy | null {
  const session = s.sessions[sessionId];
  if (!session) return null;
  // A question or approval holds the turn; a failed chat (cause error) has nothing running to cut.
  if (waitingChats(s).some((w) => w.sessionId === sessionId && (w.cause === 'permission' || w.cause === 'question'))) return 'waiting';
  if (session.status === 'working') return 'working';
  if (runningChatAgents(chatAgentsOf(s, sessionId)).length > 0) return 'background';
  return null;
}
