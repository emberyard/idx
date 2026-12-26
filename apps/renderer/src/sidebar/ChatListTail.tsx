import { CHAT_LIST, SIDEBAR_COLUMN, SNOOZE, resolveChatListPerProject, resolveChatsSectionShown } from '#config';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { chatSections, isQuickChat, projectLabel } from '../store/selectors';
import { effectiveChatSort } from '../store/nav';
import { usePrefs } from '../theme/prefs';
import { useAllChatsCount } from '../browse/outside';
import { useChatOrder } from './useChatOrder';
import { useIdleSystem } from './useIdleHide';
import { keepListed } from './listKeep';
import { LABEL_PAD_NESTED, LABEL_PAD_SHELF, ROW_NESTED, ROW_SHELF } from './geometry';
import { RowEnd } from './RowEnd';
import { Button, Row } from '../ui';
import { wakeWords } from '../lib/snoozeTime';
import { useSnoozeOps } from '../store/useSnooze';

/** ticket 563: the list number in effect (Settings ▸ General ▸ Sidebar chats, else the CHAT_LIST default). */
export function chatListLimits(): { cap: number } {
  return { cap: resolveChatListPerProject(usePrefs.getState().chatListPerProject) };
}
export function useChatListLimits(): { cap: number; chatsShown: number } {
  const perProject = usePrefs((p) => p.chatListPerProject);
  const chatsShown = usePrefs((p) => p.chatsSectionShown);
  return { cap: resolveChatListPerProject(perProject), chatsShown: resolveChatsSectionShown(chatsShown) };
}

/**
 * ticket 1757: the last line of a list that hides chats, ONLY then: "4 more chats" (caption ink, an arrow at its end) at the icon column (ticket 1767: the text starts where the chat marks start, no empty slot before it). N is what the list leaves out of every chat of the scope
 * (the ones started outside the app included when the host knows them); it opens the All chats page in the main area (the sidebar stays). When nothing is hidden there is no line; the full
 * list stays in the project's menu and in ⌘⇧K. (ticket 1580 had an always-there "All chats · N" line.)
 */
export function AllChatsLine({ projectId, nested = false, noProject = false, idle = 0, listed }: { projectId: string | null; nested?: boolean; /** ticket 1580: the Chats side: N and the page are the chats with no project. */ noProject?: boolean; /** ticket 1571: how many of the hidden chats are idle ones (said in the hover text). */ idle?: number; /** How many chats the list shows (rows, folds included). */ listed: number }) {
  const actions = useActions();
  const n = useAllChatsCount(projectId, noProject);
  const name = useIdx((s) => (projectId ? projectLabel(s.projects[projectId]) : ''));
  const C = SIDEBAR_COLUMN.copy;
  const hidden = n - listed;
  if (hidden <= 0) return null;
  const scope = projectId === null ? C.moreChatsScopeLoose : C.moreChatsScopeProject(name);
  return (
    <Row variant="list" size="sm" leading={<span aria-hidden />} title={C.moreChats(hidden)} titleFull={C.moreChatsHint(scope, n)}
      meta={<RowEnd r1={<ArrowRight aria-hidden className="size-icon-status" />} />}
      onClick={() => actions.openAllChats(projectId, undefined, { noProject })}
      controlProps={{ className: cn(nested ? ROW_NESTED : ROW_SHELF, '[&_[data-row-meta]]:shrink-0 [&_[data-row-title]]:type-caption [&_[data-row-title]]:text-sidebar-subtle-foreground'), ...(idle > 0 ? { 'aria-description': CHAT_LIST.copy.idleCount(idle) } : {}), 'data-testid': projectId === null ? 'sidebar-view-all-chats' : `all-chats-line-${projectId}`, 'data-all-chats-line': projectId ?? 'quick', 'data-hidden-count': String(hidden), 'data-roving': 'chat' }} />
  );
}

/**
 * ticket 563: one project's chats as the sidebar lists them (This project and every Open projects row alike): pinned, the listed recent ones
 * in the order to show (Recent by default, or your manual order), and the groups the rows after them come from.
 */
export function useProjectChatList(projectId: string, chats: readonly Session[], activeSession: string | null, now: number) {
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const { cap } = useChatListLimits();
  const parked = usePrefs((p) => p.parked);
  const snoozed = useIdx((s) => s.snoozes);
  const fallback = usePrefs((p) => p.chatOrder);
  const sort = useIdx((s) => effectiveChatSort(s.nav, projectId, fallback));
  // ticket 1571: an idle chat (no activity for the idle window, nothing exempting it) is left out of the list; it is only in All chats and search.
  const idleSystem = useIdleSystem(now);
  // ticket 617: a chat listed from past the cap stays listed (listKeep); parked chats fold into one row.
  const sections = useMemo(() => {
    const facts = { sessions, attention, permissions, pendingArchive };
    return chatSections(chats, facts, activeSession, { cap, parked, snoozed, keep: keepListed(projectId, chats, facts, activeSession), sort, idle: (x) => idleSystem.isIdle(x, projectId), live: (x) => idleSystem.isLive(x, projectId) });
  }, [chats, sessions, attention, permissions, pendingArchive, activeSession, cap, parked, snoozed, projectId, sort, idleSystem]);
  const order = useChatOrder(projectId, sections, sort);
  return { sections, order };
}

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

/** ticket 698: the snoozed chats of a list, one quiet "N snoozed" row; open, each with when it comes back and Wake now. Nothing to draw with none. */
export function SnoozedFold<T>({ listId, items, idOf, nested = false, renderRow }: { listId: string; items: readonly T[]; idOf(x: T): string; nested?: boolean; renderRow(x: T): ReactNode }) {
  const pad = nested ? LABEL_PAD_NESTED : LABEL_PAD_SHELF;
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <>
      <Row variant="list" size="sm" title={SNOOZE.copy.row(items.length)} onClick={() => setOpen(!open)}
        leading={<ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', open && 'rotate-90')} />}
        controlProps={{ className: nested ? ROW_NESTED : cn(ROW_SHELF, 'pl-6'), 'data-snoozed-chats': listId, 'aria-expanded': open, 'aria-description': SNOOZE.copy.rowHint }} />
      {open ? items.map((x) => <Fragment key={idOf(x)}>{renderRow(x)}<SnoozeLine sessionId={idOf(x)} pad={pad} /></Fragment>) : null}
    </>
  );
}

/** ticket 563: what follows a project's listed chats: older parked ones, the snooze fold, then the "N more chats" line. */
export function ChatListTail<T>({ projectId, more = true, listed, older, nested = false, renderRow, snoozed = [], snoozedId = (x) => (x as unknown as Session).id, idle = 0 }: {
  projectId: string | null; /** ticket 2030: false where the list's own heading says how many more there are. */ more?: boolean; /** rows listed above (pinned + recent). */ listed: number; /** ticket 617: the parked chats, newest-created first. */ older: readonly T[];
  nested?: boolean; renderRow(x: T): ReactNode;
  /** ticket 698: the snoozed chats, one quiet "N snoozed" row (click to list them, each with Wake now). `snoozedId` reads a chat id off an item. */
  snoozed?: readonly T[]; snoozedId?(x: T): string;
  /** ticket 1571: how many idle chats this list leaves out (said in the All chats line's hover text). */
  idle?: number;
}) {
  return (
    <>
      {older.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}</Fragment>)}
      <SnoozedFold listId={projectId ?? 'quick'} items={snoozed} idOf={snoozedId} nested={nested} renderRow={renderRow} />
      {/* ticket 1580: the one plain line after a short list; no fold, no "See more". */}
      {more ? <AllChatsLine projectId={projectId} nested={nested} idle={idle} noProject={projectId === null} listed={listed + older.length + snoozed.length} /> : null}
    </>
  );
}

