import { useEffect, useRef } from 'react';
import { useIdx } from '../store/context';
import { isQuickChat, selectActiveSessionId } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { reorderDrag } from './reorder';
import type { SidebarSide } from '#config';

/**
 * ticket 1580: while the Chats | Projects switch exists, the sidebar shows the side the chat in front lives on. When the chat in front CHANGES (sent, opened from
 * search, a link or the All chats page) to one with no project, the Chats side shows; to a project chat, the Projects side. It follows a change only, never on
 * its own later, never during a drag in the sidebar; the stored side (prefs) is what changes, so the next window starts there too.
 */
export function useFollowFrontChatSide(off = false): void {
  // one primitive: "<chat id>|<side>" or '' (no chat in front)
  const frontKey = useIdx((s): string => {
    if (s.view !== 'chat' || !s.activeProjectId) return '';
    const id = selectActiveSessionId(s);
    const p = s.projects[s.activeProjectId];
    return id && p ? `${id}|${isQuickChat(p) ? 'chats' : 'projects'}` : '';
  });
  const front = frontKey ? { id: frontKey.split('|')[0]!, side: frontKey.split('|')[1] as SidebarSide } : null;
  const seen = useRef<string | null>(front?.id ?? null);
  useEffect(() => {
    if (!front || front.id === seen.current) return;
    seen.current = front.id;
    if (off || reorderDrag.active()) return;
    if (usePrefs.getState().sidebarSide !== front.side) usePrefs.getState().update({ sidebarSide: front.side });
  }, [frontKey, off]); // eslint-disable-line react-hooks/exhaustive-deps -- `frontKey` is `front` by value
}
