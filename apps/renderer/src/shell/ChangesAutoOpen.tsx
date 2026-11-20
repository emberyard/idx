import { useEffect, useRef } from 'react';
import { opensChangesByItself } from '../lib/readingFrame';
import { turnsWithChanges } from '../panel/diff';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';

/**
 * On a wide window, Changes opens beside a chat once that chat has file changes. A chat with none never opens it (it used to open
 * onto "No changes"), a panel the person already has open is left alone, and a chat the person closed it for stays closed.
 */
export function ChangesAutoOpen(): null {
  const actions = useActions();
  const sessionId = useIdx(selectActiveSessionId);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] : undefined));
  const panelOpen = useIdx((s) => s.rightPanel.open);
  const changes = messages ? turnsWithChanges(messages).length : 0;
  const done = useRef(new Set<string>());
  useEffect(() => {
    if (!sessionId || panelOpen || done.current.has(sessionId)) return;
    if (!opensChangesByItself(window.outerWidth || window.innerWidth, changes)) return;
    done.current.add(sessionId);
    actions.openPanel('diff');
  }, [actions, sessionId, panelOpen, changes]);
  return null;
}
