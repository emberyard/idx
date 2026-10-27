import { RulesDialog, useChatRules } from './RulesDisclosure';
import { CHAT_SETTINGS, CHAT_STOP, CLI_FEATURES, type ChatActionId, DETAIL_LEVEL, GEMINI, keysFor, LAYOUT, MCP, NEEDS_YOU, SESSION_COPY, OPEN_MODE, RENDERER, START_OVER, TASKS_CHIP, TURN, WORKING_RULES } from '#config';
import { useClosingHelp } from './stopChat';
import { useElementWidth } from '../lib/useElementWidth';
import { formatShortcut } from '../lib/format';
import { Archive, ArrowDownToLine, ChevronDown, ChevronsDownUp, Copy, Ellipsis, Gauge, GitFork, Layers, MoveHorizontal, Pencil, PictureInPicture2, Pin, PinOff, Plug, PowerOff, RotateCcw, ScrollText, Smartphone, ShieldAlert, SquareTerminal, X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useShortcuts } from '../keys/shortcuts';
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
import { type ChatSurface, resolveSurface, setProjectSurface, usePrefs } from '../theme/prefs';
import { useChatTerminalTab } from './ChatTerminal';
import { terminalCopyEntries, useOptionalTerminalRegistry } from '../terminal';
import { copySessionMarkdown, sessionCopyEntries, useSessionCopyPrefs } from './copySession';
import { buildChatActions, chatFacts, chatMenuEntries } from './chatActions';
import { useChatActionOps } from './useChatActionOps';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { Segmented } from '../ui/Segmented';
import { useOpenInEntries } from '../lib/editor';
import { Button, Dialog, DropdownMenu, IconButton, type MenuEntry, Tooltip, Truncate } from '../ui';
import { McpServers } from '../settings/McpServers';
import { useChatOptionEntries } from '../composer/ChatOptionsPickers';
import { ChatSettingsChip } from '../composer/ChatSettings';
import { lastAnswerMarkdown, transcriptMarkdown } from './transcriptMarkdown';
import { hasCost, latestUsage, useMetered } from './usage';
import { formatTokens, formatUsd } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { canHandOff, resumeCommand } from '../lib/resumeCommand';
import { chatTerminalToggle } from './chatTerminalToggle';
import { TurnTag } from './TurnTag';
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
    <button type="button" data-testid="phone-chip" data-status={phone.status} title={tip} aria-label={`Phone: ${tip}`}
      disabled={phone.status !== 'on' || !url} onClick={() => { if (url) void preload().openExternal(url); }}
      className={cn(chip, 'shrink-0 transition-quick hover:bg-hover hover:text-foreground disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        phone.status === 'connecting' && 'text-subtle-foreground', phone.status === 'error' && 'text-warning-foreground', className)}>
      <Smartphone aria-hidden />{phone.status === 'on' ? 'Phone on' : 'Phone'}
    </button>
  );
}

import { ChecklistChip, ContextMeter, RunningTray } from './ChatStatus';
import { chatCli, featureState, standardEntry } from './cliFeatures';
import { NeedsYouSheet } from '../app/ApprovalsRail';
import { useChatWidthEntries } from './ChatWidthMenu';
import { tidyChatMenu } from './chatMenuModel';
import { chatTasks, latestContext } from './timeline';
import { useDetailLevelEntries } from './DetailLevelMenu';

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
    <input ref={ref} aria-label="Chat title" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown}
      onBlur={() => finish(value)}
      className={cn('h-control-xs min-w-0 flex-1 rounded-md border border-field-border bg-background px-1.5 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)} />
  );
}

/** ticket 217: ✕ on a column's header: closes the column, not the chat (it keeps running and stays in the sidebar; ⌘⇧T brings it back). */
function CloseColumn({ column, className }: { column: number; className?: string | undefined }) {
  const actions = useActions();
  return (
    <Tooltip label="Close column" keys={keysFor('close.focused')} side="bottom">
      <IconButton label="Close column" size="xs" variant="ghost-muted" className={className} onClick={() => actions.closeColumn(column)}><X /></IconButton>
    </Tooltip>
  );
}

/**
 * The slim row at the top of the chat column (decision D2 pending; Settings ▸ General can hide it):
 * project / title (click to rename), the session's cost so far, and the session menu (⋯, also on the title's chevron).
 * The model, account and mode live only in the composer (ticket 58, 230: each fact is shown once). The project is the tab
 * above (ticket 230), so the title stands alone; a popped-out chat window has no tab strip and keeps `project / title`.
 */
type HeaderFields = Pick<Session, 'projectId' | 'title' | 'titleFull' | 'providerSessionId' | 'pinned' | 'kind' | 'status'> & { handedOff: boolean };
function headerFields(s: Session | undefined): HeaderFields | undefined {
  return s && { projectId: s.projectId, title: s.title, titleFull: s.titleFull, providerSessionId: s.providerSessionId, pinned: s.pinned, kind: s.kind, status: s.status, handedOff: s.handoff !== undefined };
}

/**
 * `embedded` (ticket 58): a popped-out chat window puts this row INTO its slim title bar instead of showing the title
 * twice (bar + row). It is then always shown (the window has no other title), borderless, and its controls opt out
 * of the window drag region.
 */
export function SessionHeader({ embedded = false }: { embedded?: boolean } = {}) {
  const scope = useChatScope();
  // ticket 217: in chat columns the header says which chat each column is, so it is always shown there.
  const multi = (scope?.columns ?? 1) > 1;
  const enabled = usePrefs((p) => p.sessionHeader) || embedded || multi;
  const sessionId = useChatSessionId();
  const focused = useChatFocused();
  const pendingHere = useIdx((s) => (sessionId ? s.permissions[sessionId]?.length ?? 0 : 0));
  // ticket 502: whose turn it is (one answer for every CLI; the row in the sidebar says the same).
  const turnNow = useNow(RENDERER.ageTickMs);
  const turn = useTurn(sessionId, turnNow);
  // Only the fields this row shows: a session's lastEventAt/updatedAt change on every message, and a
  // re-render per message would re-measure the truncated title (a forced layout) for nothing.
  const session = useIdx(useShallow((s: IdxState) => headerFields(sessionId ? s.sessions[sessionId] : undefined)));
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
  const usage = useIdx((s) => latestUsage(sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const metered = useMetered(sessionId);
  const store = useIdxStore();
  const client = useClient();
  const actions = useActions();
  const sa = useSessionActions();
  const openIn = useOpenInEntries();
  const inViewWindow = useIdx((s) => s.windowKind === 'view');
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // ticket 201: the chat's MCP servers (state, Reconnect, Turn on / off) in a small dialog.
  const [mcpOpen, setMcpOpen] = useState(false);
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff); // ticket 529
  const closingHelp = useClosingHelp();
  const live = useIdx((s) => (sessionId ? s.live[sessionId] === true : false));
  const nothingSaid = useIdx((s) => (sessionId ? (s.messages[sessionId]?.length ?? 0) === 0 : false)); // ticket 375
  const chatOptionEntries = useChatOptionEntries(live);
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
  const surfaceDefault = usePrefs((p) => p.chatSurface);
  const projectMode = usePrefs((p) => (session ? p.chatSurfaceByProject[session.projectId] : undefined));
  const resolvedSurface = usePrefs((p) => resolveSurface(p, session?.projectId ?? null).surface);
  const resolvedSource = usePrefs((p) => resolveSurface(p, session?.projectId ?? null).source);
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

  const noDrag = embedded ? 'app-no-drag' : undefined;
  const Row = embedded ? 'div' : 'header';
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
    const pick = (...ids: ChatActionId[]) => chatMenuEntries(acts, ids, { copyMarkdown: sessionCopyEntries({ client, store, sessionId, title }, agyChat, copyTools) });
    return [
    ...pick('rename', 'pin', 'park', 'unpark', 'comeBack', 'clearComeBack', 'markHandled', 'snooze', 'clearSnooze', 'expect', 'fork', 'retry', 'rewind', 'stop'),
    // ticket 375: a chat the CLI cannot open gets a fresh provider session id; only offered while nothing has been said in it
    // (a chat with history shows the same action in its terminal when the CLI actually refuses it).
    ...(session.kind === 'claude' && started ? [{ kind: 'item', id: 'start-over', label: START_OVER.copy.action, icon: RotateCcw, disabled: !nothingSaid || live, description: nothingSaid && !live ? START_OVER.copy.menuHint : START_OVER.copy.menuNotEmpty, onSelect: () => void actions.startChatOver(sessionId).catch(() => undefined) } satisfies MenuEntry] : []),
    ...pick('archive'),
    { kind: 'separator', id: 'sep-1' },
    // ticket 304: the transcript from the app's history, and the session as Markdown from the CLI's own transcript (whole, last answer, last turns; tool work on request).
    ...pick('copyTranscript', 'copyMarkdown', 'copyAnswer', 'runShell'),
    // ticket 304: the terminal this chat is shown in (Terminal view, or Antigravity, which is only a terminal): its text, plain.
    ...(terminalId && terminals ? [{ kind: 'item', id: 'copy-terminal', label: 'Copy terminal output', icon: Copy, keys: keysFor('terminal.copyOutput'), submenu: terminalCopyEntries(terminals, terminalId), onSelect: () => undefined } satisfies MenuEntry] : []),
    // ticket 231: the same choices as the width button next to this menu.
    { kind: 'item', id: 'chat-width', label: 'Chat width', icon: MoveHorizontal, keys: keysFor('chat.width'), submenu: widthEntries, onSelect: () => undefined },
    // ticket 247: how much of Claude's work shows (this chat); Expand all / Collapse all once there are folds to act on.
    { kind: 'item', id: 'detail-level', label: DETAIL_LEVEL.copy.menu, icon: ChevronsDownUp, keys: keysFor('detail.cycle'), submenu: detail.level, onSelect: () => undefined },
    ...detail.all,
    // ticket 7: pop the chat out into its own window (composer and approvals go with it), or, there, dock it back. ticket 115: Show terminal / Show chat is the Chat | Terminal switch.
    ...pick('popOut', 'dockBack', 'showTerminal', 'showChat'),
    // ticket 202: fast mode and output style; ticket 473: always listed, dimmed with the reason where the CLI or model has none.
    ...chatOptionEntries,
    // ticket 201: MCP servers are a Claude Code feature; the list needs the chat to be running. Ticket 473: dimmed with the reason on other CLIs.
    standardEntry(cli, 'mcp', { kind: 'item', id: 'mcp', label: MCP.copy.menuEntry, icon: Plug, disabled: !live, description: live ? 'State, Reconnect, Turn on or off' : MCP.copy.needsRunning, onSelect: () => setMcpOpen(true) }),
    // ticket 63: phone access is Claude Code Remote Control; ticket 473: dimmed with the reason on other CLIs.
    standardEntry(cli, 'phone', { kind: 'item', id: 'phone', label: 'Allow phone access', icon: Smartphone, checked: phoneOn, disabled: !started || !phoneCap.enabled,
        ...(!phoneCap.enabled ? { description: phoneCap.note ?? '' } : started ? {} : { description: 'After the first reply' }), onSelect: () => void actions.setPhoneAccess(sessionId, !phoneOn) }),
    // Fallback when the chat can't share itself (older Claude Code): continue in a terminal with Remote Control on.
    standardEntry(cli, 'phoneTerminal', { kind: 'item', id: 'phone-terminal', label: 'Continue on phone via terminal', icon: Smartphone, disabled: !started || !phoneCap.enabled,
      description: !phoneCap.enabled ? (phoneCap.note ?? '') : started ? 'Terminal with Remote Control' : 'After the first reply', onSelect: () => handoff.confirm(() => void actions.openTerminal(sessionId, { remoteControl: true })) }),
    // ticket 529: "Open in terminal" (a second way to hand the chat to its CLI) is gone: Show terminal above is the Chat | Terminal switch as a menu action.
    // ticket 115 / ticket 293: how new chats open in this project: the effective rule and where it comes from, then the project's own choice.
    // Claude only (the rule is per project and per Claude chat): the header's Chat | Terminal itself is offered by every CLI that can resume (ticket 468); a terminal-only CLI (Antigravity) never offers the chat view.
    // ticket 632: the four choices live one level down (one row here, the effective rule as its description), so the menu no longer opens
    // scrolled down to the checked choice and Rename, Pin and Stop are on screen at 1440x900.
    ...(session.kind === 'claude' && project ? [
      { kind: 'separator', id: 'sep-surface' } satisfies MenuEntry,
      { kind: 'item', id: 'surface', label: OPEN_MODE.copy.menuSection, icon: SquareTerminal, description: OPEN_MODE.copy.effective(resolvedSurface, resolvedSource), onSelect: () => undefined, submenu: [
        ...(OPEN_MODE.ids.map((v) => ({
          kind: 'item', id: `surface-${v}`, label: OPEN_MODE.copy.always[v],
          checked: projectMode === v,
          onSelect: () => setProjectSurface(project.id, v),
        } satisfies MenuEntry))),
        { kind: 'item', id: 'surface-follow', label: OPEN_MODE.copy.followSettings, checked: projectMode === undefined,
          description: `Settings: ${OPEN_MODE.labels[surfaceDefault]}`, onSelect: () => setProjectSurface(project.id, null) } satisfies MenuEntry,
      ] } satisfies MenuEntry,
      { kind: 'separator', id: 'sep-surface-end' } satisfies MenuEntry,
    ] : []),
    // ticket 632 (H4): the context panel (figure, map, Compact now) is always reachable here; dimmed with the reason while there is no figure (ticket 473).
    ...(cli ? [contextEntry()] : []),
    ...(chatTasks(store.getState().messages[sessionId] ?? EMPTY_MESSAGES).length > 0 ? [{ kind: 'item', id: 'background-jobs', label: TASKS_CHIP.menu, icon: Layers, onSelect: () => setJobsOpen(true) } satisfies MenuEntry] : []),
    ...(rules && rules.channel !== 'none' ? [{ kind: 'item', id: 'working-rules', label: WORKING_RULES.disclosure.title, icon: ScrollText,
      description: rules.enabled ? WORKING_RULES.disclosure.on : WORKING_RULES.disclosure.off, onSelect: () => { if (rules.enabled) setRulesOpen(true); else actions.openSettings('rules'); } } satisfies MenuEntry] : []),
    { kind: 'item', id: 'closing-help', label: CHAT_STOP.closing.menu, onSelect: () => closingHelp.show() },
    ...pick('copyId', 'copyResume'),
    // Decision D4: the session's folder in any installed editor, config order; Finder is Reveal in Finder.
    ...(project ? [{ kind: 'separator', id: 'sep-open-in' } satisfies MenuEntry, ...openIn(project.path)] : []),
  ];
  };

  return (
    // Embedded in a window's <header> it is a group: a nested <header> would be a second banner landmark.
    <Row ref={rowRef as never} aria-label="Chat" role={embedded ? 'group' : undefined} data-embedded={embedded || undefined}
      className={embedded ? 'flex min-w-0 flex-1 items-center gap-2' : 'flex h-row-slim shrink-0 items-center gap-2 border-b border-border px-3'}>
      <div className="flex min-w-0 flex-1 items-center gap-1 text-sm">
        {place ? <Truncate text={projectLabel(place)} className="max-w-1/3 shrink-0 text-muted-foreground" /> : null}
        {place ? <span aria-hidden className="text-muted-foreground">/</span> : null}
        {editing ? (
          // ticket 180: the field opens with the FULL text behind a shortened title; leaving it as is renames nothing.
          <TitleEditor className={noDrag} initial={session.titleFull ?? title} onDone={(next) => { setEditing(false); if (next !== null && next.trim() !== (session.titleFull ?? title)) void sa.renameSession(sessionId, next); }} />
        ) : (
          <Tooltip label="Rename" keys={keysFor('session.rename')} side="bottom" className="min-w-0">
            {/* A long title ellipsizes (full text on hover) so the menu chevron and chips stay on screen. */}
            <button type="button" aria-label={`Rename chat: ${title}`} onClick={() => setEditing(true)}
              className={cn('inline-flex h-control-xs min-w-0 items-center rounded-md px-1 font-medium text-foreground/90 transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', noDrag)}>
              {/* ticket 632 (H8): the header has room now, so it shows the whole title (first line), ellipsised only by width. */}
              <Truncate text={session.titleFull?.split('\n').find((l) => l.trim() !== '')?.trim() || title} full={session.titleFull} />
            </button>
          </Tooltip>
        )}
        {editing ? null : (
          <IconButton label="Chat menu" size="xs" variant="ghost-muted" className={noDrag} aria-haspopup="menu" aria-expanded={menuOpen} onClick={(e) => { menuAnchor.current = e.currentTarget; setMenuOpen(!menuOpen); }}>
            <ChevronDown />
          </IconButton>
        )}
      </div>
      {rowW !== null && rowW < TURN.headerHideBelow ? null : <TurnTag info={turn} variant="header" column={multi && !focused} now={turnNow} className={noDrag} compact={rowW !== null && rowW < LAYOUT.headerPhoneLabelMinWidth} />}
      {multi && !focused && pendingHere > 0 ? (
        // Icon and count only: a column header is crowded, and the title must keep its room.
        <span data-testid="column-pending" role="img" aria-label={`${NEEDS_YOU.label} (${pendingHere})`} className={cn(chip, 'shrink-0 gap-0.5 bg-warning-surface px-1 tabular-nums text-warning-foreground')} title="This chat is waiting on you">
          <ShieldAlert aria-hidden />{pendingHere}
        </span>
      ) : null}
      {/* ticket 147: the running cost only for a metered account (API key, Bedrock, Vertex, gateway). On a subscription the
          chat is included in the plan: no dollar figure, and the context meter beside this says what is in context.
          totalTokens is every turn's input + output summed (each turn re-sends the conversation), so it is labelled
          "processed", never shown as if it were the context size. */}
      {usage && metered ? (
        <span data-testid="session-usage" className={cn(chip, 'tabular-nums')}
          title={hasCost(usage)
            ? `This chat so far: ≈ ${formatUsd(usage.totalCostUsd)} (the CLI's API-equivalent estimate, not a bill). ${formatTokens(usage.totalTokens)} tokens processed across all turns: each turn re-sends the conversation, so this grows much faster than the context. Each turn shows its share on hover: on Worked for…, or under a text-only answer.`
            : `This chat so far: ${formatTokens(usage.totalTokens)} tokens processed across all turns (this CLI reports no cost estimate). Each turn re-sends the conversation, so this grows much faster than the context.`}>
          {hasCost(usage) ? `≈ ${formatUsd(usage.totalCostUsd)}` : `${formatTokens(usage.totalTokens)} processed`}
        </span>
      ) : null}
      {toggle.state !== 'hidden' ? (
        // ticket 115 / ticket 468: Claude, Gemini, Grok and Cursor chats can run in their own CLI (same conversation); the switch says why when it cannot yet.
        // ticket 577: one line always (the control wraps by default, and two lines made the header taller than its row, over the transcript at narrow widths); the title gives way instead.
        <Segmented<ChatSurface> label="Show this chat as" className={cn('shrink-0 flex-nowrap', noDrag)} value={chatTerm ? 'terminal' : 'chat'}
          options={[{ value: 'chat', label: 'Chat', hint: 'The chat view' }, { value: 'terminal', label: 'Terminal', hint: toggle.state === 'disabled' && !chatTerm ? toggle.reason : toggle.hint, disabled: toggle.state === 'disabled' && !chatTerm }]}
          onValueChange={(v) => {
            if (v === 'terminal' && !chatTerm) {
              if (started && !session.handedOff) handoff.confirm(() => void actions.openChatTerminal(sessionId));
              else void actions.openChatTerminal(sessionId);
            } else if (v === 'chat' && chatTerm) void actions.returnToChat(sessionId);
          }} />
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
        <ContextMeter sessionId={sessionId} open={contextOpen} onOpenChange={setContextOpen} anchor={moreRef} />
      </span>
      {/* ticket 632 (H7): no width button here: ⌃⌘W and the chat menu's Chat width set it (a hidden header puts the button in the composer). */}
      {/* ticket 58: no model / mode chips here — the composer right below shows (and changes) both. */}
      <span ref={moreRef} className="inline-flex shrink-0">
        <DropdownMenu label="Chat" align="end" openOn="first" descriptions="tooltip" entries={menuOpen ? tidyChatMenu(buildEntries()) : []} anchorRef={menuAnchor} open={menuOpen} onOpenChange={setMenuOpen}
          trigger={(p) => <Button {...p} aria-label="More chat actions" size="xs" variant="ghost-muted" className={cn('size-control-xs px-0', noDrag)}><Ellipsis /></Button>} />
      </span>
      {rules && rules.channel !== 'none' && rulesOpen ? <RulesDialog rules={rules} open onOpenChange={setRulesOpen} /> : null}
      {/* No room for the approvals rail: its list is a button in the focused column's header. */}
      {multi && focused && scope && !scope.rail ? <NeedsYouSheet projectId={session.projectId} /> : null}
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
}
