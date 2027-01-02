import { RulesDialog, useChatRules } from './RulesDisclosure';
import { steadyWhileOpen } from './steadyEntries';
import { TerminalConversationsDialog, useTerminalConversations } from './TerminalConversations';
import { isAntigravityAgent } from '../store/profiles';
import { PanelToggles } from '../shell/PanelToggles';
import { useAppEntries } from '../shell/TopBar';
import { useShell } from '../shell/AppShell';
import { AGENT_CHOICE_LABEL, GLOSSARY, CHAT_IDENTITY, CHAT_MEMORY, CHAT_MENU, CHAT_SETTINGS, CHAT_TERMINAL, CLI_CHIP, CLI_FEATURES, DETAIL_LEVEL, DETAILS, GEMINI, GEMINI_CLI, keysFor, GROUPS, LAYOUT, MCP, SESSION_COPY, RENDERER, START_OVER, TASKS_CHIP, TOP_BAR, HEADER_TITLE, CHAT_ID_CARD, CHAT_LINK, chatReferenceText, TURN, WORKING_RULES, KEEP_AWAKE, TERMINAL_CONVERSATION, WORDS } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { useElementWidth } from '../lib/useElementWidth';
import { formatShortcut } from '../lib/format';
import { Archive, ArrowDownToLine, BookOpen, Coffee, ChevronLeft, ChevronRight, ExternalLink, GitBranch, MessageSquare, NotebookPen, Server, GitPullRequest, ListChecks, Copy, ChevronsDownUp, Ellipsis, Gauge, GitFork, Layers, LayoutGrid, MoveHorizontal, Pencil, PictureInPicture2, Pin, PinOff, Plug, PowerOff, RotateCcw, ScrollText, Search, Smartphone, SquareTerminal, Trash2, X } from 'lucide-react';
import { type KeyboardEvent, memo, useEffect, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { runShortcut, useShortcuts } from '../keys/shortcuts';
import { useHeaderSlot } from '../shell/headerSlot';
import { copyText } from '../lib/clipboard';
import { CopyChatRef } from './CopyChatRef';
import { cn } from '../lib/cn';
import { useShallow } from 'zustand/react/shallow';
import type { Message, Session } from '../host/rpc';
import { useAccountCapabilities } from '../accounts/capabilities';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { IdxState } from '../store/store';
import { ChatIdCard } from './ChatIdCard';
import { fullHistory } from '../store/hydrate';
import { headerChatTitle } from '../sidebar/displayedTitle';
import { hasPlaceholderName, isQuickChat, projectLabel, sessionLabel } from '../store/selectors';
import { useChatFocused, useChatScope, useChatSessionId } from '../store/chatScope';
import { useSessionActions } from '../store/sessionActions';
import type { ChatSurface } from '../theme/prefs';
import { useChatAwake } from './chatAwake';
import { useChatTerminalTab } from './ChatTerminal';
import { terminalCopyEntries, useOptionalTerminalRegistry } from '../terminal';
import { assistantName, copySessionMarkdown, sessionCopyEntries, useSessionCopyPrefs } from './copySession';
import { buildChatActions, chatFacts } from './chatActions';
import { useChatActionOps } from './useChatActionOps';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { Segmented } from '../ui/Segmented';
import { useOpenInEntries } from '../lib/editor';
import { useChatLinks } from './LinkChips';
import { shipMenuEntries } from '../ship/shipMenu';
import { useBranchBadge, useConflictPrompt, usePutConflictPrompt } from './branchBadge';
import { useRemoveCopy } from './WorktreeDialogs';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { InlineEdit } from '../ui/InlineEdit';
import { BetaMark, Button, Dialog, DropdownMenu, IconButton, type MenuEntry, Tooltip, Truncate } from '../ui';
import { detailsMemory } from '../details/detailsMemory';
import { McpServers } from '../settings/McpServers';
import { ChatSettingsChip } from '../composer/ChatSettings';
import { lastAnswerMarkdown, transcriptMarkdown } from './transcriptMarkdown';
import { hasCost, latestUsage, modelsUsed, useMetered } from './usage';
import { quietModelName } from '../composer/models';
import { formatTokens, formatUsd } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { canHandOff, resumeCommand } from '../lib/resumeCommand';
import { chatClockLabel, measuredTitle } from '@idx/protocol/measured';
import { useKeepAwake } from '../shell/KeepAwakeNote';
import { chatTerminalToggle } from './chatTerminalToggle';
import { TurnTag } from './TurnTag';
import { JobsChip } from './JobsChip';
import { LinkedChatsChip } from './LinkedChats';
import { lastSummaryId, readMeasured } from './MeasuredChip';
import { startFreshWithNotes } from './RecapCard';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { limitTextTone } from '../ui';
import { HeaderBranch } from '../composer/ContextStrip';
import { useHostUi } from '../host/hostSession';
import { useLimitChip } from '../usage/useLimitChip';
import { useModelLabel } from '../composer/switcher/ModelSwitcher';
import { chatCli as agentOf } from '../store/profiles';
import { HistoryButtons } from './HistoryButtons';
import { isBlocker } from '../store/turn';
import { useTurn } from '../store/useTurn';
import { useNow } from '../lib/useNow';
import { useOpenInTerminalConfirm } from './OpenInTerminalConfirm';
import { preload } from '../host/preload';
import { openLink } from '../links/openLink';
import type { PhoneState } from '../host/rpc';

import { ContextMeter, RunningTray } from './ChatStatus';
import { chatCli, featureState, standardEntry } from './cliFeatures';
import { buildChatMenu, buildFullChatMenu, type ChatMenuExtras } from './chatMenu';
import { openChatPalette } from './paletteChat';
import { usePanelMenu } from '../shell/PanelToggles';
import { arrangeRows } from '../app/arrangeRows';
import { headerGrip } from '../app/chatHeaderGrip';
import { chatChecklist } from './checklist';
import { setChecksOpen } from '../ship/shipStore';
import { useChatWidthEntries } from './ChatWidthMenu';
import { useDetailLevelEntries } from './DetailLevelMenu';
import { chatTasks, latestContext } from './timeline';
import { useLab } from '../store/labs';
import { showMemoryView } from '../details/memoryShown';
import { useChatAttention } from '../store/attention';
import { StateBar, StatePill } from '../ui/StatusGlyph';
import { stateOf } from '../ui/attentionVisual';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useMasterCrumb, useMasterOn } from '../master/useMaster';
import { mayMoveFocus, moveFocus } from '../ui/focusPolicy';
import { useResync } from '../store/resync';

/** ticket 1570: a hover line plus its key, when the action has one. */
const withKey = (text: string, keys: string | undefined): string => (keys ? `${text} (${formatShortcut(keys)})` : text);

const chip = 'inline-flex min-h-control-xs min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground [&_svg]:size-icon-sm [&_svg]:shrink-0';

/** ticket 217: ✕ on a column's header: closes the column, not the chat (it keeps running and stays in the sidebar; ⌘⇧T brings it back). */
function CloseColumn({ column, className }: { column: number; className?: string | undefined }) {
  const actions = useActions();
  return (
    <Tooltip label={WORDS.mac.closeColumn} keys={keysFor('close.focused')} side="bottom">
      <IconButton label={WORDS.mac.closeColumn} size="xs" variant="quiet" className={className} onClick={() => actions.closeColumn(column)}><X /></IconButton>
    </Tooltip>
  );
}

/**
 * The slim row at the top of the chat column (decision D2 pending; Settings ▸ General can hide it):
 * project / title (click to rename), the session's cost so far, and the session menu (⋯, also on the title's chevron).
 * The model, account and mode live only in the composer (ticket 58, 230: each fact is shown once). The project is the tab
 * above (ticket 230), so the title stands alone; a popped-out chat window has no tab strip and keeps `project / title`.
 */
type HeaderFields = Pick<Session, 'id' | 'projectId' | 'title' | 'titleSource' | 'smart' | 'preview' | 'labels' | 'titleFull' | 'providerSessionId' | 'pinned' | 'kind' | 'status' | 'profileId' | 'model' | 'permissionMode' | 'role' | 'masterScope' | 'masterName'> & { handedOff: boolean };
function headerFields(s: Session | undefined): HeaderFields | undefined {
  return s && { id: s.id, projectId: s.projectId, title: s.title, titleSource: s.titleSource, smart: s.smart, preview: s.preview, labels: s.labels, titleFull: s.titleFull, providerSessionId: s.providerSessionId, pinned: s.pinned, kind: s.kind, status: s.status, profileId: s.profileId, model: s.model, permissionMode: s.permissionMode, role: s.role, masterScope: s.masterScope, masterName: s.masterName, handedOff: s.handoff !== undefined };
}

/** ticket 1160: while this header draws into the top bar it tells the bar so, and the bar drops its own page title and menu. */
function SlotClaim() {
  useLayoutEffect(() => {
    useHeaderSlot.getState().setClaimed(true);
    return () => useHeaderSlot.getState().setClaimed(false);
  }, []);
  return null;
}

/**
 * The turn tag owns the age clock, so a tick does not re-measure the title. It draws only what has no other home: Not sure for a terminal chat
 * that reports nothing, and the person's own come-back flag.
 */
function HeaderTurn({ sessionId, hidden, className, compact }: { sessionId: string | null; hidden: boolean; className?: string | undefined; compact: boolean }) {
  const now = useNow(hidden ? 0 : RENDERER.ageTickMs);
  const turn = useTurn(sessionId, now);
  return hidden ? null : <TurnTag info={turn} variant="header" now={now} className={className} compact={compact} />;
}

/** A terminal or Antigravity chat has no message box, so near a plan limit its model word stands here, amber, with what is left in its hover. */
function NearLimitWord({ sessionId }: { sessionId: string }) {
  const profiles = useIdx((s) => s.profiles);
  const session = useIdx((s) => s.sessions[sessionId]);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const limit = useLimitChip(agentOf(profiles, session, draftProfileId).profile, session?.model ?? null);
  return limit && (limit.low || limit.reached) ? <NearLimitName hover={limit.hover} reached={limit.reached} words={limit.words} /> : null;
}

function NearLimitName({ hover, reached, words }: { hover: string; reached: boolean; words: string }) {
  const name = useModelLabel();
  const label = name === COMPOSER_PICKERS.copy.modelUnreadWord ? words : `${name} · ${words}`;
  return (
    <Tooltip label={hover}>
      <span tabIndex={0} data-testid="header-near-limit" aria-label={`${label}. ${hover}`} className={cn('focus-ring shrink-0 rounded-sm px-1 type-meta', limitTextTone(reached ? 'reached' : 'near'))}>{label}</span>
    </Tooltip>
  );
}

/**
 * `embedded` (ticket 58): a popped-out chat window puts this row INTO its slim title bar instead of showing the title
 * twice (bar + row). It is then always shown (the window has no other title), borderless, and its controls opt out
 * of the window drag region.
 */
/** Done/total of the agent's checklist, computed once per message list (the selector runs on every store change). */
const checklistCounts = new WeakMap<readonly Message[], string>();
function checklistCount(messages: readonly Message[]): string {
  let v = checklistCounts.get(messages);
  if (v === undefined) { const c = chatChecklist(messages); v = `${c.done}/${c.items.length}`; checklistCounts.set(messages, v); }
  return v;
}

export const SessionHeader = memo(function SessionHeader({ embedded = false }: { embedded?: boolean } = {}) {
  const scope = useChatScope();
  // ticket 217: in chat columns the header says which chat each column is, so it is always shown there.
  const multi = (scope?.columns ?? 1) > 1;
  // ticket 1160: a single chat column draws its header into the top bar's slot (one 44 px row). Columns, pop-out windows and a test
  // with no bar keep the row where it was.
  const slotEl = useHeaderSlot((s) => s.el);
  const navEl = useHeaderSlot((s) => s.navEl);
  const moreEl = useHeaderSlot((s) => s.moreEl);
  const trailEl = useHeaderSlot((s) => s.trailEl);
  const inBar = !embedded && !multi && slotEl !== null;
  const sessionId = useChatSessionId();
  const headerNow = useNow(RENDERER.ageTickMs);
  const turn = useTurn(sessionId, headerNow);
  const focused = useChatFocused();
  const attention = useChatAttention(sessionId ?? '');
  const cardOpenHere = useIdx((s) => (sessionId ? (s.permissions[sessionId]?.length ?? 0) > 0 : false));
  // Only the fields this row shows: a session's lastEventAt/updatedAt change on every message, and a
  // re-render per message would re-measure the truncated title (a forced layout) for nothing.
  const session = useIdx(useShallow((s: IdxState) => headerFields(sessionId ? s.sessions[sessionId] : undefined)));
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
  // ticket 1587: a Team Lead or CEO chat is titled by its role (or the person's own name); a Worker it started shows the crumb "Team Lead › <work item>" and a way back.
  const masterOn = useMasterOn();
  const isMaster = masterOn && session?.role === 'master';
  const crumb = useMasterCrumb(sessionId, session?.projectId ?? null);
  // The chat memory record (Labs): the chat menu opens it in Details, also in a chat with nothing opened there.
  const memoryRecord = useLab(CHAT_MEMORY.labId).allows({ projectId: session?.projectId ?? null });
  const usage = useIdx((s) => latestUsage(sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const metered = useMetered(sessionId);
  const links = useChatLinks(sessionId); // ticket 726 / 627: ticket chip + PR with its checks (Labs, Off reads nothing)
  const store = useIdxStore();
  const client = useClient();
  const actions = useActions();
  const sa = useSessionActions();
  const openIn = useOpenInEntries();
  const inViewWindow = useIdx((s) => s.windowKind === 'view');
  const [editing, setEditingNow] = useState(false);
  // ticket 1183 (UX-25): rename hands focus back to what had it (the message box, a menu's trigger), never to the page body.
  const beforeEdit = useRef<HTMLElement | null>(null);
  // ticket 1708: a click on the title opens the chat ID card; a double click or the card's Rename row (or the shortcut) renames.
  const [cardOpen, setCardOpen] = useState(false);
  const titleRef = useRef<HTMLButtonElement>(null);
  const setEditing = (on: boolean) => {
    if (on) beforeEdit.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditingNow(on);
    if (!on) {
      const el = beforeEdit.current;
      beforeEdit.current = null;
      requestAnimationFrame(() => { if (!mayMoveFocus()) return; if (el && el.isConnected && el !== document.body) moveFocus(el, undefined, {}); else actions.focusComposer(); });
    }
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const menuAsOpened = useRef<readonly MenuEntry[] | null>(null);
  // ticket 1977: the repair entry shows only when the host says it can help.
  const terminalFound = useTerminalConversations(sessionId ?? '', menuOpen && session?.kind === 'claude');
  const [findOpen, setFindOpen] = useState(false);
  const panelMenu = usePanelMenu(); // ticket 1600: the Panels group of the one ... menu
  // ticket 201: the chat's MCP servers (state, Reconnect, Turn on / off) in a small dialog.
  const [mcpOpen, setMcpOpen] = useState(false);
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff); // ticket 529
  const live = useIdx((s) => (sessionId ? s.live[sessionId] === true : false));
  const nothingSaid = useIdx((s) => (sessionId ? (s.messages[sessionId]?.length ?? 0) === 0 : false)); // ticket 375
  const widthEntries = useChatWidthEntries(); // ticket 231
  const detail = useDetailLevelEntries(sessionId, menuOpen); // ticket 247
  const phone = useIdx((s) => (sessionId ? s.phone[sessionId] : undefined));
  const chatAwake = useChatAwake(sessionId ?? null);
  // ticket 278: phone access needs a subscription login; on an account without one it is greyed with the reason (never hidden).
  const phoneCap = useAccountCapabilities(useIdx((s) => (sessionId ? s.sessions[sessionId]?.profileId : undefined))).view('phoneAccess');
  // ticket 115: Chat ↔ Terminal: the same conversation in the chat view or in the real `claude` CLI (one writer at a time).
  const chatTerm = useChatTerminalTab(session?.projectId ?? null, sessionId);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  // With chats in columns and the sidebar docked the window has no header row of its own: its menu rows are this column's (All actions).
  const appEntries = useAppEntries();
  const appHere = useShell().wide && sidebarOpen && multi && focused;
  const agyChat = useIsAntigravityChat(sessionId);
  // ticket 1335 (finding 7): any Antigravity account (terminal-only or its chat view).
  const agyAgent = useIdx((s) => { const sess = sessionId ? s.sessions[sessionId] : undefined; return sess !== undefined && isAntigravityAgent(s.profiles.find((p) => p.id === sess.profileId)); });
  const toggle = session ? chatTerminalToggle(session, { inViewWindow }) : ({ state: 'hidden' } as const);
  // A waiting chat keeps the terminal control in this slot, dimmed. Removing it made the icons jump.
  // Ticket 1750: only a live approval or question holds it. A failed chat never does: the terminal is where its real error can be read.
  const terminalHold = toggle.state === 'disabled' ? toggle.reason : isBlocker(turn) && turn?.cause !== 'error' ? turn?.text ?? CHAT_TERMINAL.copy.needsYou : null;
  const terminals = useOptionalTerminalRegistry();
  const copyTools = useSessionCopyPrefs((s) => s.tools);
  const startedId = session?.providerSessionId !== undefined ? sessionId : null;
  // ticket 63: a started chat's phone access as the host knows it now; 'phone' events keep it current afterwards.
  useEffect(() => {
    if (!startedId) return;
    let live = true;
    client.call('session.phoneState', { sessionId: startedId }).then((p) => {
      if (live && p && !store.getState().phone[startedId]) store.setState((s) => ({ phone: { ...s.phone, [startedId]: p } }));
    }, () => undefined);
    return () => { live = false; };
  }, [startedId, client, store]);
  // ticket 161: the element that opened the Chat menu (the title chevron); the ⋯ button anchors itself as the menu's trigger.
  const menuAnchor = useRef<HTMLElement | null>(null);
  // ticket 632 (H3): finished jobs have no header chip; "Background jobs…" in the chat menu opens the same list under the ⋯ button.
  const [jobsOpen, setJobsOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const moreRef = useRef<HTMLSpanElement>(null);
  // ticket 632 (H6): the working rules are a chat menu item (the header icon is gone); its dialog shows the text sent.
  const rules = useChatRules(sessionId || null);
  const [rulesOpen, setRulesOpen] = useState(false);
  // ⌘⇧E (shortcut table): rename lives where the title is, so it works while this row is shown.
  useShortcuts({
    'session.rename': () => { if (sessionId) setEditing(true); },
    // ticket 1207: ⌥⌘. shows this chat as its terminal (the same as ⋯ ▸ Show terminal; ⌘⇧. is the way back).
    'chat.showTerminal': () => { if (toggle.state === 'offered' && !chatTerm) switchSurface('terminal'); },
  }, focused);
  // ticket 218: a crowded header gives up its chips in order so the title keeps room.
  const rowRef = useRef<HTMLElement>(null);
  const rowRaw = useElementWidth(rowRef);
  // ticket 217: a column header also holds the close button and the Needs you badge: its chips give way sooner.
  const rowW = rowRaw === null ? null : rowRaw - (multi ? LAYOUT.columns.headerExtraPx : 0);
  // ticket 1771: in the top bar the room for the right group is the bar's own width (the slot row is only the name's room and grows when the
  // Worked text goes, so it cannot decide that); elsewhere the row is the whole header.
  const barRef = useMemo(() => ({ get current(): HTMLElement | null { return slotEl?.parentElement ?? null; } }), [slotEl]);
  const barW = useElementWidth(barRef);
  // ticket 1832: the linked and jobs chips keep their word unless the header itself is narrow. In the bar that is the bar's width (the slot row is only the name's room, so it read narrow at any window size).
  const factsCompact = inBar ? barW !== null && barW < LAYOUT.headerPhoneLabelMinWidth : rowW !== null && rowW < LAYOUT.headerPhoneLabelMinWidth;
  // ticket 2008: the room the title and branch really have. In the top bar (and a wrapping header) the row is theirs; in a column or
  // pop-out the right group (switch, menu, panel icons, close) is measured and taken off.
  const rightRef = useRef<HTMLDivElement>(null);
  const rightW = useElementWidth(rightRef);
  const titleRoom = rowRaw === null ? null : inBar || embedded ? rowRaw : rowRaw - (rightW ?? 0);
  const noTitleRoom = titleRoom !== null && titleRoom < TOP_BAR.titleRoom;
  const branch = useBranchBadge(sessionId || 'none');
  const machine = useHostUi((s) => (s.remote ? s.label : null));
  const conflictPrompt = useConflictPrompt(sessionId || 'none');
  const putConflictPrompt = usePutConflictPrompt(sessionId || 'none');
  // Ticket 1259: the header reads strings and counts from the messages, never the list itself, so a streamed text token does not redraw it.
  const checklistKey = useIdx((st) => checklistCount(sessionId ? st.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const checklist = useMemo(() => { const [done, total] = checklistKey.split('/').map(Number); return { done: done ?? 0, total: total ?? 0 }; }, [checklistKey]);
  // The one-row header no longer wears a Worked chip. The same total (this app's clock, steps, last turn) is a row of the … menu.
  const [measuredRow, setMeasuredRow] = useState<{ label: string; title: string } | null>(null);
  const awake = useKeepAwake();
  // ticket 1900: once per finished turn (the newest turn summary), like the Worked chip. Every row used to ask, and each answer reads the whole chat.
  const measuredKey = useIdx((st) => (sessionId ? lastSummaryId(st.messages[sessionId]) : ''));
  const sync = useResync('header-measured');
  useEffect(() => {
    if (!sessionId) { setMeasuredRow(null); return; }
    let live = true;
    readMeasured(client, sessionId, measuredKey).then((m) => {
      if (!live) return;
      if (!m || m.turns === 0) { setMeasuredRow(null); return; }
      setMeasuredRow({ label: chatClockLabel(m.ms, false), title: measuredTitle(m, undefined, { metered }) });
    }, () => { if (live) setMeasuredRow(null); });
    return () => { live = false; };
  }, [client, sessionId, measuredKey, metered, sync]);
  // The header and the selected row share one helper. A placeholder name is not replaced by the first message.
  const shownTitle = useIdx((st) => headerChatTitle(session ?? { title: '', pinned: false }, sessionId ? st.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  // Beside other chats the header is the chat's grip: drag it to place the chat, double-click its empty part to fill the view.
  const grip = multi && scope && !embedded ? headerGrip(sessionId, shownTitle || GLOSSARY.newChat, () => actions.toggleFillChat(scope.column)) : null;
  const arrangeEntries = (): MenuEntry[] => {
    if (!multi) return [];
    const { modes, moves, fill } = arrangeRows(store.getState(), actions, sessionId);
    const item = (r: (typeof modes)[number]): MenuEntry => ({ kind: 'item', id: r.id, label: r.label, onSelect: r.run });
    const rows = [modes, moves, fill].filter((g) => g.length > 0).flatMap((g, i): MenuEntry[] => [...(i > 0 ? [{ kind: 'separator' as const, id: `sep-arrange-${i}` }] : []), ...g.map(item)]);
    return rows.length > 0 ? [{ kind: 'item', id: 'arrange-chats', label: GROUPS.copy.arrange, icon: LayoutGrid, submenu: rows, onSelect: () => undefined }] : [];
  };
  // A draft column (a new chat nobody has sent into yet) still needs its close control.
  if (multi && !sessionId && !embedded) {
    return (
      <header aria-label="Chat" data-draft-column data-column-head {...grip} className={cn('flex h-sheet-header shrink-0 items-center gap-2 border-b border-separator pl-4 pr-2', focused && 'bg-hover')}>
        <span className="min-w-0 flex-1 truncate chat-title text-foreground">{GLOSSARY.newChat}</span>
        {/* The window has no header row of its own here, so its menu rows are this column's (a new chat has no chat menu to hold them). */}
        {appHere ? (
          <span className="inline-flex shrink-0">
            <DropdownMenu label="More" align="end" entries={menuOpen ? [...arrangeEntries(), ...appEntries()] : []} anchorRef={menuAnchor} open={menuOpen}
              onOpenChange={(o) => { if (o) void actions.refreshWindowLocks().catch(() => undefined); setMenuOpen(o); }}
              trigger={(p) => <IconButton {...p} label={TOP_BAR.copy.moreMenu} size="sm" variant="quiet"><Ellipsis /></IconButton>} />
          </span>
        ) : null}
        {scope ? <CloseColumn column={scope.column} /> : null}
      </header>
    );
  }
  if (!session || !sessionId) return null;

  const noDrag = embedded || inBar ? 'app-no-drag' : undefined;
  const Head = embedded || inBar ? 'div' : 'header';
  const started = session.providerSessionId !== undefined;
  const resume = resumeCommand(session);
  const phoneOn = phone?.status === 'on' || phone?.status === 'connecting';
  const title = sessionLabel(session);
  // Under the title: the project and the branch. A chat with no project has a sandbox named after its first prompt, so it names none.
  const place = project && !project.archived && !isQuickChat(project) ? project : undefined;
  const headerW = inBar ? barW : rowRaw;
  // A narrow sheet: the pill is its shape alone, the switch its two icons, and a long title takes the sub line's room.
  const narrow = headerW !== null && headerW < LAYOUT.headerCompactBelow;
  const hideSub = narrow && (multi || shownTitle.length > HEADER_TITLE.longChars);
  // ticket 2055: Run without asking is said once, in red on the message box's mode. Only a chat shown as its terminal has no box, so its header says it.
  const state = stateOf(attention, session.permissionMode === 'bypass' && (Boolean(chatTerm) || agyChat));
  // ticket 2047: said once. The working block and the open request card already say "Working" and "Needs you" in this chat, so the header does not.
  // A chat shown as its terminal has neither, and a failure and a new reply keep their mark.
  const saidBelow = !chatTerm && !agyChat && (state === 'working' || (state === 'needs' && cardOpenHere));
  const mark = saidBelow ? 'quiet' : state;
  // The view holds only the loaded pages; the copy fetches the rest so it is still the whole transcript.
  const copyTranscript = () => {
    void fullHistory(client, store, sessionId).then((messages) => copyText(transcriptMarkdown(title, messages, assistantName(store.getState(), sessionId)), 'Transcript'));
  };
  const copyAnswer = () => { const md = lastAnswerMarkdown(store.getState().messages[sessionId] ?? []); if (md) void copyText(md, 'Answer'); };
  const cli = chatCli(session.kind, agyChat);
  const terminalId = chatTerm?.id ?? (agyChat && sessionId ? `${GEMINI.terminalIdPrefix}${sessionId}` : null);
  // ticket 529: the common chat actions come from the one builder (chatActions.ts); this menu adds only its own: Start over, the
  // copy submenus, width, detail level, the Claude-only settings and the open-in targets.
  const contextEntry = (): MenuEntry => {
    const ctx = latestContext(store.getState().messages[sessionId] ?? EMPTY_MESSAGES);
    const support = cli ? featureState(cli, 'context') : null;
    const reason = support && !support.supported ? support.reason : !ctx || ctx.maxTokens === 0 ? CLI_FEATURES.contextWaiting : null;
    return { kind: 'item', id: 'context', label: CLI_FEATURES.contextMenu, icon: Gauge, disabled: reason !== null,
      description: reason ?? CHAT_SETTINGS.contextValue(Math.round(ctx!.percentage)), onSelect: () => setContextOpen(true) };
  };
  const buildEntries = (): MenuEntry[] => {
    const facts = chatFacts(store.getState(), sessionId, { inFront: true, resume });
    const acts = facts ? buildChatActions('header', facts, makeOps(sessionId, {
      rename: () => setEditing(true), copyAnswer, copyTranscript, copyMarkdown: () => { void copySessionMarkdown({ client, store, sessionId, title }, { kind: 'whole' }, copyTools); },
      copyId: () => { const ref = chatReferenceText(title, sessionId); if (ref) void copyText(ref, CHAT_LINK.copy.copiedWhat); }, ...(resume ? { copyResume: () => void copyText(resume, 'Resume command') } : {}),
    })) : [];
    // ticket 632 (menus audit ticket 635): the one chat menu (buildChatMenu), the same list the sidebar row shows; this header adds only its
    // own rows under Copy ▸ and More ▸. Chat width and Detail level sit under More (⌃⌘W, ⌘⌥L and ⌘K too); Fast mode and Output style
    // left this menu (the composer's Chat settings has them).
    const x: ChatMenuExtras = {
      inFront: true,
      surface: 'header',
      arrange: arrangeEntries(),
      ship: shipMenuEntries(sessionId, () => actions.openPanel('diff')),
      // ticket 2004: a way to search the chat that can be seen (also ⌘F). Not for a chat shown as its terminal, which has its own.
      find: !chatTerm && !agyChat && !nothingSaid ? [{ kind: 'item', id: 'find-in-chat', label: CHAT_MENU.find, icon: Search, keys: keysFor('transcript.find'), onSelect: () => { requestAnimationFrame(() => runShortcut('transcript.find')); } }] : [],
      notes: [
        { kind: 'item', id: 'start-fresh', label: CALM_SCREEN.copy.startFresh, icon: NotebookPen, disabled: nothingSaid, onSelect: () => void startFreshWithNotes(client, actions, store, sessionId) },
        ...(terminalFound?.offer ? [{ kind: 'item', id: 'find-terminal-conversation', label: TERMINAL_CONVERSATION.copy.menu, icon: SquareTerminal, onSelect: () => setFindOpen(true) } satisfies MenuEntry] : []),
      ],
      markdown: sessionCopyEntries({ client, store, sessionId, title }, agyChat, copyTools),
      // ticket 304: the terminal this chat is shown in (Terminal view, or Antigravity, which is only a terminal): its text, plain.
      copy: terminalId && terminals ? [{ kind: 'item', id: 'copy-terminal', label: 'Copy terminal output', icon: Copy, keys: keysFor('terminal.copyOutput'), submenu: terminalCopyEntries(terminals, terminalId), onSelect: () => undefined }] : [],
      more: [
        // ticket 1183 (R2A2): what used to be chips on the header row. Only the facts you can act on are rows: the pull request, its ticket, the branch name, a conflict, the agent's to-do list.
        ...(links.pr ? [{ kind: 'item', id: 'pull-request', label: `Pull request #${links.pr.number}`, icon: GitPullRequest, description: 'Checks and changes', onSelect: () => { setChecksOpen(sessionId, true); actions.openPanel('diff'); } } satisfies MenuEntry] : []),
        ...(links.ticket?.url ? [{ kind: 'item', id: 'ticket', label: `Open ${links.ticket.key}`, icon: ExternalLink, onSelect: () => openLink(links.ticket!.url!) } satisfies MenuEntry] : []),
        ...(branch ? [{ kind: 'item', id: 'copy-branch', label: 'Copy branch name', icon: GitBranch, description: branch.branch, onSelect: () => void copyText(branch.branch, 'Branch') } satisfies MenuEntry] : []),
        ...(conflictPrompt ? [{ kind: 'item', id: 'resolve-conflicts', label: WORKTREE_TASK.copy.resolveWith(session.kind in AGENT_CHOICE_LABEL ? AGENT_CHOICE_LABEL[session.kind as keyof typeof AGENT_CHOICE_LABEL] : CLI_CHIP.menuLabel), icon: GitFork, onSelect: () => putConflictPrompt(conflictPrompt) } satisfies MenuEntry] : []),
        ...(checklist.total > 0 ? [{ kind: 'item', id: 'checklist', label: `To-do ${checklist.done} of ${checklist.total}`, icon: ListChecks, onSelect: () => { detailsMemory.open(sessionId, { kind: 'todos', id: DETAILS.todosLatestId }); actions.openPanel('details'); } } satisfies MenuEntry] : []),
        // ticket 231 / 247: the width choices (incl. Only this window) and how much of the work shows.
        { kind: 'item', id: 'chat-width', label: 'Chat width', icon: MoveHorizontal, keys: keysFor('chat.width'), submenu: widthEntries, onSelect: () => undefined },
        { kind: 'item', id: 'detail-level', label: DETAIL_LEVEL.copy.menu, icon: ChevronsDownUp, keys: keysFor('detail.cycle'), submenu: detail.level, onSelect: () => undefined },
        ...detail.all,
        ...(chatTasks(store.getState().messages[sessionId] ?? EMPTY_MESSAGES).length > 0 ? [{ kind: 'item', id: 'background-jobs', label: TASKS_CHIP.menu, icon: Layers, onSelect: () => setJobsOpen(true) } satisfies MenuEntry] : []),
        ...(cli ? [contextEntry()] : []),
        ...(memoryRecord ? [{ kind: 'item', id: 'memory-record', label: CHAT_MEMORY.copy.open, icon: BookOpen, onSelect: () => showMemoryView(() => actions.openPanel('details'), sessionId) } satisfies MenuEntry] : []),
        // ticket 201: MCP servers are a Claude Code feature; the list needs the chat to be running.
        standardEntry(cli, 'mcp', { kind: 'item', id: 'mcp', label: MCP.copy.menuEntry, icon: Plug, disabled: !live, description: 'State, Reconnect, Turn on or off', onSelect: () => setMcpOpen(true) }),
        // ticket 63: phone access is Claude Code Remote Control (a subscription login, after the first reply).
        standardEntry(cli, 'phone', { kind: 'item', id: 'phone', label: 'Allow phone access', icon: Smartphone, checked: phoneOn, disabled: !started || !phoneCap.enabled,
          // ticket 1183 (R2A2): the phone chip left the header row; its state (connecting, failed and why) is this row's description and the link is the next row.
          ...(phone?.status === 'error' ? { description: `Failed${phone.error ? `: ${phone.error}` : ''}` } : phone?.status === 'connecting' ? { description: 'Connecting…' } : {}),
          onSelect: () => void actions.setPhoneAccess(sessionId, !phoneOn) }),
        // ticket 1265: keep the Mac awake for this chat, even while it is idle (until turned off or the app quits).
        { kind: 'item', id: 'keep-awake', label: KEEP_AWAKE.copy.chatSwitch, icon: Coffee, checked: chatAwake.on, description: KEEP_AWAKE.copy.chatSwitchHelp, onSelect: chatAwake.toggle } satisfies MenuEntry,
        ...(phone?.status === 'on' && phone.url ? [{ kind: 'item', id: 'phone-open', label: 'Open on your phone', icon: ExternalLink, description: 'Opens the claude.ai link', onSelect: () => void preload().openExternal(phone.url!) } satisfies MenuEntry] : []),
        standardEntry(cli, 'phoneTerminal', { kind: 'item', id: 'phone-terminal', label: 'Continue on phone via terminal', icon: Smartphone, disabled: !started || !phoneCap.enabled,
          description: 'Terminal with Remote Control', onSelect: () => handoff.confirm(() => void actions.openTerminal(sessionId, { remoteControl: true })) }),
        // ticket 375: only while nothing has been said in it and it is not running.
        ...(session.kind === 'claude' && started ? [{ kind: 'item', id: 'start-over', label: START_OVER.copy.action, icon: RotateCcw, disabled: !nothingSaid || live, description: START_OVER.copy.menuHint, onSelect: () => void actions.startChatOver(sessionId).catch(() => undefined) } satisfies MenuEntry] : []),
        // R3-07: the message box no longer has a terminal icon. This opens a terminal tab in the right panel and leaves the chat in place.
        { kind: 'item', id: 'open-terminal', label: 'Open in terminal', icon: SquareTerminal, onSelect: () => { void actions.openTerminal(); } },
        ...(rules && rules.channel !== 'none' ? [{ kind: 'item', id: 'working-rules', label: WORKING_RULES.disclosure.title, icon: ScrollText,
          description: rules.enabled ? WORKING_RULES.disclosure.on : WORKING_RULES.disclosure.off, onSelect: () => { if (rules.enabled) setRulesOpen(true); else actions.openSettings('rules'); } } satisfies MenuEntry] : []),
        // ticket 639: New chats here moved to the project menu (Project settings ▸) and What closing means… to the Help menu.
        // Decision D4: the session's folder in any installed editor, config order; Finder is Reveal in Finder.
        ...(project ? openIn(project.path) : []),
        ...(branch?.copy ? [{ kind: 'item', id: 'remove-copy', label: WORKTREE_TASK.copy.remove, icon: Trash2, onSelect: () => useRemoveCopy.getState().open(sessionId) } satisfies MenuEntry] : []),
        // A fact, not an action that cannot run: tidyMenu drops disabled rows, and this total has to stay readable.
        ...(measuredRow ? [{ kind: 'item', id: 'measured', label: measuredRow.label, tooltip: measuredRow.title, keepOpen: true, onSelect: () => undefined } satisfies MenuEntry] : []),
        // The app's rows include the keep-awake note; alone, it is this row.
        ...(appHere ? [{ kind: 'separator', id: 'app-sep' } satisfies MenuEntry, ...appEntries()]
          : awake ? [{ kind: 'item', id: 'keep-awake', label: 'Keeping this Mac awake', tooltip: awake.why, keepOpen: true, onSelect: () => undefined } satisfies MenuEntry] : []),
      ],
    };
    // ticket 1600: the menu is the short one (This chat, View, Work), then Panels (Changes, Work, This Mac, Phone), then All actions..., which opens
    // the palette on everything the long menu held (`x`: Copy, More, Commit...), with the same words and keys.
    const phoneRows = (x.more ?? []).filter((e) => e.kind === 'item' && ['phone', 'phone-open', 'phone-terminal'].includes(e.id));
    const panels: MenuEntry[] = [
      ...panelMenu.entries(),
      ...(phoneRows.length > 0 ? [{ kind: 'item', id: 'phone-group', label: CHAT_MENU.phone, icon: Smartphone, submenu: phoneRows, onSelect: () => undefined } satisfies MenuEntry] : []),
    ];
    const chatMenu = buildChatMenu(acts, { ...x, panels, allActions: () => openChatPalette(actions, sessionId, buildFullChatMenu(acts, x)) });
    // ticket 1183 (R2A2, R2-67): the header's one ⋯ menu holds CHAT actions only. Search, open a project, tiles, the window menu and keep-awake left it (the palette, ⌘K, and their own keys have them).
    // ticket 1335 (finding 7): Run without asking where the CLI's own skip-all flag is used (Gemini or Antigravity in a terminal, Antigravity's
    // chat view): one plain line first, so nobody assumes the hold list applies. It asks nothing.
    if (session.permissionMode === 'bypass' && session.kind === 'gemini' && (agyChat || agyAgent || Boolean(chatTerm))) {
      return [{ kind: 'item', id: 'bypass-runs-all', label: GEMINI_CLI.bypassRunsAll, keepOpen: true, onSelect: () => undefined } satisfies MenuEntry, { kind: 'separator', id: 'sep-runs-all' }, ...chatMenu];
    }
    return chatMenu;
  };
  const switchSurface = (v: ChatSurface) => {
    if (v === 'terminal' && !chatTerm) {
      handoff.confirmSwitch(sessionId, () => {
        if (started && !session.handedOff) handoff.confirm(() => void actions.openChatTerminal(sessionId));
        else void actions.openChatTerminal(sessionId);
      });
    } else if (v === 'chat' && chatTerm) handoff.confirmSwitch(sessionId, () => void actions.returnToChat(sessionId));
  };
  const cliName = CHAT_TERMINAL.name[session.kind] ?? CHAT_TERMINAL.name.claude!;
  const usageTitle = usage
    ? hasCost(usage)
      ? `This chat so far: ≈ ${formatUsd(usage.totalCostUsd ?? 0)} (the agent’s API-equivalent estimate, not a bill). ${formatTokens(usage.totalTokens)} tokens processed across all replies: each reply re-sends the conversation, so this grows much faster than the context. Each reply shows its share on hover: on Worked…, or under a text-only answer.`
      : `This chat so far: ${formatTokens(usage.totalTokens)} tokens processed across all replies (this agent reports no cost estimate). Each reply re-sends the conversation, so this grows much faster than the context.`
    : '';

  // ticket 1259: in the bar the ⋯ menu draws at the far end, after the panel buttons (TopBar's more slot).
  const moreSpan = (
    <span ref={moreRef} className="inline-flex shrink-0">
      <DropdownMenu label="Chat" shape="chat" align="end" openOn="first" descriptions="tooltip" entries={steadyWhileOpen(menuAsOpened, menuOpen, buildEntries)} anchorRef={menuAnchor} open={menuOpen} onOpenChange={(o) => { if (o && (inBar || appHere)) void actions.refreshWindowLocks().catch(() => undefined); setMenuOpen(o); }}
        trigger={(p) => <IconButton {...p} label={WORDS.mac.chatMenu} size="sm" variant="quiet" className={cn('aria-expanded:bg-overlay-selected aria-expanded:text-foreground', noDrag)}><Ellipsis /></IconButton>} />
    </span>
  );
  const trail = (
    <>
      {/* ticket 1771: everything but the name sits in ONE right group, left to right: the turn tag, anything that needs you, the checklist and
          context, the Worked text, then the Chat | Terminal switch. In the top bar the panel buttons and the three dots follow it. */}
      <HeaderTurn sessionId={sessionId} hidden={rowW !== null && rowW < TURN.headerHideBelow} className={noDrag} compact={rowW !== null && rowW < LAYOUT.headerPhoneLabelMinWidth} />
      {chatTerm || agyChat ? <NearLimitWord sessionId={sessionId} /> : null}
      {/* ticket 147: the running cost only for a metered account (API key, Bedrock, Vertex, gateway). On a subscription the
          chat is included in the plan: no dollar figure, and the context meter beside this says what is in context.
          totalTokens is every turn's input + output summed (each turn re-sends the conversation), so it is labelled
          "processed", never shown as if it were the context size. */}
      {usage && metered ? (
        <Tooltip label={usageTitle}>
          <span data-testid="session-usage" className={cn(chip, 'tabular-nums')} aria-description={usageTitle}>
            {hasCost(usage) && usage.totalCostUsd !== null ? formatUsd(usage.totalCostUsd) : `${formatTokens(usage.totalTokens)} processed`}
          </span>
        </Tooltip>
      ) : null}
      {/* ticket 62: background tasks / subagents of this chat, and how full its context window is.
          :empty misses the newline text nodes between these children, which would stay a flex item and open the icon pitch. */}
      <span className={cn('flex shrink-0 items-center gap-0.5 [&:not(:has(*))]:hidden', noDrag)}>
        {/* ticket 504: an Antigravity chat is only a terminal (no composer), so its Chat settings (CLI, account, plan, what it leaves to its terminal) sit here. */}
        {agyChat ? <ChatSettingsChip toolbar={false} compact={rowW !== null && rowW < LAYOUT.headerPhoneLabelMinWidth} /> : null}
        {/* ticket 632 (W1): at rest the header holds the title, Chat | Terminal and ⋯. These show only while they have something to say:
            the agent's checklist, work left running (while its list at the foot is out of view), a context past the warn level. */}
        <RunningTray sessionId={sessionId} open={jobsOpen} onOpenChange={setJobsOpen} anchor={moreRef} chip={false} />
        {/* The header meter already draws the percent. This stays for the chat menu's Context window, with no second chip. */}
        <ContextMeter sessionId={sessionId} showChip={false} open={contextOpen} onOpenChange={setContextOpen} anchor={moreRef} />
        {/* ticket 626 / ticket 1176 (H1): "cache warm ~Nm" moved into the meter button's hover text (ChatHeaderMeter). */}
      </span>
      {/* The chats this one continues or is continued by, and, for a terminal chat (it has no live line), the background tasks it runs. */}
      <span data-testid="header-facts" className={cn('flex shrink-0 items-center gap-0.5 [&:not(:has(*))]:hidden after:ml-1.5 after:mr-1 after:h-4 after:w-px after:bg-border', noDrag)}>
        {sessionId ? <LinkedChatsChip sessionId={sessionId} compact={factsCompact} className={noDrag ?? ''} /> : null}
        {chatTerm || agyChat ? <JobsChip sessionId={sessionId} compact={factsCompact} className={noDrag ?? ''} /> : null}
      </span>
      {/* Fixed slot. This control stays: dropping the control made the icons jump between chats. A waiting chat dims it. The reason sits on a wrapper, because a disabled button does not receive hover. The dim is the shared disabled opacity over the full ink, so it is measurably weaker than the live control and stays above the 3:1 icon floor in both themes (the muted ink at that opacity falls under it on a light header). */}
      {/* ticket 1259 (header): in the bar the switch shows only while the chat is shown as its terminal (the way back, ⌘⇧.).
          Showing it as a terminal is ⋯ ▸ Show terminal (chatActions `showTerminal`), so the bar's right zone is the panels and ⋯. */}
      {/* ticket 1273: a chat group's header is narrow: like the bar, it shows the switch only while the chat is shown as its terminal (⋯ has Show terminal). */}
      {/* ticket 1570: the switch is always visible (owner, 2 Dec 2026), also in the top bar and in a chat column: two icons, Chat | Terminal, the same
          action as ⋯ ▸ Show terminal / Show chat (`switchSurface`). Where the chat cannot offer the terminal now, its icon stays in place, dimmed, with the reason on hover. */}
      {/* ticket 1570: one labelled two-part switch in every place the header is drawn (bar, column, pop-out); where the chat cannot offer the terminal now, Terminal stays in place, dimmed, with the reason on hover. */}
      {/* One click copies the chat's reference, to paste into another chat (also in the menus). Always here, at every width. */}
      <CopyChatRef sessionId={sessionId} title={title} className={noDrag} />
      {toggle.state !== 'hidden' ? (
        <span data-terminal-hold={terminalHold !== null && !chatTerm ? '' : undefined} className="inline-flex shrink-0">
          <Segmented<ChatSurface> label={CHAT_TERMINAL.copy.switchLabel} className={cn('shrink-0 flex-nowrap', noDrag)} value={chatTerm ? 'terminal' : 'chat'} size="sm" iconOnly={narrow}
            options={[
              { value: 'chat', icon: MessageSquare, label: CHAT_TERMINAL.copy.chatLabel, hint: withKey(CHAT_TERMINAL.copy.chatHint, keysFor('chat.back')), testId: 'chat-cli-chat' },
              { value: 'terminal', icon: SquareTerminal, label: CHAT_TERMINAL.copy.terminalLabel, hint: terminalHold && !chatTerm ? terminalHold : withKey(toggle.hint, keysFor('chat.showTerminal')), disabled: terminalHold !== null && !chatTerm, testId: 'chat-cli-toggle' }]}
            onValueChange={switchSurface} />
        </span>
      ) : null}
    </>
  );
  const row = (
    // Embedded in a window's <header> (or drawn into the top bar) it is a group: a nested <header> would be a second banner landmark.
    <Head ref={rowRef as never} aria-label="Chat" role={embedded || inBar ? 'group' : undefined} data-embedded={embedded || undefined} data-in-bar={inBar || undefined}
      data-chat-state={state} data-column-head={multi || undefined} {...grip}
      className={inBar ? 'group/hdr flex h-full min-w-0 flex-1 flex-nowrap items-center gap-2' : embedded ? 'group/hdr flex min-w-0 flex-1 flex-wrap items-center gap-2'
        : cn('group/hdr relative layer-sticky flex min-w-0 max-w-full shrink-0 flex-nowrap items-center gap-2', multi ? cn('h-sheet-header border-b border-separator pl-4 pr-2', mark === 'needs' ? 'bg-attn-surface' : focused ? 'bg-hover' : '') : 'min-h-sheet-header bg-background pl-4 pr-2')}>
      {/* The thin bar in the pill's colour over this header (in the top bar: over the sheet's whole header, its positioned parent). */}
      <StateBar state={mark === 'bypass' ? 'quiet' : mark} />
      {/* ticket 697: Back / Forward through the chats and projects opened here (⌘[ / ⌘]); a pop-out window has no trail. */}
      {/* In columns the shell draws them in the window chrome (one set, also when the focused column is a new chat). */}
      {embedded || inViewWindow || multi || !sidebarOpen ? null : inBar ? (navEl ? createPortal(<HistoryButtons className={noDrag} />, navEl) : null) : <HistoryButtons className={noDrag} />}
      {/* The title (two lines at most, the full text on hover) over the project and the branch. */}
      <div className={cn('flex min-w-0 max-w-full shrink flex-col justify-center', editing ? 'flex-1' : 'flex-initial')} data-testid="header-title-row">
        <div className="flex min-w-0 items-center gap-1">
          {crumb ? (
            <span data-master-crumb className="inline-flex min-w-0 shrink-0 items-center gap-1">
              <Button size="sm" variant="quiet" data-master-crumb-link onClick={() => void actions.openChat(session!.projectId, crumb.masterId)} className={cn('text-muted-foreground underline', noDrag)}>{MASTER_CHAT.master.copy.crumbNoItem}</Button>
              {crumb.itemTitle !== null ? <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : null}
              {crumb.itemTitle !== null ? <span data-master-crumb-item className="min-w-0 truncate chat-title text-foreground">{crumb.itemTitle}</span> : null}
            </span>
          ) : null}
          {isMaster && editing ? (
            // ticket 1587 (rename): the person renames a CEO or Team Lead chat here; blank or the default name goes back to the default.
            <InlineEdit label="Chat title" allowEmpty className={cn('min-w-0 flex-1 chat-title', noDrag)} value={session?.masterName ?? ''} onDone={(next) => { setEditing(false); if (next !== null && sessionId) void sa.renameSession(sessionId, next.trim() === (session?.masterScope === 'all' ? MASTER_CHAT.appMaster.title : MASTER_CHAT.master.copy.headerTitle) ? '' : next); }} />
          ) : isMaster ? (
            <span data-master-title className="inline-flex min-w-0 items-center gap-2 chat-title text-foreground">
              {session?.masterName ?? (session?.masterScope === 'all' ? MASTER_CHAT.appMaster.title : MASTER_CHAT.master.copy.headerTitle)}
              <BetaMark labId={MASTER_CHAT.labId} />
            </span>
          ) : crumb !== null && crumb.itemTitle !== null ? null : editing ? (
            // ticket 180: the field opens with the FULL text behind a shortened title; leaving it as is renames nothing.
            <InlineEdit label="Chat title" className={cn('w-full min-w-0 flex-1 chat-title', noDrag)} value={session.titleFull ?? title} onDone={(next) => { setEditing(false); if (next !== null && next.trim() !== (session.titleFull ?? title)) void sa.renameSession(sessionId, next); }} />
          ) : (
            // ticket 1207: the title never collapses (it keeps room for about 12 characters, the marks after it give way first).
            <Tooltip label={CHAT_ID_CARD.tooltip} keys={keysFor('session.rename')} side="bottom" className={cn('max-w-full', noTitleRoom ? 'min-w-0 shrink' : shownTitle.length > HEADER_TITLE.minChars ? 'min-w-header-title-min shrink' : 'min-w-0 shrink-0')}>
              <button type="button" aria-label={`Rename chat: ${shownTitle}`} ref={titleRef} onClick={() => setCardOpen((o) => !o)} onDoubleClick={() => { setCardOpen(false); setEditing(true); }} aria-haspopup="dialog" aria-expanded={cardOpen} data-testid="header-title"
                className={cn('flex w-full min-w-0 max-w-full items-center rounded-sm text-left transition-quick', 'text-foreground hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', noDrag)}>
                <span data-title-text title={session.titleFull ?? shownTitle} className="line-clamp-2 min-w-0 whitespace-normal break-words chat-title">{shownTitle}</span>
              </button>
            </Tooltip>
          )}
          {sessionId ? <ChatIdCard open={cardOpen && !editing} onOpenChange={setCardOpen} anchorRef={titleRef} sessionId={sessionId} resume={resume}
            onCopyId={() => void copyText(sessionId, 'Chat ID')} onCopyResume={() => { if (resume) void copyText(resume, 'Resume command'); }} onRename={() => setEditing(true)} /> : null}
        </div>
        {editing ? null : hideSub ? (
          // ticket 2008: with no room, only a chat in its own copy keeps the branch button (the way to bring its changes in).
          <HeaderBranch sessionId={sessionId} compact tight className={noDrag} />
        ) : (
          <div data-testid="header-sub" className="-mt-1 flex min-w-0 items-center gap-1 whitespace-nowrap type-caption font-normal text-subtle-foreground empty:hidden">
            {place ? (
              inViewWindow || embedded ? <Truncate text={projectLabel(place)} className="max-w-48 shrink-0" /> : (
                <Tooltip label={place.path} className="min-w-0 shrink">
                  <Button look="line" variant="quiet" size="sm" data-testid="topbar-project" aria-label={TOP_BAR.copy.projectCrumb(projectLabel(place))} onClick={() => actions.setPaletteOpen(true, 'projects')}
                    className={cn('min-w-0 max-w-48', noDrag)}>
                    <Truncate text={projectLabel(place)} />
                  </Button>
                </Tooltip>
              )
            ) : null}
            <HeaderBranch sessionId={sessionId} compact={noTitleRoom} tight={noTitleRoom} line className={noDrag} lead={place ? <span aria-hidden>·</span> : null} />
            {machine ? <span data-testid="header-machine" className="flex min-w-0 shrink-[2] items-center gap-1"><Server aria-hidden className="size-icon-sm shrink-0" /><Truncate text={machine} /></span> : null}
          </div>
        )}
        {/* Owner 21 Nov (v5): no agent mark in the header. The agent shows on each reply and in the message box. */}
      </div>
      {/* ticket 2047: the mark stands after the title, so the title keeps one x whatever the chat is doing. */}
      <StatePill state={mark} iconOnly={narrow} className={noDrag} />
      {/* ticket 1587: one click from a worker the master started back to the master chat. */}
      {crumb ? (
        <Button size="sm" variant="quiet" data-master-back className={cn('shrink-0', noDrag)} onClick={() => void actions.openChat(session!.projectId, crumb.masterId)}><ChevronLeft aria-hidden />{MASTER_CHAT.master.copy.backToMaster}</Button>
      ) : null}
      {/* After the title: the branch (and the machine when it is not this Mac). No status, jobs or time chips: the thread and its live line say those. */}
      {/* ticket 632 (H7): no width button here: ⌃⌘W and the chat menu's Chat width set it (a hidden header puts the button in the composer). */}
      {/* ticket 58: no model / mode chips here — the composer right below shows (and changes) both. */}
      {/* ticket 1771: the top bar owns the right group (its panel buttons and ⋯ are there); in a column, pop-out or embedded header it is drawn here. */}
      {inBar && trailEl ? createPortal(trail, trailEl) : null}
      {inBar && moreEl ? createPortal(moreSpan, moreEl) : null}
      {inBar && trailEl ? null : inBar ? (
        <>
          <span aria-hidden className="min-w-0 flex-1" />
          {trail}
          {moreEl ? null : moreSpan}
        </>
      ) : (
        <div ref={rightRef} data-testid="header-right" className="ml-auto flex shrink-0 items-center gap-2">
          {trail}
          {multi && scope && !scope.tuck ? <PanelToggles /> : null}
          {moreSpan}
          {multi && scope ? <CloseColumn column={scope.column} /> : null}
        </div>
      )}
      {findOpen && terminalFound && sessionId ? <TerminalConversationsDialog sessionId={sessionId} found={terminalFound} onClose={() => setFindOpen(false)} /> : null}
      {rules && rules.channel !== 'none' && rulesOpen ? <RulesDialog rules={rules} open onOpenChange={setRulesOpen} /> : null}
      {/* Far end, away from the chat menu: closing a column never touches the chat (it keeps running). */}
      {/* ticket 1273: a chat group carries its own pane buttons (lit for its own panes only), then its close at the far end. */}
      {handoff.dialog}
      {mcpOpen ? (
        <Dialog open onOpenChange={setMcpOpen} title={MCP.copy.title} description="The tool servers this chat's Claude Code has.">
          <McpServers sessionId={sessionId} />
        </Dialog>
      ) : null}
    </Head>
  );
  return inBar ? createPortal(<><SlotClaim />{row}</>, slotEl) : row;
});
