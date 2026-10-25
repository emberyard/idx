import { CHAT_LIST, DAY_MS, resolveChatListOlderDays, resolveChatListPerProject } from '#config';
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

/** ticket 563: the two list numbers in effect (Settings ▸ General ▸ Sidebar chats, else the CHAT_LIST defaults). */
export function chatListLimits(): { cap: number; olderDays: number } {
  const p = usePrefs.getState();
  return { cap: resolveChatListPerProject(p.chatListPerProject), olderDays: resolveChatListOlderDays(p.chatListOlderDays) };
}
export function useChatListLimits(): { cap: number; olderDays: number } {
  const perProject = usePrefs((p) => p.chatListPerProject);
  const olderDays = usePrefs((p) => p.chatListOlderDays);
  return { cap: resolveChatListPerProject(perProject), olderDays: resolveChatListOlderDays(olderDays) };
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
  const { cap, olderDays } = useChatListLimits();
  const [extra, setExtra] = useState(0);
  const [olderOpen, setOlderOpen] = useState(false);
  const sections = useMemo(() => chatSections(chats, { sessions, attention, permissions, pendingArchive }, activeSession, now, { days: olderDays, cap, extra, dayMs: DAY_MS }),
    [chats, sessions, attention, permissions, pendingArchive, activeSession, now, olderDays, cap, extra]);
  const sort = useIdx((s) => effectiveChatSort(s.nav, projectId));
  const order = useChatOrder(projectId, sections, sort);
  return { sections, order, cap, extra, setExtra, olderOpen, setOlderOpen };
}

/**
 * ticket 563: what follows a project's listed chats: "See N more" (the next page of recent ones), the "N older chats" fold (never archived,
 * click to list them) and "View all N chats" (the chat browser) while anything is still not listed. Every chat has a row or one of these.
 */
export function ChatListTail<T>({ projectId, listed, total, moreCount, older, extra, setExtra, olderOpen, setOlderOpen, cap, nested = false, renderRow }: {
  projectId: string | null; /** rows listed above (pinned + recent). */ listed: number; total: number; moreCount: number; /** the older chats, newest first. */ older: readonly T[];
  extra: number; setExtra(n: number): void; olderOpen: boolean; setOlderOpen(v: boolean): void; cap: number; nested?: boolean; renderRow(x: T): ReactNode;
}) {
  const C = CHAT_LIST.copy;
  const olderDays = useChatListLimits().olderDays;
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
          <button type="button" data-older-chats={projectId ?? 'quick'} aria-expanded={olderOpen} title={C.olderHint(olderDays)} onClick={() => setOlderOpen(!olderOpen)}
            className={cn('flex items-center gap-1 self-start rounded-md py-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground', pad)}>
            <ChevronRight aria-hidden className={cn('size-icon-status transition-quick', olderOpen && 'rotate-90')} />
            {C.olderRow(older.length)}
          </button>
          {olderShown.map((x) => renderRow(x))}
        </>
      ) : null}
      {total > listed + olderShown.length ? <ShowAllChats projectId={projectId} total={total} nested={nested} /> : null}
    </>
  );
}
