import { RulesDialog, useChatRules } from './RulesDisclosure';
import { AGENT_CHOICE_LABEL, CHAT_IDENTITY, CHAT_SETTINGS, CHAT_TERMINAL, CLI_CHIP, CLI_FEATURES, CLI_MARK, DETAIL_LEVEL, GEMINI, keysFor, LAYOUT, MCP, NEEDS_YOU, SESSION_COPY, RENDERER, START_OVER, TASKS_CHIP, TOP_BAR, TURN, WORKING_RULES } from '#config';
import { useElementWidth } from '../lib/useElementWidth';
import { formatShortcut } from '../lib/format';
import { Archive, ArrowDownToLine, ChevronRight, Copy, ChevronsDownUp, Ellipsis, Gauge, GitFork, Layers, MessageSquare, MoveHorizontal, Pencil, PictureInPicture2, Pin, PinOff, Plug, PowerOff, RotateCcw, ScrollText, Smartphone, ShieldAlert, SquareTerminal, Trash2, X } from 'lucide-react';
import { type KeyboardEvent, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShortcuts } from '../keys/shortcuts';
import { useHeaderSlot } from '../shell/headerSlot';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { useShallow } from 'zustand/react/shallow';
import type { Session } from '../host/rpc';
import { useAccountCapabilities } from '../accounts/capabilities';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { IdxState } from '../store/store';
import { fullHistory } from '../store/hydrate';
import { hasPlaceholderName, isQuickChat, projectLabel, sessionLabel } from '../store/selectors';
import { useChatFocused, useChatScope, useChatSessionId } from '../store/chatScope';
import { useSessionActions } from '../store/sessionActions';
import { type ChatSurface, usePrefs } from '../theme/prefs';
import { useChatTerminalTab } from './ChatTerminal';
import { terminalCopyEntries, useOptionalTerminalRegistry } from '../terminal';
import { copySessionMarkdown, sessionCopyEntries, useSessionCopyPrefs } from './copySession';
import { buildChatActions, chatFacts } from './chatActions';
import { useChatActionOps } from './useChatActionOps';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { Segmented } from '../ui/Segmented';
import { useOpenInEntries } from '../lib/editor';
import { LabelChips } from './LabelChips';
import { LinkChips, useChatLinks } from './LinkChips';
import { shipMenuEntries } from '../ship/shipMenu';
import { BranchBadge, ResolveConflicts, useBranchBadge } from './branchBadge';
import { useRemoveCopy } from './WorktreeDialogs';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { Button, Dialog, DropdownMenu, IconButton, Input, type MenuEntry, Tooltip, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { McpServers } from '../settings/McpServers';
import { ChatSettingsChip } from '../composer/ChatSettings';
import { lastAnswerMarkdown, transcriptMarkdown } from './transcriptMarkdown';
import { hasCost, latestUsage, modelsUsed, useMetered } from './usage';
import { quietModelName } from '../composer/models';
import { formatTokens, formatUsd } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { canHandOff, resumeCommand } from '../lib/resumeCommand';
import { chatTerminalToggle } from './chatTerminalToggle';
import { TurnTag } from './TurnTag';
import { ChatStatusPill } from './ChatStatusPill';
import { ModeChip } from './ModeChip';
import { HistoryButtons } from './HistoryButtons';
import { MeasuredChip } from './MeasuredChip';
import { isBlocker } from '../store/turn';
import { useTurn } from '../store/useTurn';
import { useNow } from '../lib/useNow';
import { useOpenInTerminalConfirm } from './OpenInTerminalConfirm';
import { preload } from '../host/preload';
import type { PhoneState } from '../host/rpc';

/**
 * ticket 63: phone access (Claude Code Remote Control) of the chat in front. Quiet chip: on = opens the claude.ai/code
 * link; connecting = dimmed; error = warning tone, the reason in its tooltip. Off shows nothing (ticket 632: the chat menu's "Allow phone access" turns it on).
 */
function PhoneChip({ phone, className }: { phone: PhoneState | undefined; className?: string | undefined }) {
  if (!phone || phone.status === 'off') return null;
  const url = phone.url;
  const tip = phone.status === 'error' ? `Phone access failed${phone.error ? `: ${phone.error}` : ''}`
    : phone.status === 'connecting' ? 'Connecting phone access…' : 'Open this chat on your phone or in the Claude app';
  return (
    <Button variant="quiet" size="sm" data-testid="phone-chip" data-status={phone.status} title={tip} aria-label={`Phone: ${tip}`}
      disabled={phone.status !== 'on' || !url} onClick={() => { if (url) void preload().openExternal(url); }} className={cn('shrink-0', phone.status === 'connecting' && 'text-muted-foreground', phone.status === 'error' && 'text-foreground', className)}>
      <Smartphone aria-hidden />{phone.status === 'on' ? 'Phone on' : 'Phone'}
    </Button>
  );
}

import { ChecklistChip, ContextMeter, RunningTray } from './ChatStatus';
import { ChatHeaderMeter } from './ChatHeaderMeter';
import { chatCli, featureState, standardEntry } from './cliFeatures';
import { agentOfSession } from '../ui/CliMark';
import { buildChatMenu } from './chatMenu';
import { useChatWidthEntries } from './ChatWidthMenu';
import { useDetailLevelEntries } from './DetailLevelMenu';
import { chatTasks, latestContext } from './timeline';
import { useSimpler } from '../store/labs';

const chip = 'inline-flex h-control-xs min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground [&_svg]:size-icon-sm [&_svg]:shrink-0';

function TitleEditor({ initial, onDone, className }: { initial: string; onDone: (title: string | null) => void; className?: string | undefined }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); }
  };
  return (
    <Input size="sm" ref={ref} aria-label="Chat title" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown}
      onBlur={() => finish(value)}
      className={cn('min-w-0 flex-1 font-medium', className)} />
  );
}

/** ticket 217: ✕ on a column's header: closes the column, not the chat (it keeps running and stays in the sidebar; ⌘⇧T brings it back). */
function CloseColumn({ column, className }: { column: number; className?: string | undefined }) {
  const actions = useActions();
  return (
    <Tooltip label="Close column" keys={keysFor('close.focused')} side="bottom">
      <IconButton label="Close column" size="xs" variant="quiet" className={className} onClick={() => actions.closeColumn(column)}><X /></IconButton>
    </Tooltip>
  );
}

/**
 * The slim row at the top of the chat column (decision D2 pending; Settings ▸ General can hide it):
 * project / title (click to rename), the session's cost so far, and the session menu (⋯, also on the title's chevron).
 * The model, account and mode live only in the composer (ticket 58, 230: each fact is shown once). The project is the tab
 * above (ticket 230), so the title stands alone; a popped-out chat window has no tab strip and keeps `project / title`.
 */
type HeaderFields = Pick<Session, 'id' | 'projectId' | 'title' | 'titleFull' | 'providerSessionId' | 'pinned' | 'kind' | 'status' | 'profileId' | 'model' | 'permissionMode'> & { handedOff: boolean };
function headerFields(s: Session | undefined): HeaderFields | undefined {
  return s && { id: s.id, projectId: s.projectId, title: s.title, titleFull: s.titleFull, providerSessionId: s.providerSessionId, pinned: s.pinned, kind: s.kind, status: s.status, profileId: s.profileId, model: s.model, permissionMode: s.permissionMode, handedOff: s.handoff !== undefined };
}

/** The model this chat is on. Full id on hover; several models list them. */
function ModelChip({ session, className }: { session: Pick<Session, 'id' | 'model'>; className?: string | undefined }) {
  const models = useIdx((s) => s.models);
  const messages = useIdx((s) => s.messages[session.id]);
  const name = quietModelName(session.model, models);
  if (!name) return null;
  const used = messages ? modelsUsed(messages) : [];
  const names = used.map((u) => quietModelName(u.model, models) ?? u.model);
  const tip = [session.model ?? name, used.length > 1 ? CHAT_IDENTITY.copy.modelsUsed(used.length) : '', ...names].filter(Boolean).join('\n');
  return <span data-model-chip title={tip} className={cn('min-w-0 max-w-1/4 shrink truncate text-xs text-muted-foreground', className)}>{name}</span>;
}

/** ticket 1160: while this header draws into the top bar it tells the bar so, and the bar drops its own page title and menu. */
function SlotClaim() {
  useLayoutEffect(() => {
    useHeaderSlot.getState().setClaimed(true);
    return () => useHeaderSlot.getState().setClaimed(false);
  }, []);
  return null;
}

/** The turn tag owns the age clock, so a tick does not re-measure the title. */
function HeaderTurn({ sessionId, hidden, column, className, compact }: { sessionId: string | null; hidden: boolean; column: boolean; className?: string | undefined; compact: boolean }) {
  const now = useNow(hidden ? 0 : RENDERER.ageTickMs);
  const turn = useTurn(sessionId, now);
  if (hidden) return null;
  // ticket 1158: the pill owns the state words (Working / Needs you / Error / Done); the tag keeps the come-back flag and the other-column states.
  return (
    <>
      {column ? null : <ChatStatusPill sessionId={sessionId} className={className} />}
      <TurnTag info={turn} variant="header" sessionId={sessionId ?? undefined} column={column} now={now} className={className} compact={compact} pilled={!column} />
    </>
  );
}

/**
 * `embedded` (ticket 58): a popped-out chat window puts this row INTO its slim title bar instead of showing the title
 * twice (bar + row). It is then always shown (the window has no other title), borderless, and its controls opt out
 * of the window drag region.
 */
export const SessionHeader = memo(function SessionHeader({ embedded = false }: { embedded?: boolean } = {}) {
  const scope = useChatScope();
  // ticket 217: in chat columns the header says which chat each column is, so it is always shown there.
  const multi = (scope?.columns ?? 1) > 1;
  // ticket 1160: a single chat column draws its header into the top bar's slot (one 44 px row). Columns, pop-out windows and a test
  // with no bar keep the row where it was.
  const slotEl = useHeaderSlot((s) => s.el);
  const navEl = useHeaderSlot((s) => s.navEl);
  const inBar = !embedded && !multi && slotEl !== null;
  // ticket 737 (Simpler layout): the Chat header switch is gone; the header always shows (the stored value is kept for the old layout).
  const simplerHeader = useSimpler();
  const enabled = usePrefs((p) => p.sessionHeader) || embedded || multi || simplerHeader;
  const sessionId = useChatSessionId();
  const headerNow = useNow(RENDERER.ageTickMs);
  const turn = useTurn(sessionId, headerNow);
  const focused = useChatFocused();
  const pendingHere = useIdx((s) => (sessionId ? s.permissions[sessionId]?.length ?? 0 : 0));
  // Only the fields this row shows: a session's lastEventAt/updatedAt change on every message, and a
  // re-render per message would re-measure the truncated title (a forced layout) for nothing.
  const session = useIdx(useShallow((s: IdxState) => headerFields(sessionId ? s.sessions[sessionId] : undefined)));
  const profiles = useIdx((s) => s.profiles);
  const headerAgent = session ? agentOfSession(session, profiles) : null;
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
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
  const setEditing = (on: boolean) => {
    if (on) beforeEdit.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditingNow(on);
    if (!on) {
      const el = beforeEdit.current;
      beforeEdit.current = null;
      requestAnimationFrame(() => { if (el && el.isConnected && el !== document.body) el.focus(); else actions.focusComposer(); });
    }
  };
  const [menuOpen, setMenuOpen] = useState(false);
  // ticket 201: the chat's MCP servers (state, Reconnect, Turn on / off) in a small dialog.
  const [mcpOpen, setMcpOpen] = useState(false);
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff); // ticket 529
  const live = useIdx((s) => (sessionId ? s.live[sessionId] === true : false));
  const nothingSaid = useIdx((s) => (sessionId ? (s.messages[sessionId]?.length ?? 0) === 0 : false)); // ticket 375
  const widthEntries = useChatWidthEntries(); // ticket 231
  const detail = useDetailLevelEntries(sessionId); // ticket 247
  const phone = useIdx((s) => (sessionId ? s.phone[sessionId] : undefined));
  // ticket 278: phone access needs a subscription login; on an account without one it is greyed with the reason (never hidden).
  const phoneCap = useAccountCapabilities(useIdx((s) => (sessionId ? s.sessions[sessionId]?.profileId : undefined))).view('phoneAccess');
  // ticket 115: Chat ↔ Terminal: the same conversation in the chat view or in the real `claude` CLI (one writer at a time).
  const chatTerm = useChatTerminalTab(session?.projectId ?? null, sessionId);
  const agyChat = useIsAntigravityChat(sessionId);
  const toggle = session ? chatTerminalToggle(session, { inViewWindow }) : ({ state: 'hidden' } as const);
  const terminals = useOptionalTerminalRegistry();
  const copyTools = useSessionCopyPrefs((s) => s.tools);
  const startedId = session?.providerSessionId !== undefined ? sessionId : null;
  // ticket 63: a started chat's phone access as the host knows it now; 'phone' events keep it current afterwards.
  useEffect(() => {
    if (!startedId || !enabled) return;
    let live = true;
    client.call('session.phoneState', { sessionId: startedId }).then((p) => {
      if (live && p && !store.getState().phone[startedId]) store.setState((s) => ({ phone: { ...s.phone, [startedId]: p } }));
    }, () => undefined);
    return () => { live = false; };
  }, [startedId, enabled, client, store]);
  // ticket 161: the element that opened the Chat menu (the title chevron); the ⋯ button anchors itself as the menu's trigger.
  const menuAnchor = useRef<HTMLElement | null>(null);
  // ticket 632 (H3): finished jobs have no header chip; "Background jobs…" in the chat menu opens the same list under the ⋯ button.
  const [jobsOpen, setJobsOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const moreRef = useRef<HTMLSpanElement>(null);
  // ticket 632 (H6): the working rules are a chat menu item (the header icon is gone); its dialog shows the text sent.
  const rules = useChatRules(enabled && sessionId ? sessionId : null);
  const [rulesOpen, setRulesOpen] = useState(false);
  // ⌘⇧E (shortcut table): rename lives where the title is, so it works while this row is shown.
  useShortcuts({ 'session.rename': () => { if (sessionId) setEditing(true); } }, focused);
  // ticket 218: a crowded header gives up its chips in order so the title keeps room.
  const rowRef = useRef<HTMLElement>(null);
  const rowRaw = useElementWidth(rowRef);
  // ticket 217: a column header also holds the close button and the Needs you badge: its chips give way sooner.
  const rowW = rowRaw === null ? null : rowRaw - (multi ? LAYOUT.columns.headerExtraPx : 0);
  const branch = useBranchBadge(sessionId || 'none');
  // A draft column (a new chat nobody has sent into yet) still needs its close control.
  if (multi && enabled && !sessionId && !embedded) {
    return (
      <header aria-label="Chat" data-draft-column className="flex h-row-slim shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">New chat</span>
        {scope ? <CloseColumn column={scope.column} /> : null}
      </header>
    );
  }
  if (!enabled || !session || !sessionId) return null;

  const noDrag = embedded || inBar ? 'app-no-drag' : undefined;
  const Row = embedded || inBar ? 'div' : 'header';
  const started = session.providerSessionId !== undefined;
  const resume = resumeCommand(session);
  const phoneOn = phone?.status === 'on' || phone?.status === 'connecting';
  const title = sessionLabel(session);
  // A quick chat's sandbox is named after its first prompt, i.e. the chat title: "x / x" says nothing twice.
  // An untitled quick chat has no place to show either (its generated `chat-<id>` is a folder id, not a name).
  const place = (embedded || inViewWindow) && project && !multi && !(isQuickChat(project) && (project.name === title || hasPlaceholderName(project))) ? project : undefined;
  // The view holds only the loaded pages; the copy fetches the rest so it is still the whole transcript.
  const copyTranscript = () => {
    void fullHistory(client, store, sessionId).then((messages) => copyText(transcriptMarkdown(title, messages), 'Transcript'));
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
      description: reason ?? CHAT_SETTINGS.contextValue(Math.round(ctx!.percentage), formatTokens(ctx!.usedTokens), formatTokens(ctx!.maxTokens)), onSelect: () => setContextOpen(true) };
  };
  const buildEntries = (): MenuEntry[] => {
    const facts = chatFacts(store.getState(), sessionId, { inFront: true, resume });
    const acts = facts ? buildChatActions('header', facts, makeOps(sessionId, {
      rename: () => setEditing(true), copyAnswer, copyTranscript, copyMarkdown: () => { void copySessionMarkdown({ client, store, sessionId, title }, { kind: 'whole' }, copyTools); },
      copyId: () => void copyText(sessionId, 'Chat ID'), ...(resume ? { copyResume: () => void copyText(resume, 'Resume command') } : {}),
    })) : [];
    // ticket 632 (menus audit ticket 635): the one chat menu (buildChatMenu), the same list the sidebar row shows; this header adds only its
    // own rows under Copy ▸ and More ▸. Chat width and Detail level sit under More (⌃⌘W, ⌘⌥L and ⌘K too); Fast mode and Output style
    // left this menu (the composer's Chat settings has them).
    const chatMenu = buildChatMenu(acts, {
      inFront: true,
      ship: shipMenuEntries(sessionId, () => actions.openPanel('diff')),
      markdown: sessionCopyEntries({ client, store, sessionId, title }, agyChat, copyTools),
      // ticket 304: the terminal this chat is shown in (Terminal view, or Antigravity, which is only a terminal): its text, plain.
      copy: terminalId && terminals ? [{ kind: 'item', id: 'copy-terminal', label: 'Copy terminal output', icon: Copy, keys: keysFor('terminal.copyOutput'), submenu: terminalCopyEntries(terminals, terminalId), onSelect: () => undefined }] : [],
      more: [
        // ticket 231 / 247: the width choices (incl. Only this window) and how much of the work shows.
        { kind: 'item', id: 'chat-width', label: 'Chat width', icon: MoveHorizontal, keys: keysFor('chat.width'), submenu: widthEntries, onSelect: () => undefined },
        { kind: 'item', id: 'detail-level', label: DETAIL_LEVEL.copy.menu, icon: ChevronsDownUp, keys: keysFor('detail.cycle'), submenu: detail.level, onSelect: () => undefined },
        ...detail.all,
        ...(chatTasks(store.getState().messages[sessionId] ?? EMPTY_MESSAGES).length > 0 ? [{ kind: 'item', id: 'background-jobs', label: TASKS_CHIP.menu, icon: Layers, onSelect: () => setJobsOpen(true) } satisfies MenuEntry] : []),
        ...(cli ? [contextEntry()] : []),
        // ticket 201: MCP servers are a Claude Code feature; the list needs the chat to be running.
        standardEntry(cli, 'mcp', { kind: 'item', id: 'mcp', label: MCP.copy.menuEntry, icon: Plug, disabled: !live, description: 'State, Reconnect, Turn on or off', onSelect: () => setMcpOpen(true) }),
        // ticket 63: phone access is Claude Code Remote Control (a subscription login, after the first reply).
        standardEntry(cli, 'phone', { kind: 'item', id: 'phone', label: 'Allow phone access', icon: Smartphone, checked: phoneOn, disabled: !started || !phoneCap.enabled, onSelect: () => void actions.setPhoneAccess(sessionId, !phoneOn) }),
        standardEntry(cli, 'phoneTerminal', { kind: 'item', id: 'phone-terminal', label: 'Continue on phone via terminal', icon: Smartphone, disabled: !started || !phoneCap.enabled,
          description: 'Terminal with Remote Control', onSelect: () => handoff.confirm(() => void actions.openTerminal(sessionId, { remoteControl: true })) }),
        // ticket 375: only while nothing has been said in it and it is not running.
        ...(session.kind === 'claude' && started ? [{ kind: 'item', id: 'start-over', label: START_OVER.copy.action, icon: RotateCcw, disabled: !nothingSaid || live, description: START_OVER.copy.menuHint, onSelect: () => void actions.startChatOver(sessionId).catch(() => undefined) } satisfies MenuEntry] : []),
        ...(rules && rules.channel !== 'none' ? [{ kind: 'item', id: 'working-rules', label: WORKING_RULES.disclosure.title, icon: ScrollText,
          description: rules.enabled ? WORKING_RULES.disclosure.on : WORKING_RULES.disclosure.off, onSelect: () => { if (rules.enabled) setRulesOpen(true); else actions.openSettings('rules'); } } satisfies MenuEntry] : []),
        // ticket 639: New chats here moved to the project menu (Project settings ▸) and What closing means… to the Help menu.
        // Decision D4: the session's folder in any installed editor, config order; Finder is Reveal in Finder.
        ...(project ? openIn(project.path) : []),
        ...(branch?.copy ? [{ kind: 'item', id: 'remove-copy', label: WORKTREE_TASK.copy.remove, icon: Trash2, onSelect: () => useRemoveCopy.getState().open(sessionId) } satisfies MenuEntry] : []),
      ],
    });
    // ticket 1160: in the top bar this is the header's one more menu: search, project tabs, tiles, window and keep-awake follow the chat's rows.
    // R2-67 (trimming it to chat actions only) is left to the header job: TopBar.test asserts this list and the top bar owns it.
    const app = inBar ? useHeaderSlot.getState().appEntries?.() ?? [] : [];
    return app.length > 0 ? [...chatMenu, { kind: 'separator', id: 'app-sep-top' } satisfies MenuEntry, ...app] : chatMenu;
  };
  const switchSurface = (v: ChatSurface) => {
    if (v === 'terminal' && !chatTerm) {
      if (started && !session.handedOff) handoff.confirm(() => void actions.openChatTerminal(sessionId));
      else void actions.openChatTerminal(sessionId);
    } else if (v === 'chat' && chatTerm) void actions.returnToChat(sessionId);
  };
  const cliName = CHAT_TERMINAL.name[session.kind] ?? CHAT_TERMINAL.name.claude!;

  const row = (
    // Embedded in a window's <header> (or drawn into the top bar) it is a group: a nested <header> would be a second banner landmark.
    <Row ref={rowRef as never} aria-label="Chat" role={embedded || inBar ? 'group' : undefined} data-embedded={embedded || undefined} data-in-bar={inBar || undefined}
      className={inBar ? 'group/hdr flex h-full min-w-0 flex-1 flex-nowrap items-center gap-2' : embedded ? 'group/hdr flex min-w-0 flex-1 flex-wrap items-center gap-2' : 'group/hdr relative z-10 flex min-h-row-slim min-w-0 max-w-full shrink-0 flex-wrap items-start gap-x-2 gap-y-0.5 border-b border-border bg-background px-3 py-0.5'}>
      {/* ticket 697: Back / Forward through the chats and projects opened here (⌘[ / ⌘]); a pop-out window has no trail. */}
      {embedded || inViewWindow || (multi && !focused) ? null : inBar ? (navEl ? createPortal(<HistoryButtons className={noDrag} />, navEl) : null) : <HistoryButtons className={noDrag} />}
      {/* ticket 817: one line: a long title gives way (ellipsis, full text on hover) instead of pushing the CLI mark onto a second header line. */}
      {/* The title sizes to its text and gives way first; the CLI mark sits right after it on the same line (never under it, where the
          title's box ran over the mark), and the model name shrinks after the title. The row itself never grows past the header. */}
      <div className="flex min-h-control-sm min-w-0 max-w-full flex-1 flex-nowrap items-center gap-2 overflow-hidden text-sm">
        {place ? <Truncate text={projectLabel(place)} className="max-w-1/3 shrink-0 text-muted-foreground" /> : null}
        {place ? <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : null}
        {editing ? (
          // ticket 180: the field opens with the FULL text behind a shortened title; leaving it as is renames nothing.
          <TitleEditor className={noDrag} initial={session.titleFull ?? title} onDone={(next) => { setEditing(false); if (next !== null && next.trim() !== (session.titleFull ?? title)) void sa.renameSession(sessionId, next); }} />
        ) : (
          <Tooltip label="Rename" keys={keysFor('session.rename')} side="bottom" className="min-w-0">
            {/* A long title ellipsizes (full text on hover) so the menu chevron and chips stay on screen. */}
            <button type="button" aria-label={`Rename chat: ${title}`} onClick={() => setEditing(true)}
              className={cn('inline-flex h-control-sm min-w-12 max-w-full items-center rounded-md px-1 text-foreground transition-quick', inBar ? 'card-title' : 'font-medium', 'hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', noDrag)}>
              {/* ticket 632 (H8): the header has room now, so it shows the whole title (first line), ellipsised only by width. */}
              <Truncate text={session.titleFull?.split('\n').find((l) => l.trim() !== '')?.trim() || title} full={session.titleFull} />
            </button>
          </Tooltip>
        )}
        {/* ticket 1176 (H3, H1): the CLI is its mark and name in muted ink, no box; narrow, the mark alone (it never vanishes). Then the mode chip (Auto and Bypass only), the status pill and the elapsed time: one left cluster. */}
        {session && headerAgent ? <CliMark session={session} agent={headerAgent} always words={rowW === null || rowW >= CLI_MARK.headerHideBelow} size="md" surface="panel" className={cn('shrink-0 border-transparent bg-transparent px-0 text-muted-foreground', noDrag)} /> : null}
        <HeaderTurn sessionId={sessionId} hidden={rowW !== null && rowW < TURN.headerHideBelow} column={multi && !focused} className={noDrag} compact={rowW !== null && rowW < LAYOUT.headerPhoneLabelMinWidth} />
      </div>
      {/* ticket 1183 (RM-29, R2-03, R2-05): after the title the header says at most two things (the CLI in muted ink and one status pill). Everything else (model, mode, elapsed time,
          meter, branch, links, labels) is here, shown while the pointer or keyboard focus is in the header; it keeps its room so nothing jumps. */}
      <div data-header-more className="flex min-w-0 shrink items-center gap-2 opacity-0 transition-quick group-hover/hdr:opacity-100 group-focus-within/hdr:opacity-100">
        {session ? <ModelChip session={session} className={noDrag} /> : null}
        {/* ticket 1176 (hand-off H2 of the colour spec): a chat in Auto or Bypass shows its mode here (the quiet modes live in the message box only). */}
        <ModeChip mode={session.permissionMode} className={noDrag} />
        {sessionId && !isBlocker(turn) && session.status !== 'working' && (rowW === null || rowW >= LAYOUT.headerPhoneLabelMinWidth) ? <MeasuredChip sessionId={sessionId} className={cn(chip, 'shrink-0')} /> : null}
      {sessionId && !isBlocker(turn) ? <ChatHeaderMeter sessionId={sessionId} profileId={session.profileId} className={cn('shrink-0', noDrag)} /> : null}
      {sessionId && (rowW === null || rowW >= LAYOUT.headerBranchMinWidth) ? <BranchBadge sessionId={sessionId} className={cn('shrink-0', noDrag)} /> : null}
      {sessionId ? <ResolveConflicts sessionId={sessionId} cli={session.kind in AGENT_CHOICE_LABEL ? AGENT_CHOICE_LABEL[session.kind as keyof typeof AGENT_CHOICE_LABEL] : CLI_CHIP.menuLabel} /> : null}
      {/* ticket 798: weekly, 5-hour and context left, after the title and its CLI. Hidden until a report exists. Ticket 954: its own item in the
          wrapping header, never inside the one-line title row (ticket 817), where a narrow window squeezed it until its segments spilled out. */}
      {/* While a chat is blocked on you the header has one status. A finished reply keeps the meter. Context stays on the composer ring and in the chat menu. */}
      {/* ticket 702: what the host read from the chat by rules (ticket, branch, area, PR); gone at the narrow widths where the other chips go. */}
      {rowW === null || rowW >= LAYOUT.headerPhoneLabelMinWidth ? <LinkChips ticket={links.ticket} pr={links.pr} checks={links.checks} sessionId={sessionId ?? undefined} short={rowW === null || rowW >= LAYOUT.headerChipWordsMinWidth} className={cn('max-w-1/3', noDrag)} /> : null}
      {/* ticket 1183: each fact once. The branch is the badge before this (a label that only repeats it is skipped) and the pull request is the chip above (the label's own PR chip is not passed). */}
      {rowW === null || rowW >= LAYOUT.headerAreaChipsMinWidth ? <LabelChips sessionId={sessionId} {...(branch ? { branch: branch.branch } : {})} className={cn('max-w-1/3', noDrag)} /> : null}
      </div>
      {multi && !focused && pendingHere > 0 ? (
        // Icon and count only: a column header is crowded, and the title must keep its room.
        <span data-testid="column-pending" role="img" aria-label={`${NEEDS_YOU.label} (${pendingHere})`} className={cn(chip, 'shrink-0 gap-0.5 px-1 tabular-nums text-foreground')} title="This chat is waiting on you">
          <ShieldAlert aria-hidden />{pendingHere}
        </span>
      ) : null}
      {/* ticket 147: the running cost only for a metered account (API key, Bedrock, Vertex, gateway). On a subscription the
          chat is included in the plan: no dollar figure, and the context meter beside this says what is in context.
          totalTokens is every turn's input + output summed (each turn re-sends the conversation), so it is labelled
          "processed", never shown as if it were the context size. */}
      {/* ticket 662: the chat's total on the app's clock; the hover text has turns, steps, tokens and cost where reported. */}
      {/* Needs you is the status. A second "Worked 1m" beside it is another voice in the same header. */}
      {usage && metered && !inBar ? (
        <span data-testid="session-usage" className={cn(chip, 'tabular-nums')}
          title={hasCost(usage)
            ? `This chat so far: ≈ ${formatUsd(usage.totalCostUsd ?? 0)} (the CLI's API-equivalent estimate, not a bill). ${formatTokens(usage.totalTokens)} tokens processed across all turns: each turn re-sends the conversation, so this grows much faster than the context. Each turn shows its share on hover: on Worked…, or under a text-only answer.`
            : `This chat so far: ${formatTokens(usage.totalTokens)} tokens processed across all turns (this CLI reports no cost estimate). Each turn re-sends the conversation, so this grows much faster than the context.`}>
          {hasCost(usage) && usage.totalCostUsd !== null ? formatUsd(usage.totalCostUsd) : `${formatTokens(usage.totalTokens)} processed`}
        </span>
      ) : null}
      {/* Needs you (an approval, a question, an error) owns the header. A finished reply is still your turn to type, and Chat | CLI stays: it is the switch for every CLI that can hand off. */}
      {/* ticket 1183 (R2-05): fixed slots. While the chat waits on you the switch keeps its place (invisible, out of the Tab order) instead of leaving, so the right cluster never jumps between chats. */}
      {toggle.state !== 'hidden' ? (
        inBar ? (
          // ticket 1160: a small icon toggle in the bar (Chat <-> the CLI); the words and the reason a disabled switch gives are its hover text.
          <Tooltip label={toggle.state === 'disabled' && !chatTerm ? toggle.reason : chatTerm ? TOP_BAR.copy.toChat : TOP_BAR.copy.toCli(cliName)} side="bottom">
            <IconButton label={chatTerm ? TOP_BAR.copy.toChat : TOP_BAR.copy.toCli(cliName)} size="sm" variant="quiet" data-testid="chat-cli-toggle" aria-pressed={chatTerm !== null && chatTerm !== undefined}
              disabled={toggle.state === 'disabled' && !chatTerm} className={cn('shrink-0', noDrag, isBlocker(turn) && 'invisible')} onClick={() => switchSurface(chatTerm ? 'chat' : 'terminal')}>
              {chatTerm ? <MessageSquare /> : <SquareTerminal />}
            </IconButton>
          </Tooltip>
        ) : (
        // ticket 115 / ticket 468: Claude, Gemini, Grok and Cursor chats can run in their own CLI (same conversation); the switch says why when it cannot yet.
        // ticket 577: one line always (the control wraps by default, and two lines made the header taller than its row, over the transcript at narrow widths); the title gives way instead.
        <Segmented<ChatSurface> label="Show this chat as" className={cn('shrink-0 flex-nowrap', noDrag, isBlocker(turn) && 'invisible')} value={chatTerm ? 'terminal' : 'chat'}
          options={[{ value: 'chat', label: CHAT_TERMINAL.copy.chatLabel, hint: CHAT_TERMINAL.copy.chatHint }, { value: 'terminal', label: CHAT_TERMINAL.copy.cliLabel(cliName), hint: toggle.state === 'disabled' && !chatTerm ? toggle.reason : toggle.hint, disabled: toggle.state === 'disabled' && !chatTerm }]}
          onValueChange={switchSurface} />
        )
      ) : null}
      {/* ticket 632 (H5): only while phone access is on (or connecting / failed); turning it on is the chat menu's "Allow phone access". */}
      <PhoneChip phone={phone} className={noDrag} />
      {/* ticket 62: background tasks / subagents of this chat, and how full its context window is. */}
      <span className={cn('flex shrink-0 items-center gap-0.5', noDrag)}>
        {/* ticket 504: an Antigravity chat is only a terminal (no composer), so its Chat settings (CLI, account, plan, what it leaves to its terminal) sit here. */}
        {agyChat ? <ChatSettingsChip toolbar={false} compact={rowW !== null && rowW < LAYOUT.headerPhoneLabelMinWidth} /> : null}
        {/* ticket 632 (W1): at rest the header holds the title, Chat | Terminal and ⋯. These show only while they have something to say:
            the agent's checklist, work left running (while its list at the foot is out of view), a context past the warn level. */}
        <ChecklistChip sessionId={sessionId} />
        <RunningTray sessionId={sessionId} open={jobsOpen} onOpenChange={setJobsOpen} anchor={moreRef} />
        {/* The header meter already draws the percent. This stays for the chat menu's Context window, with no second chip. */}
        <ContextMeter sessionId={sessionId} showChip={false} open={contextOpen} onOpenChange={setContextOpen} anchor={moreRef} />
        {/* ticket 626 / ticket 1176 (H1): "cache warm ~Nm" moved into the meter button's hover text (ChatHeaderMeter). */}
      </span>
      {/* ticket 632 (H7): no width button here: ⌃⌘W and the chat menu's Chat width set it (a hidden header puts the button in the composer). */}
      {/* ticket 58: no model / mode chips here — the composer right below shows (and changes) both. */}
      <span ref={moreRef} className="inline-flex shrink-0">
        <DropdownMenu label="Chat" align="end" openOn="first" descriptions="tooltip" entries={menuOpen ? buildEntries() : []} anchorRef={menuAnchor} open={menuOpen} onOpenChange={(o) => { if (o && inBar) void actions.refreshWindowLocks().catch(() => undefined); setMenuOpen(o); }}
          trigger={(p) => <IconButton {...p} label="More chat actions" size="sm" variant="quiet" className={noDrag}><Ellipsis /></IconButton>} />
      </span>
      {rules && rules.channel !== 'none' && rulesOpen ? <RulesDialog rules={rules} open onOpenChange={setRulesOpen} /> : null}
      {/* Far end, away from the chat menu: closing a column never touches the chat (it keeps running). */}
      {multi && scope ? <CloseColumn column={scope.column} className="ml-1" /> : null}
      {handoff.dialog}
      {mcpOpen ? (
        <Dialog open onOpenChange={setMcpOpen} title={MCP.copy.title} description="The tool servers this chat's Claude Code has.">
          <McpServers sessionId={sessionId} />
        </Dialog>
      ) : null}
    </Row>
  );
  return inBar ? createPortal(<><SlotClaim />{row}</>, slotEl) : row;
});
