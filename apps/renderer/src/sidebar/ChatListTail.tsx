import { useListedAbove } from '../work/standing';
import { CHAT_LIST, SIDEBAR_COLUMN, SNOOZE, resolveChatListPerProject, resolveChatsSectionShown } from '#config';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useCalmScreen } from '../store/calmScreen';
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
  const calm = useCalmScreen(); // the words start under the titles of the chats they count
  const C = SIDEBAR_COLUMN.copy;
  // ticket 1923: the ones standing in Needs you, To review or Working above are listed too.
  const above = useListedAbove();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  let up = 0;
  for (const id of above) { const x = sessions[id]; if (x && (projectId === null ? noProject && isQuickChat(projects[x.projectId]) : x.projectId === projectId)) up++; }
  const hidden = n - listed - up;
  if (hidden <= 0) return null;
  const scope = projectId === null ? C.moreChatsScopeLoose : C.moreChatsScopeProject(name);
  return (
    <Row variant="list" size="sm" {...(calm ? { leading: <span aria-hidden /> } : {})} title={C.moreChats(hidden)} titleFull={C.moreChatsHint(scope, n)}
      meta={<RowEnd r1={<ArrowRight aria-hidden className="size-icon-status" />} />}
      onClick={() => actions.openAllChats(projectId, undefined, { noProject })}
      controlProps={{ className: cn(nested ? ROW_NESTED : ROW_SHELF, '[&_[data-row-meta]]:shrink-0 [&_[data-row-title]]:type-caption [&_[data-row-title]]:text-sidebar-subtle-foreground'), ...(idle > 0 ? { 'aria-description': CHAT_LIST.copy.idleCount(idle) } : {}), 'data-testid': projectId === null ? 'sidebar-view-all-chats' : `all-chats-line-${projectId}`, 'data-all-chats-line': projectId ?? 'quick', 'data-hidden-count': String(hidden), 'data-roving': 'chat' }} />
  );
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
  // ticket 1571: an idle chat (no activity for the idle window, nothing exempting it) is left out of the list; it is only in All chats and search.
  const idleSystem = useIdleSystem(now);
  // ticket 617: a chat listed from past the cap stays listed (listKeep); parked chats fold into one row.
  const sections = useMemo(() => {
    const facts = { sessions, attention, permissions, pendingArchive };
    return chatSections(chats, facts, activeSession, { cap, extra, parked, snoozed, keep: keepListed(projectId, chats, facts, activeSession), sort, idle: (x) => idleSystem.isIdle(x, projectId), live: (x) => idleSystem.isLive(x, projectId) });
  }, [chats, sessions, attention, permissions, pendingArchive, activeSession, cap, extra, parked, snoozed, projectId, sort, idleSystem]);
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

export function ChatListTail<T>({ projectId, listed, total, moreCount, older, extra, setExtra, olderOpen, setOlderOpen, cap, nested = false, renderRow, snoozed = [], snoozedId = (x) => (x as unknown as Session).id, idle = 0 }: {
  projectId: string | null; /** rows listed above (pinned + recent). */ listed: number; total: number; moreCount: number; /** ticket 617: the parked chats, newest-created first. */ older: readonly T[];
  extra: number; setExtra(n: number): void; olderOpen: boolean; setOlderOpen(v: boolean): void; cap: number; nested?: boolean; renderRow(x: T): ReactNode;
  /** ticket 698: the snoozed chats, one quiet "N snoozed" row (click to list them, each with Wake now). `snoozedId` reads a chat id off an item. */
  snoozed?: readonly T[]; snoozedId?(x: T): string;
  /** ticket 1571: how many idle chats this list leaves out (said in the All chats line's hover text). */
  idle?: number;
}) {
  const C = CHAT_LIST.copy;
  const pad = nested ? LABEL_PAD_NESTED : LABEL_PAD_SHELF;
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  // Archive is the one way out of view: no "put away" fold. A chat an older build parked is listed like any other (the one-time move to
  // Archive takes it out of the list); the only fold left is the snooze fold of the old layout, in its own words.
  {
    const shown = snoozedOpen ? snoozed : [];
    return (
      <>
        {older.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}</Fragment>)}
        {snoozed.length > 0 ? (
          <>
            <Row variant="list" size="sm" title={SNOOZE.copy.row(snoozed.length)} onClick={() => setSnoozedOpen(!snoozedOpen)}
              leading={<ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', snoozedOpen && 'rotate-90')} />}
              controlProps={{ className: nested ? ROW_NESTED : ROW_SHELF, 'data-snoozed-chats': projectId ?? 'quick', 'aria-expanded': snoozedOpen, 'aria-description': SNOOZE.copy.rowHint }} />
            {shown.map((x) => <Fragment key={snoozedId(x)}>{renderRow(x)}<SnoozeLine sessionId={snoozedId(x)} pad={pad} /></Fragment>)}
          </>
        ) : null}
        {/* ticket 1580: the one plain line after a short list; no fold, no "See more". */}
        <AllChatsLine projectId={projectId} nested={nested} idle={idle} noProject={projectId === null} listed={listed + older.length + snoozed.length} />
      </>
    );
  }
}

