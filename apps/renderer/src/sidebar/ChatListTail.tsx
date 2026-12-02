import { ALL_CHATS, CHAT_LIST, keysFor, SNOOZE, TUCK_AWAY, resolveChatListPerProject } from '#config';
import { MessagesSquare } from 'lucide-react';
import { formatShortcut } from '../lib/format';
import { AlarmClock, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { chatSections } from '../store/selectors';
import { effectiveChatSort } from '../store/nav';
import { usePrefs } from '../theme/prefs';
import { ShowAllChats } from './ProjectRow';
import { useChatOrder } from './useChatOrder';
import { keepListed } from './listKeep';
import { tuckMsOf } from '../store/tuckAway';
import { useTuckNow } from './useProjectTucked';
import { LABEL_PAD, LABEL_PAD_NESTED, ROW_NESTED } from './geometry';
import { Button, Row } from '../ui';
import { wakeWords } from '../lib/snoozeTime';
import { useSnoozeOps } from '../store/useSnooze';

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
export function useProjectChatList(projectId: string, chats: readonly Session[], activeSession: string | null, nowRaw: number) {
  const now = useTuckNow(nowRaw);
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const { cap } = useChatListLimits();
  const parked = usePrefs((p) => p.parked);
  const snoozed = useIdx((s) => s.snoozes);
  const tuckDays = usePrefs((p) => p.tuckAwayDays);
  const marks = usePrefs((p) => p.turnMarks);
  const [extra, setExtra] = useState(0);
  const [olderOpen, setOlderOpen] = useState(false);
  const fallback = usePrefs((p) => p.chatOrder);
  const sort = useIdx((s) => effectiveChatSort(s.nav, projectId, fallback));
  // ticket 617: newest-created first; a chat listed from past the cap stays listed (listKeep); parked chats fold into one row. `now` is unused on purpose.
  const sections = useMemo(() => {
    const facts = { sessions, attention, permissions, pendingArchive };
    // ticket 1571: idle chats fold into "N older" (Settings > Appearance > Chat list); `now` ticks, so a chat crossing the limit folds at the next tick.
    const afterMs = tuckMsOf(tuckDays);
    const flagged = new Set(Object.keys(marks).filter((id) => marks[id]?.flagAt !== undefined));
    return chatSections(chats, facts, activeSession, { cap, extra, parked, snoozed, keep: keepListed(projectId, chats, facts, activeSession), sort, ...(afterMs !== null ? { tuck: { afterMs, now, flagged } } : {}) });
  }, [chats, sessions, attention, permissions, pendingArchive, activeSession, cap, extra, parked, snoozed, projectId, sort, tuckDays, marks, now]);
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
    <div data-snooze-line={sessionId} className={cn('flex items-center gap-2 pr-2 pb-0.5 text-xs text-sidebar-muted-foreground', pad)}>
      <span className="min-w-0 flex-1 truncate">{wakeWords(z.wakeAt, Date.now())}</span>
      <Button size="xs" variant="quiet" data-snooze-wake={sessionId} onClick={() => ops.wake(sessionId)}>{SNOOZE.copy.wakeNow}</Button>
    </div>
  );
}

export function ChatListTail<T>({ projectId, listed, total, moreCount, older, tucked = [], extra, setExtra, olderOpen, setOlderOpen, cap, nested = false, renderRow, snoozed = [], snoozedId = (x) => (x as unknown as Session).id }: {
  projectId: string | null; /** rows listed above (pinned + recent). */ listed: number; total: number; moreCount: number; /** ticket 617: the parked chats, newest-created first. */ older: readonly T[];
  extra: number; setExtra(n: number): void; olderOpen: boolean; setOlderOpen(v: boolean): void; cap: number; nested?: boolean; renderRow(x: T): ReactNode;
  /** ticket 1571: the idle chats, one closed "N older" fold at the end (`olderOpen` is its open state). */
  tucked?: readonly T[];
  /** ticket 698: the snoozed chats, one quiet "N snoozed" row (click to list them, each with Wake now). `snoozedId` reads a chat id off an item. */
  snoozed?: readonly T[]; snoozedId?(x: T): string;
}) {
  const C = CHAT_LIST.copy;
  const pad = nested ? LABEL_PAD_NESTED : LABEL_PAD;
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  // Archive is the one way out of view: no "put away" fold. A chat an older build parked is listed like any other (the one-time move to
  // Archive takes it out of the list); the only fold left is the snooze fold of the old layout, in its own words.
  {
    const shown = snoozedOpen ? snoozed : [];
    return (
      <>
        {older.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}</Fragment>)}
        {tucked.length > 0 ? (
          <>
            <Row variant="list" size="sm" title={TUCK_AWAY.copy.row(tucked.length)} onClick={() => setOlderOpen(!olderOpen)}
              leading={<ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', olderOpen && 'rotate-90')} />}
              controlProps={{ ...(nested ? { className: ROW_NESTED } : {}), 'data-tucked-chats': projectId ?? 'quick', 'aria-expanded': olderOpen, 'aria-description': TUCK_AWAY.copy.rowHint }} />
            {olderOpen ? tucked.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}</Fragment>) : null}
          </>
        ) : null}
        {snoozed.length > 0 ? (
          <>
            <Row variant="list" size="sm" title={SNOOZE.copy.row(snoozed.length)} onClick={() => setSnoozedOpen(!snoozedOpen)}
              leading={<ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', snoozedOpen && 'rotate-90')} />}
              controlProps={{ ...(nested ? { className: ROW_NESTED } : {}), 'data-snoozed-chats': projectId ?? 'quick', 'aria-expanded': snoozedOpen, 'aria-description': SNOOZE.copy.rowHint }} />
            {shown.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}<SnoozeLine sessionId={snoozedId(x)} pad={pad} /></Fragment>)}
          </>
        ) : null}
        {total > listed + snoozed.length + older.length + tucked.length ? <ShowAllChats projectId={projectId} total={total - listed} nested={nested} onExpand={() => setExtra(extra + CHAT_LIST.pageSize)} /> : null}
      </>
    );
  }
}

