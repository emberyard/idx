import { useEffect, useRef } from 'react';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { waitingChats } from '../store/needsYou';
import { useNewChatText } from '../store/newChatText';
import { selectActiveSessionId } from '../store/selectors';

/**
 * ticket 1923: a window that starts with no chat in front opens the first chat that waits for the person, else it stays on New chat.
 * Only once, at the start, and never over anything the person has done since: typed words, another page, a chat they opened.
 */
export function useOpenWaitingOnLaunch(): void {
  const actions = useActions();
  const store = useIdxStore();
  const ready = useIdx((s) => s.boot.status === 'ready' && s.recentLoad.status === 'ready');
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const s = store.getState();
    if (s.view !== 'chat' || s.windowKind === 'view' || s.dedicatedProjectId || selectActiveSessionId(s)) return;
    if (Object.values(s.composerDrafts).some((t) => t.trim() !== '') || useNewChatText.getState().text.trim() !== '') return;
    const first = waitingChats(s)[0];
    if (first) void actions.openChat(first.projectId, first.sessionId);
  }, [ready, actions, store]);
}
