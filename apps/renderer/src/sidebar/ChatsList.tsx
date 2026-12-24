import { useSectionIndex } from './sections';
import { useSaidAbove } from '../work/columnOn';
import { useListedAbove } from '../work/standing';
import { useCalmScreen } from '../store/calmScreen';
import { ActionLine } from './ActionLine';
import { useNeedsYouWaiting } from '../store/attention';
import { useWaitingChats } from '../store/useWaiting';
import { hintSwitch } from '../keys/hints';
import { ALL_CHATS, CHAT_LIST, GLOSSARY, keysFor, LISTS, RENDERER, SIDEBAR_COLUMN, STATUS_HINTS } from '#config';
import { type DragEvent, type KeyboardEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { compactTime } from '../lib/format';
import { isContextMenuKey } from '../lib/dom';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { isTryLane, useTryHideRev } from '../compare/tryHide';
import { type ChatRow, chatTitle, isProjectBusy, isSandbox, sidebarChats } from '../store/selectors';
import { Clock, Ellipsis, FolderInput, List, ListStart, MessageSquare } from 'lucide-react';
import { useLimitTip } from '../accounts/limit';
import { Fold, Row } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { chatSecondary } from '../browse/chatLabel';
import { preload } from '../host/preload';
import { useOpenInEntries } from '../lib/editor';
import { PROJECT_MIME } from '../shell/drag';
import { placeMenu, placeTargets } from '../shell/placeMenu';
import { IndentGuide, ShowAllChats } from './ProjectRow';
import { AllChatsLine, ChatListTail, useChatListLimits } from './ChatListTail';
import { useAllChatsCount } from '../browse/outside';
import { Button, DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';
import { chatSortChoice, effectiveChatSort } from '../store/nav';
import { RowActions, disarmDrag, pressToDrag } from './RowActions';
import { dragEndAsClick, dragSlop } from '../lib/clickSlop';
import { sessionRowEntries } from './SessionRow';
import { useChatActionOps } from '../chat/useChatActionOps';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { applyManualOrder, type MoveTo } from './manualOrder';
import { useRowFlip } from './rowFlip';
import { rollupFor, useAttentionByProject } from '../store/attention';
import { RollupDot } from './RollupMark';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, reorderDrag, reorderKeys, type RowReorder, useReorderTarget } from './reorder';
import { useStableOrder } from './stableOrder';
import { keepIds } from './listKeep';
import { useIdleSystem } from './useIdleHide';
import { usePrefs } from '../theme/prefs';
import { glyphFor } from './status';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { AgentSlot, LEADING, RestAge, RowMark, rowMarkKind, rowWhenLine, SectionHead, SectionLabel } from './marks';
import { LABEL_PAD_SHELF, ROW_SHELF, SECTION_HEAD } from './geometry';
import { RowEnd } from './RowEnd';
import { distinctPreview, standsLine } from './rowDetail';
import { itemShown } from './layout';
import { reasonOfGlyph } from './nextUp';
import { SectionFold } from './SectionFold';
import { useSectionOpen } from './columnSections';

/**
 * One quick chat. ticket 113: it is a place like any project: the same ⋯ / right-click menu (placeMenu), "Open in new window"
 * opens its own project window, and dragging the row out of the window does the same (main tracks the drop like a tab).
 */
function ChatRowView({ row, active, now, onOpen, duplicate, reorder }: { row: ChatRow; active: boolean; now: number; onOpen: () => void; duplicate: boolean; reorder?: RowReorder | undefined }) {
  const actions = useActions();
  const store = useIdxStore();
  const openIn = useOpenInEntries();
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff);
  const busy = useIdx((s) => isProjectBusy(s, row.project.id));
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const dots = useRef<HTMLButtonElement | null>(null);
  const title = chatTitle(row);
  const move = (id: string, to: MoveTo) => { if (reorder) moveInList(actions, reorder.list, reorder.visible, id, to); };
  const target = useReorderTarget(reorder, row.project.id, move);
  // ticket 76: many quick chats are all "hi": a preview or a time tells them apart.
  const raw = chatSecondary({ title, session: row.session, lastAt: row.activity ?? row.lastAt }, now, duplicate);
  // ticket 382 one repeated-preview rule: never the title again.
  // ticket 1264 (sweep 20): the title gets the row. The second text shows only to tell same-titled chats apart, and never a date beside the age.
  const secondary = raw && duplicate && raw !== compactTime(row.activity ?? row.lastAt, now) ? distinctPreview(title, raw) : '';
  // ticket 585: the glyph of a waiting chat takes the shape of its most serious request.
  const worst = useIdx((st) => (busy === 'needs_you' && row.session ? worstRisk(st.permissions[row.session.id]) : null));
  const base = busy === 'needs_you' ? glyphFor('needs_you') : busy === 'working' ? { ...glyphFor('working'), kind: 'running' as const } : glyphFor(row.session?.status ?? 'idle', busy === 'done', row.session?.lastError);
  const g = worst ? { ...base, kind: glyphOfRisk(worst) } : base;
  const rowMark = g.hollow ? null : rowMarkKind(g.kind);
  // ticket 1748: a waiting or failed chat says why at its right edge, with the shape at the left and the 2 px edge.
  const reason = useIdx((st) => (rowMark === 'needs' || rowMark === 'failed' ? reasonOfGlyph(g.kind, row.session ? st.permissions[row.session.id] : undefined) : null));
  // ticket 314: a chat whose account has reached a plan limit says so, quietly, on its dot's tooltip.
  const limitTip = useLimitTip(row.session?.profileId, row.session?.model, row.session?.id);
  // ticket 1496 (H1): the time at rest (unless a state mark is there) and, in the hover text, when and where the chat stands.
  const ageOn = usePrefs((p) => itemShown(p, 'rowAge'));
  const cliOn = usePrefs((p) => itemShown(p, 'cliMark'));
  const stands = useIdx((s) => (row.session ? standsLine(row.session, title, s.messages[row.session.id], s.permissions[row.session.id], LISTS.previewChars) : ''));
  const lastAt = row.activity ?? row.lastAt;
  // ticket 1757: a waiting or failed chat draws the action line under its title (see SessionRow).
  const wait = useNeedsYouWaiting(row.session?.id ?? '');
  const saidAbove = useSaidAbove(); // ticket 1903: Needs you at the top of the work column says it
  const actionLine = wait !== undefined && row.session !== undefined && !saidAbove;
  return (
    <li data-menu-open={menuOpen || undefined} data-quick-chat={row.project.id} className={cn('group relative flex items-start rounded-md', DROP_LINE)} {...target}>
      <Row variant="list" size="md" selected={active} trailingOnHover={false} trailingOverlay oneBox={actionLine} className="w-full"
        editor={renaming ? (
          <InlineEdit value={title} label="Rename chat" className="w-full" onDone={(next) => {
            setRenaming(false);
            if (next) void (row.session ? actions.renameSession(row.session.id, next) : actions.renameProject(row.project.id, next));
            requestAnimationFrame(() => dots.current?.focus());
          }} />
        ) : undefined} rootProps={{ 'data-menu-open': menuOpen || undefined, 'data-waiting-block': actionLine ? '' : undefined } as never}
        onClick={() => { if (!active) hintSwitch('chat'); onOpen(); }}
        title={title} titleFull={[row.session?.titleFull ?? title, rowWhenLine(lastAt, now, stands)].join(' \u00b7 ')}
        // ticket 1756: the agent mark first in a fixed slot, the state mark at the right.
        leading={row.session ? <AgentSlot session={row.session} on={cliOn} /> : <span aria-hidden data-mark-slot className="inline-block size-icon" />}
        // Design v5: the one state mark at the right at rest; the age takes its place on hover (the hover actions overlay it).
        meta={
          <span className="flex items-center justify-end gap-1.5">
            {secondary ? <span data-chat-secondary data-reveal-in className="min-w-0 max-w-32 truncate">{secondary}</span> : null}
            {/* ticket 1757: the same two right columns as every row: the one quiet mark in R2, the time in R1 (the menu takes R1 on hover). */}
            <RowEnd r1Replaced dropEmptyR2
              r2={rowMark && !(actionLine && (rowMark === 'needs' || rowMark === 'failed')) ? <RowMark kind={rowMark} label={g.label} {...(limitTip ? { title: `${STATUS_HINTS[g.kind]} \u00b7 ${limitTip}` } : reason ? { title: SIDEBAR_COLUMN.nextUp.reason[reason] } : {})} /> : null}
              r1={ageOn ? <RestAge at={lastAt} now={now} /> : null} />
          </span>
        }
        controlProps={{
          className: cn(ROW_SHELF, row.session && LEADING, 'gap-0 [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-body]>.flex-1]:min-w-[min(3.5rem,35%)] [&_[data-row-title]]:text-sidebar-muted-foreground', (active || rowMark !== null) && '[&_[data-row-title]]:text-sidebar-foreground'),
          onDoubleClick: () => setRenaming(true),
          ...pressToDrag,
          onDragStart: (e: DragEvent<HTMLElement>) => { e.dataTransfer.setData(PROJECT_MIME, row.project.id); e.dataTransfer.effectAllowed = 'move'; dragSlop.begin(e); if (reorder) reorderDrag.start(reorder.list, row.project.id); preload().drag.start(row.project.id); },
          onDrag: (e: DragEvent<HTMLElement>) => dragSlop.note(e),
          onDragEnd: (e: DragEvent<HTMLElement>) => { disarmDrag(e); reorderDrag.end(); preload().drag.end(); dragEndAsClick(e); },
          onContextMenu: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); setMenuOpen(true); },
          onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } },
        }}
        trailing={
        <RowActions inRow label="Chat actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots}
        entries={() => {
          const order = reorder ? moveEntries(reorder.visible, row.project.id, (to) => move(row.project.id, to)) : [];
          // ticket 529: a chat with no project gets the chat menu (the one chat-actions builder), never the project menu (Archive project, Discard sandbox).
          if (row.session) {
            const session = row.session;
            const st = store.getState();
            return sessionRowEntries({ store, actions, makeOps, session, inFront: active && st.activeSessionByProject[row.project.id] === session.id, rename: () => setRenaming(true), openColumn: null, order,
              extra: isSandbox(row.project) ? [{ kind: 'item', id: 'keep', label: GLOSSARY.moveToProject, description: 'Move its folder where you choose; chats come along', icon: FolderInput, onSelect: () => void actions.keepProject(row.project.id) }] : [] });
          }
          return placeMenu(row.project, actions, { rename: () => setRenaming(true), ...(order.length > 0 ? { move: order } : {}), openIn, places: placeTargets(store.getState(), row.project.id) });
        }} />
        }
      >
        {actionLine && wait ? <ActionLine wait={wait} nested={false} /> : null}
      </Row>
      {handoff.dialog}
    </li>
  );
}

/** ticket 1757: the Chats shelf's ⋯ menu (R1 on hover): the All chats page and how the lists are sorted (the same choice as the Projects shelf's menu: one per window). */
function ChatsMenu({ open, onOpenChange, hint }: { open: boolean; onOpenChange: (v: boolean) => void; hint: string }) {
  const actions = useActions();
  const fallback = usePrefs((p) => p.chatOrder);
  const chatSort = useIdx((s) => chatSortChoice(s.nav, fallback));
  const entries = (): MenuEntry[] => [
    { kind: 'item', id: 'all-chats', label: SIDEBAR_COLUMN.copy.all, description: hint, icon: List, keys: keysFor('chats.go'), onSelect: () => actions.openAllChats(null, undefined, { noProject: true }) },
    { kind: 'separator', id: 'sep-sort' },
    { kind: 'item', id: 'chat-sort-created', label: CHAT_LIST.copy.sortCreated, icon: ListStart, checked: chatSort === 'created', onSelect: () => actions.setNav({ chatSort: 'created' }) },
    { kind: 'item', id: 'chat-sort-recent', label: CHAT_LIST.copy.sortRecent, icon: Clock, checked: chatSort === 'recent', onSelect: () => actions.setNav({ chatSort: 'recent' }) },
  ];
  return (
    <DropdownMenu label={SIDEBAR_COLUMN.copy.chatsOptions} align="end" open={open} onOpenChange={onOpenChange} entries={open ? entries() : []}
      trigger={(p) => <IconButton {...p} label={SIDEBAR_COLUMN.copy.chatsOptions} size="xs" variant="quiet" data-testid="chats-head-menu"><Ellipsis /></IconButton>} />
  );
}


/**
 * ticket 66: the sidebar's Quick chats (chats with no project), newest first, under the projects. Collapsed by default;
 * open, it shows the last `RENDERER.nav.quickChatsVisible` until "Show all". A quick chat waiting on you is always
 * listed, collapsed or not, and counted on the header. Open/closed and "Show all" persist per window.
 */
export function ChatsList({ labelled = false, fill = false, section = false }: { /** ticket 1580: the list owns the column, scrolls in it and loads `CHAT_LIST.chatsSide.pageSize` more rows as the end nears (Projects folded or hidden). */ fill?: boolean; /** ticket 1563: the Chats section of the one sidebar column: a folding header (name, count, All), the newest `Chats shown under Chats` while Projects is open beside it. */ section?: boolean; /** Design v5: the "Recents" list: always open, under its own label, ending in the "All chats · N" row (no fold, no Show more, no Earlier). */ labelled?: boolean } = {}) {
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const hidden = useIdx((s) => s.pendingArchive);
  const activeId = useIdx((s) => s.activeProjectId);
  const storedOpen = useIdx((s) => s.nav.quickOpen);
  const sectionOpen = useSectionOpen('chats');
  const open = section ? sectionOpen.open : labelled || storedOpen;
  const waitingAll = useWaitingChats();
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  // Chats outside this window's strip were never loaded: one cross-project list (shared with Home).
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  const fallback = usePrefs((p) => p.chatOrder);
  const sort = useIdx((s) => effectiveChatSort(s.nav, 'quick', fallback));
  const set = useIdx((s) => s.nav.order.chats.quick);
  // ticket 1650: the list follows the chosen sort; only a pinned chat keeps a hand-set place (Pin is the only hand control). A move shows at once.
  const manual = set;
  const manualKey = `${sort}:${manual ? manual.join('\n') : ''}`;
  const { cap: perProjectCap, chatsShown } = useChatListLimits();
  // ticket 1580: on the Chats side the per-project number does not apply: first page, then a page more each time the end of the list nears the edge.
  const [pages, setPages] = useState(0);
  const cap = fill ? CHAT_LIST.chatsSide.firstPage + pages * CHAT_LIST.chatsSide.pageSize : section ? chatsShown : perProjectCap;
  const [extra, setExtra] = useState(0);
  const [olderOpen, setOlderOpen] = useState(false);
  const parkedIds = usePrefs((p) => p.parked);
  const snoozeIds = useIdx((s) => s.snoozes);
  // ticket 298: the quick chats you moved come first (Manual), then the rest. ticket 617: newest-created first (Recent = newest activity, opt-in).
  const hideRev = useTryHideRev();
  const above = useListedAbove();
  const sectioned = useSectionIndex();
  // ticket 1571: an idle chat (nothing exempting it) is left out of the short lists; the scrolling Chats column (`fill`) lists them all, that is where you browse.
  const idleSystem = useIdleSystem(now);
  const rows = useMemo(() => {
    const byActivity = sidebarChats({ projects, sessions, pendingArchive: hidden });
    const all = sort === 'recent' ? byActivity : [...byActivity].sort((a, b) => b.project.createdAt - a.project.createdAt || a.project.id.localeCompare(b.project.id));
    const by = new Map(all.map((r) => [r.project.id, r]));
    const pinnedIds = new Set(all.filter((r) => r.project.pinned).map((r) => r.project.id));
    const ordered = applyManualOrder(all.map((r) => r.project.id), manual?.filter((id) => pinnedIds.has(id))).flatMap((id) => { const r = by.get(id); return r ? [r] : []; });
    // ticket 1728: a pinned chat with no project is first in Chats (its pin mark shows on the row); the rest keep the sort.
    const pin = (r: ChatRow) => r.project.pinned || r.session?.pinned === true;
    // ticket 1923: not the ones standing above; a chat moved into your own section is listed there only.
    const elsewhere = (r: ChatRow) => r.session !== undefined && (above.has(r.session.id) || sectioned.has(r.session.id));
    return [...ordered.filter(pin), ...ordered.filter((r) => !pin(r))].filter((r) => !elsewhere(r));
  }, [projects, sessions, hidden, manualKey, sort, hideRev, above, sectioned]); // eslint-disable-line react-hooks/exhaustive-deps -- `manualKey` is `manual` by value
  // ticket 410: "waiting" is the one selector's list (`store/needsYou.ts`), the same chats the Needs you rail lists.
  const urgent = useMemo(() => new Set(waitingAll.map((w) => w.projectId)), [waitingAll]);
  const waiting = rows.filter((r) => urgent.has(r.project.id)).length;
  const byProject = useAttentionByProject();
  // ticket 76 / 563 / ticket 617: the newest-created up to the cap (See more adds a page); the one in front, working and waiting ones always listed (and
  // kept for the window's life); parked chats are one "N parked" row; the rest is "View all". No row ever moves. (ticket 110: a pinned quick chat is a sandbox project.)
  const { wanted, moreCount, older, snoozedRows, idleCount } = useMemo(() => {
    // Design v5: a chat that waits on you stays in this list and wears the amber dot.
    const calls = (r: ChatRow) => r.session?.status === 'working';
    const keep = keepIds('quick', rows.flatMap((r) => (calls(r) || r.project.id === activeId || urgent.has(r.project.id) ? [r.project.id] : [])));
    // ticket 1580: working, waiting on you, pinned (a sandbox pin) or in front chats are always listed; the newest fill the list up to the cap.
    const must = (r: ChatRow) => calls(r) || r.session?.pinned === true || r.project.id === activeId || urgent.has(r.project.id) || keep.has(r.project.id);
    // ticket 698: a snoozed chat folds into its own row unless it waits on the person (`urgent`); a working one still folds.
    const isSnoozed = (r: ChatRow) => r.session !== undefined && snoozeIds[r.session.id] !== undefined && !urgent.has(r.project.id);
    const isParked = (r: ChatRow) => r.session !== undefined && parkedIds[r.session.id] !== undefined && !calls(r) && !isSnoozed(r);
    const snoozedRows = rows.filter(isSnoozed);
    // ticket 1686: `keep` (listed earlier in this window) never exempts a chat from the idle rule; it only lifts the cap.
    const mustNow = (r: ChatRow) => calls(r) || r.project.id === activeId || urgent.has(r.project.id);
    const isIdle = (r: ChatRow) => !fill && r.session !== undefined && !r.project.pinned && !r.session.pinned && !mustNow(r) && idleSystem.isIdle(r.session, 'quick');
    // ticket 1571: a chat with a live helper or background job, or an unsent draft, is listed even past the number.
    const isLive = (r: ChatRow) => r.session !== undefined && idleSystem.isLive(r.session, 'quick');
    const idleRows = rows.filter((r) => !isParked(r) && !isSnoozed(r) && isIdle(r));
    const idleIds = new Set(idleRows.map((r) => r.project.id));
    const listed = rows.filter((r) => !isParked(r) && !isSnoozed(r) && !idleIds.has(r.project.id));
    const olderRows = rows.filter(isParked);
    if (!open) return { wanted: rows.filter((r) => calls(r) || r.project.id === activeId || urgent.has(r.project.id)).map((r) => r.project.id), moreCount: 0, older: [] as ChatRow[], snoozedRows: [] as ChatRow[], idleCount: 0 };
    // ticket 1563: the Chats section lists the newest `cap` by the configured sort, plus any that work, wait on you or are in front (they do not use up the number).
    let room = Math.max(0, cap + extra - listed.filter(must).length);
    const ids = section && !fill ? listed.filter((r, i) => must(r) || i < cap + extra || isLive(r)).map((r) => r.project.id) : listed.filter((r) => must(r) || room-- > 0 || isLive(r)).map((r) => r.project.id);
    return { wanted: ids, moreCount: listed.length - ids.length, older: olderRows, snoozedRows, idleCount: idleRows.length };
  }, [rows, urgent, activeId, open, cap, extra, parkedIds, snoozeIds, section, fill, idleSystem]);
  // ticket 617: parking or bringing back is a deliberate move: it shows at once, in place.
  const order = useStableOrder(wanted, `${manualKey}|${older.map((r) => r.project.id).join('\n')}|${section && !fill ? chatsShown : ''}`, { newOnTop: true });
  const byId = useMemo(() => new Map(rows.map((r) => [r.project.id, r])), [rows]);
  const shown = order.flatMap((id) => { const r = byId.get(id); return r ? [r] : []; });
  const quickGroup: RowReorder = { list: reorderKeys.quick, visible: shown.filter((r) => r.project.pinned).map((r) => r.project.id) };
  // ticket 653: a re-sort slides the rows into place.
  const listRef = useRef<HTMLUListElement | null>(null);
  useRowFlip(listRef, shown.map((r) => r.project.id).join('\n'), 'quickChat');
  const titleCount = useMemo(() => { const m = new Map<string, number>(); for (const r of rows) { const t = chatTitle(r); m.set(t, (m.get(t) ?? 0) + 1); } return m; }, [rows]);
  const total = useMemo(() => Object.values(sessions).filter((x) => !x.archived && x.kind !== 'shell' && !isTryLane(x.id)).length, [sessions, hideRev]);
  const allCount = useAllChatsCount(null, true);
  const endRef = useRef<HTMLLIElement | null>(null);
  const moreRows = fill && moreCount > 0 && open;
  // ticket 1580: the sentinel row at the end of the loaded rows asks for the next page when it nears the visible edge (watched again after every page).
  useEffect(() => {
    const el = endRef.current;
    if (!moreRows || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setPages((n) => n + 1); }, { rootMargin: CHAT_LIST.chatsSide.rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [moreRows, shown.length]);
  if (section) {
    if (rows.length === 0 && total === 0) return null;
    return (
      <SectionFold id="chats" icon={<MessageSquare />} label={SIDEBAR_COLUMN.chats} count={allCount > 0 ? allCount : rows.length} needs={waiting} open={open} onOpenChange={sectionOpen.set} testId="recents-head"
        // ticket 1757: the ⋯ menu (All chats page, the chat sort) in R1. ticket 1899: no New chat here, the row at the top of the sidebar starts the same chat.
        menu={(m) => <ChatsMenu open={m.open} onOpenChange={m.setOpen} hint={idleCount > 0 ? `${SIDEBAR_COLUMN.copy.allHint} \u00b7 ${CHAT_LIST.copy.idleCount(idleCount)}` : SIDEBAR_COLUMN.copy.allHint} />}>
        <div className="relative">
          <IndentGuide shelf />
          <ul ref={listRef} aria-label={SIDEBAR_COLUMN.chats} className="flex flex-col gap-0">
            {shown.map((row) => (
              <ChatRowView key={row.project.id} row={row} now={now} active={row.project.id === activeId} duplicate={(titleCount.get(chatTitle(row)) ?? 0) > 1} reorder={row.project.pinned ? quickGroup : undefined}
                onOpen={() => void actions.openChat(row.project.id, row.session?.id)} />
            ))}
            {moreRows ? <li ref={endRef} aria-hidden data-chats-more-sentinel className="h-px" /> : null}
          </ul>
          {/* ticket 1757: the line after the list only when chats are hidden ("N more chats"). */}
          <AllChatsLine projectId={null} noProject idle={idleCount} listed={shown.length + older.length + snoozedRows.length} />
        </div>
      </SectionFold>
    );
  }
  if (labelled) {
    if (shown.length === 0 && total === 0) return null;
    return (
      <section aria-label={ALL_CHATS.copy.recentsGroup} data-sidebar-section="quick-chats" className="flex flex-col">
        {shown.length > 0 ? (
          <SectionHead label={ALL_CHATS.copy.recentsGroup} testId="recents-head" sticky={fill}
            actions={fill && allCount > 0 ? (
              <Button size="xs" variant="quiet" data-testid="chats-head-all-chats" onClick={() => actions.openAllChats(null, undefined, { noProject: true })}>{ALL_CHATS.copy.allChatsRow(allCount)}</Button>
            ) : null} />
        ) : <div aria-hidden className="mt-3" />}
        <ul ref={listRef} aria-label={ALL_CHATS.copy.recentsGroup} className="flex flex-col gap-0">
          {shown.map((row) => (
            <ChatRowView key={row.project.id} row={row} now={now} active={row.project.id === activeId} duplicate={(titleCount.get(chatTitle(row)) ?? 0) > 1} reorder={row.project.pinned ? quickGroup : undefined}
              onOpen={() => void actions.openChat(row.project.id, row.session?.id)} />
          ))}
          {moreRows ? <li ref={endRef} aria-hidden data-chats-more-sentinel className="h-px" /> : null}
        </ul>
        {/* ticket 1580: the one plain line after the newest few: every chat, the ones started outside the app included when known. */}
        <AllChatsLine projectId={null} noProject idle={idleCount} listed={shown.length + older.length + snoozedRows.length} />
      </section>
    );
  }
  return (
    <section aria-label={GLOSSARY.chats} className="flex flex-col gap-0.5">
      <Fold memory={{ value: open, set: (v) => actions.setNav({ quickOpen: v }) }} defaultOpen={false} data-sidebar-section="quick-chats"
        headerClassName={SECTION_HEAD} panelClassName="flex flex-col gap-px"
        label={<>
          <SectionLabel label={GLOSSARY.chats} count={rows.length} />
          {/* ticket 879: no "N waiting" badge: a waiting chat keeps its row (and its dot) while the fold is closed, and the Needs you list counts it. */}
          {/* ticket 652: folded, an unread reply in one of these chats shows the new-reply dot. */}
          {open || waiting > 0 ? null : <RollupDot rollup={rollupFor(byProject, rows.map((r) => r.project.id))} />}
        </>}>
        {rows.length === 0 ? (
          <p className={cn(LABEL_PAD_SHELF, 'py-1 pr-2 text-xs text-sidebar-muted-foreground')}>{CHAT_LIST.noProjectHelp}</p>
        ) : null}
        {shown.length > 0 ? (
          <ul ref={listRef} aria-label={GLOSSARY.chats} className="flex flex-col gap-px">
            {shown.map((row) => (
              <ChatRowView key={row.project.id} row={row} now={now} active={row.project.id === activeId} duplicate={(titleCount.get(chatTitle(row)) ?? 0) > 1} reorder={row.project.pinned ? quickGroup : undefined}
                onOpen={() => void actions.openChat(row.project.id, row.session?.id)} />
            ))}
          </ul>
        ) : null}
        {open ? (
          <ChatListTail projectId={null} listed={shown.length} total={rows.length} moreCount={moreCount} older={older} extra={extra} setExtra={setExtra} olderOpen={olderOpen} setOlderOpen={setOlderOpen} cap={cap} idle={idleCount} snoozed={snoozedRows} snoozedId={(r) => r.session?.id ?? r.project.id}
            renderRow={(row) => <ul key={row.project.id} aria-label={GLOSSARY.chats} className="flex flex-col gap-px">
              <ChatRowView row={row} now={now} active={row.project.id === activeId} duplicate={(titleCount.get(chatTitle(row)) ?? 0) > 1} onOpen={() => void actions.openChat(row.project.id, row.session?.id)} />
            </ul>} />
        ) : rows.length > shown.length ? <ShowAllChats projectId={null} total={rows.length - shown.length} onExpand={() => { actions.setNav({ quickOpen: true }); setExtra(extra + CHAT_LIST.pageSize); }} /> : null}
      </Fold>
      {/* A quick chat waiting on you stays listed while the fold is closed. */}
      {!open && shown.length > 0 ? (
        <ul aria-label={GLOSSARY.chats} className="flex flex-col gap-px">
          {shown.map((row) => (
            <ChatRowView key={row.project.id} row={row} now={now} active={row.project.id === activeId} duplicate={(titleCount.get(chatTitle(row)) ?? 0) > 1} reorder={row.project.pinned ? quickGroup : undefined}
              onOpen={() => void actions.openChat(row.project.id, row.session?.id)} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
