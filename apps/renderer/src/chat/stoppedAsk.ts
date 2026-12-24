import { STOPPED_ASK } from '#config';
import type { IdxState } from '../store/store';
import { useIdx } from '../store/context';

/**
 * ticket 371: a request (question, plan, approval, MCP input) whose chat is not running cannot be answered in place: its process is gone.
 * This is the one place that decides "stopped"; the host words and sends the answer (ticket 1921).
 * Stopped = the live list is known and this chat's CLI is not in it. Unknown (not loaded yet) is never "stopped". */
export const isChatStopped = (s: Pick<IdxState, 'live' | 'liveKnown' | 'sessions'>, sessionId: string): boolean => {
  const session = s.sessions[sessionId];
  // ticket 416: a chat held by a terminal tab runs in that tab's CLI, not in the app's own driver: it is not "stopped" (the Needs you rail
  // said "Stopped · approval" for a terminal chat that was simply waiting at its dialog).
  return s.liveKnown && s.live[sessionId] !== true && session !== undefined && session.kind !== 'shell' && session.handoff === undefined;
};

/** `stopped` for the card's wording, `resuming` while the resume + send is in flight. */
export function useStoppedChat(sessionId: string): { stopped: boolean; resuming: boolean } {
  // ticket 1921: a card the app raised itself is answered by the app: nothing is resumed, so it never words itself as stopped.
  const stopped = useIdx((s) => isChatStopped(s, sessionId) && !(s.permissions[sessionId] ?? []).some((p) => p.id.startsWith('host-ask:')));
  const resuming = useIdx((s) => (s.sending[sessionId] ?? 0) > 0);
  return { stopped, resuming };
}

/** Which of the rail's words a waiting request gets when its chat is stopped. */
export const stoppedRailLabel = (kind: 'permission' | 'question' | 'error' | 'done'): string | null =>
  kind === 'question' ? STOPPED_ASK.copy.railQuestion : kind === 'permission' ? STOPPED_ASK.copy.railApproval : null;
