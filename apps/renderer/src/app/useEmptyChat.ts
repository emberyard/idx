import { useIdx } from '../store/context';

/**
 * A chat is "empty" (composer centred) when there is no session yet, or its history has loaded with no
 * messages, nothing pending and no turn running. Still loading is not empty: the transcript shows its skeleton.
 */
export function useEmptyChat(sessionId: string | null): boolean {
  return useIdx((s) => {
    if (!sessionId) return true;
    if (s.messagesLoad[sessionId]?.status !== 'ready') return false;
    if ((s.messages[sessionId]?.length ?? 0) > 0) return false;
    if ((s.permissions[sessionId]?.length ?? 0) > 0) return false;
    return s.sessions[sessionId]?.status !== 'working';
  });
}
