import { CHAT_LIST, resolveChatListPerProject } from '#config';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';
import { chatSections } from '../store/selectors';
import { effectiveChatSort } from '../store/nav';
import { usePrefs } from '../theme/prefs';
import { ShowAllChats } from './ProjectRow';
import { useChatOrder } from './useChatOrder';
import { keepListed } from './listKeep';

/** ticket 563: the list number in effect (Settings ▸ General ▸ Sidebar chats, else the CHAT_LIST default). */
export function chatListLimits(): { cap: number } {
  return { cap: resolveChatListPerProject(usePrefs.getState().chatListPerProject) };
}
export function useChatListLimits(): { cap: number } {
  const perProject = usePrefs((p) => p.chatListPerProject);
  return { cap: resolveChatListPerProject(perProject) };
}

/**
 * ticket 563: one project's chats as the sidebar lists them (This project and every Open projects row alike): pinned, the listed recent ones
 * in the order to show (Recent by default, or your manual order), and the state of the rows after them (See more, N older chats).
 */
export function useProjectChatList(projectId: string, chats: readonly Session[], activeSession: string | null, now: number) {
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const { cap } = useChatListLimits();
  const parked = usePrefs((p) => p.parked);
  const [extra, setExtra] = useState(0);
  const [olderOpen, setOlderOpen] = useState(false);
  const fallback = usePrefs((p) => p.chatOrder);
  const sort = useIdx((s) => effectiveChatSort(s.nav, projectId, fallback));
  // ticket 617: newest-created first; a chat listed from past the cap stays listed (listKeep); parked chats fold into one row. `now` is unused on purpose.
  const sections = useMemo(() => {
    const facts = { sessions, attention, permissions, pendingArchive };
    return chatSections(chats, facts, activeSession, { cap, extra, parked, keep: keepListed(projectId, chats, facts, activeSession), sort });
  }, [chats, sessions, attention, permissions, pendingArchive, activeSession, cap, extra, parked, projectId, sort]);
  void now;
  const order = useChatOrder(projectId, sections, sort);
  return { sections, order, cap, extra, setExtra, olderOpen, setOlderOpen };
}

/**
 * ticket 563 / ticket 617: what follows a project's listed chats: "See N more" (the next page), the "N parked chats" fold (chats you marked Done with
 * this; never archived, click to list them) and "View all N chats" (the chat browser) while anything is still not listed. Every chat has a row or one of these.
 */
export function ChatListTail<T>({ projectId, listed, total, moreCount, older, extra, setExtra, olderOpen, setOlderOpen, cap, nested = false, renderRow }: {
  projectId: string | null; /** rows listed above (pinned + recent). */ listed: number; total: number; moreCount: number; /** ticket 617: the parked chats, newest-created first. */ older: readonly T[];
  extra: number; setExtra(n: number): void; olderOpen: boolean; setOlderOpen(v: boolean): void; cap: number; nested?: boolean; renderRow(x: T): ReactNode;
}) {
  const C = CHAT_LIST.copy;
  const olderShown = olderOpen ? older.slice(0, cap) : [];
  const pad = nested ? 'pl-8.5' : 'pl-2.5';
  return (
    <>
      {moreCount > 0 ? (
        <button type="button" data-see-more-chats={projectId ?? 'quick'} onClick={() => setExtra(extra + CHAT_LIST.pageSize)}
          className={cn('self-start rounded-md py-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground', pad)}>
          {C.seeMore(Math.min(CHAT_LIST.pageSize, moreCount))}
        </button>
      ) : null}
      {older.length > 0 ? (
        <>
          <button type="button" data-parked-chats={projectId ?? 'quick'} aria-expanded={olderOpen} title={C.parkedHint} onClick={() => setOlderOpen(!olderOpen)}
            className={cn('flex items-center gap-1 self-start rounded-md py-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground', pad)}>
            <ChevronRight aria-hidden className={cn('size-icon-status transition-quick', olderOpen && 'rotate-90')} />
            {C.parkedRow(older.length)}
          </button>
          {olderShown.map((x) => renderRow(x))}
        </>
      ) : null}
      {total > listed + olderShown.length ? <ShowAllChats projectId={projectId} total={total} nested={nested} /> : null}
    </>
  );
}
