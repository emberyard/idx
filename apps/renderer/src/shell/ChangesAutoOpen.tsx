import { READING_FRAME } from '#config';
import { useEffect, useRef } from 'react';
import { opensChangesByItself } from '../lib/readingFrame';
import { turnsWithChanges } from '../panel/diff';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';

const CLOSED_KEY = 'idx.changes.closedByPerson';

function readClosed(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}
function rememberClosed(id: string): void {
  const all = readClosed();
  all.add(id);
  try { localStorage.setItem(CLOSED_KEY, JSON.stringify([...all].slice(-READING_FRAME.closedKeep))); } catch { /* storage full or off: the panel just may reopen once */ }
}

/**
 * Changes belongs to one chat at a time. It opens beside a chat on a wide window only when THAT chat has file changes, it is never
 * carried to a chat with none (switching to an empty chat or a no-edit chat closes it), and a chat the person closed it for stays
 * closed, also after a restart.
 */
export function ChangesAutoOpen(): null {
  const actions = useActions();
  const sessionId = useIdx(selectActiveSessionId);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] : undefined));
  const panelOpen = useIdx((s) => s.rightPanel.open);
  const tab = useIdx((s) => s.rightPanel.tab);
  const loaded = messages !== undefined;
  const changes = messages ? turnsWithChanges(messages).length : 0;
  const opened = useRef(new Set<string>());
  const prev = useRef<{ session: string | null; open: boolean; tab: string }>({ session: null, open: false, tab: '' });
  const checked = useRef<string | null>(null);
  const byUs = useRef(false);

  useEffect(() => {
    const before = prev.current;
    prev.current = { session: sessionId, open: panelOpen, tab };
    // The person closed Changes for the chat they are on: remember it for that chat.
    if (before.open && !panelOpen && byUs.current) byUs.current = false;
    else if (sessionId && before.session === sessionId && before.open && before.tab === 'diff' && !panelOpen) rememberClosed(sessionId);
    if (!sessionId || !loaded) return;
    // Arriving at a chat: a Changes panel carried over from another chat is closed when this chat has no changes to show.
    if (checked.current !== sessionId) {
      checked.current = sessionId;
      if (changes === 0 && panelOpen && tab === 'diff') {
        byUs.current = true;
        actions.closePanel();
        return;
      }
    }
    if (panelOpen || changes === 0 || opened.current.has(sessionId) || readClosed().has(sessionId)) return;
    if (!opensChangesByItself(window.outerWidth || window.innerWidth, changes)) return;
    opened.current.add(sessionId);
    actions.openPanel('diff');
  }, [actions, sessionId, loaded, panelOpen, tab, changes]);
  return null;
}
