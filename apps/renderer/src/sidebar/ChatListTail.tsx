import { CHAT_LIST, PUT_AWAY, SNOOZE, resolveChatListPerProject } from '#config';
import { AlarmClock, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';
import { chatSections } from '../store/selectors';
import { effectiveChatSort } from '../store/nav';
import { usePrefs } from '../theme/prefs';
import { ShowAllChats } from './ProjectRow';
import { useChatOrder } from './useChatOrder';
import { keepListed } from './listKeep';
import { wakeWords } from '../lib/snoozeTime';
import { useSnoozeOps } from '../store/useSnooze';
import { useSimpler } from '../store/labs';
import { usePutAwayOps } from '../store/putAway';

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
  const snoozed = useIdx((s) => s.snoozes);
  const [extra, setExtra] = useState(0);
  const [olderOpen, setOlderOpen] = useState(false);
  const fallback = usePrefs((p) => p.chatOrder);
  const sort = useIdx((s) => effectiveChatSort(s.nav, projectId, fallback));
  // ticket 617: newest-created first; a chat listed from past the cap stays listed (listKeep); parked chats fold into one row. `now` is unused on purpose.
  const sections = useMemo(() => {
    const facts = { sessions, attention, permissions, pendingArchive };
    return chatSections(chats, facts, activeSession, { cap, extra, parked, snoozed, keep: keepListed(projectId, chats, facts, activeSession), sort });
  }, [chats, sessions, attention, permissions, pendingArchive, activeSession, cap, extra, parked, snoozed, projectId, sort]);
  void now;
  const order = useChatOrder(projectId, sections, sort);
  return { sections, order, cap, extra, setExtra, olderOpen, setOlderOpen };
}

/**
 * ticket 563 / ticket 617: what follows a project's listed chats: "See N more" (the next page), the "N parked chats" fold (chats you marked Done with
 * this; never archived, click to list them) and "View all N chats" (the chat browser) while anything is still not listed. Every chat has a row or one of these.
 */
/** ticket 698: a snoozed chat's line in the fold: when it comes back, and Wake now. */
function SnoozeLine({ sessionId, pad }: { sessionId: string; pad: string }) {
  const z = useIdx((s) => s.snoozes[sessionId]);
  const ops = useSnoozeOps();
  if (!z) return null;
  return (
    <div data-snooze-line={sessionId} className={cn('flex items-center gap-2 pr-2 pb-0.5 text-2xs text-sidebar-subtle-foreground', pad)}>
      <span className="min-w-0 flex-1 truncate">{wakeWords(z.wakeAt, Date.now())}</span>
      <button type="button" data-snooze-wake={sessionId} onClick={() => ops.wake(sessionId)}
        className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-sidebar-foreground transition-quick hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring">{SNOOZE.copy.wakeNow}</button>
    </div>
  );
}

/** ticket 737 (Simpler layout): a put-away chat's line in the one fold: when it comes back (a time, or until it replies), and Bring back. */
function PutAwayLine({ sessionId, pad }: { sessionId: string; pad: string }) {
  const z = useIdx((s) => s.snoozes[sessionId]);
  const ops = usePutAwayOps();
  return (
    <div data-put-away-line={sessionId} className={cn('flex items-center gap-2 pr-2 pb-0.5 text-2xs text-sidebar-subtle-foreground', pad)}>
      <span className="min-w-0 flex-1 truncate">{z && z.wakeAt !== null ? wakeWords(z.wakeAt, Date.now()) : PUT_AWAY.copy.untilReply}</span>
      <button type="button" data-put-away-back={sessionId} onClick={() => ops.bringBack(sessionId)}
        className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-sidebar-foreground transition-quick hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring">{PUT_AWAY.copy.back}</button>
    </div>
  );
}

export function ChatListTail<T>({ projectId, listed, total, moreCount, older, extra, setExtra, olderOpen, setOlderOpen, cap, nested = false, renderRow, snoozed = [], snoozedId = (x) => (x as unknown as Session).id }: {
  projectId: string | null; /** rows listed above (pinned + recent). */ listed: number; total: number; moreCount: number; /** ticket 617: the parked chats, newest-created first. */ older: readonly T[];
  extra: number; setExtra(n: number): void; olderOpen: boolean; setOlderOpen(v: boolean): void; cap: number; nested?: boolean; renderRow(x: T): ReactNode;
  /** ticket 698: the snoozed chats, one quiet "N snoozed" row (click to list them, each with Wake now). `snoozedId` reads a chat id off an item. */
  snoozed?: readonly T[]; snoozedId?(x: T): string;
}) {
  const C = CHAT_LIST.copy;
  const olderShown = olderOpen ? older.slice(0, cap) : [];
  const pad = nested ? 'pl-8.5' : 'pl-2.5';
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  const snoozedShown = snoozedOpen ? snoozed : [];
  // ticket 737 (Simpler layout): one "N put away" fold instead of the parked and snoozed rows (snoozed first, then chats an older build parked).
  const simpler = useSimpler();
  if (simpler) {
    const away = [...snoozed, ...older];
    const shown = snoozedOpen ? away : [];
    return (
      <>
        {moreCount > 0 ? (
          <button type="button" data-see-more-chats={projectId ?? 'quick'} onClick={() => setExtra(extra + CHAT_LIST.pageSize)}
            className={cn('self-start rounded-md py-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground', pad)}>
            {C.seeMore(Math.min(CHAT_LIST.pageSize, moreCount))}
          </button>
        ) : null}
        {away.length > 0 ? (
          <>
            <button type="button" data-put-away-chats={projectId ?? 'quick'} aria-expanded={snoozedOpen} title={PUT_AWAY.copy.rowHint} onClick={() => setSnoozedOpen(!snoozedOpen)}
              className={cn('flex items-center gap-1 self-start rounded-md py-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground', pad)}>
              <ChevronRight aria-hidden className={cn('size-icon-status transition-quick', snoozedOpen && 'rotate-90')} />
              {PUT_AWAY.copy.row(away.length)}
            </button>
            {shown.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}<PutAwayLine sessionId={snoozedId(x)} pad={nested ? 'pl-12' : 'pl-8'} /></Fragment>)}
          </>
        ) : null}
        {total > listed + away.length ? <ShowAllChats projectId={projectId} total={total} nested={nested} /> : null}
      </>
    );
  }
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
      {snoozed.length > 0 ? (
        <>
          <button type="button" data-snoozed-chats={projectId ?? 'quick'} aria-expanded={snoozedOpen} title={SNOOZE.copy.rowHint} onClick={() => setSnoozedOpen(!snoozedOpen)}
            className={cn('flex items-center gap-1 self-start rounded-md py-1 pr-2 text-xs text-sidebar-subtle-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground', pad)}>
            <ChevronRight aria-hidden className={cn('size-icon-status transition-quick', snoozedOpen && 'rotate-90')} />
            <AlarmClock aria-hidden className="size-icon-status" />
            {SNOOZE.copy.row(snoozed.length)}
          </button>
          {snoozedShown.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}<SnoozeLine sessionId={snoozedId(x)} pad={nested ? 'pl-12' : 'pl-8'} /></Fragment>)}
        </>
      ) : null}
      {total > listed + olderShown.length + snoozed.length ? <ShowAllChats projectId={projectId} total={total} nested={nested} /> : null}
    </>
  );
}
