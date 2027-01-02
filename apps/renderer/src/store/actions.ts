import { startSignIn } from '../accounts/signin';
import { draftPartsOf } from '../composer/paste';
import { handBack, hasRoom } from '../attachments/draftInsert';
import { basename } from '../lib/fileUrl';
import { stashPush } from '../composer/stash';
import { useAnswered } from '../inbox/answered';
import { useDismissedErrors } from './dismissedErrors';
import { SANDBOX_NAMING } from '@idx/protocol/config';
import { nameHintOf } from '@idx/protocol/name-hint';
import type { AllChatsFilter } from '#config';
import { ACTION_COPY, GROUPS, COMPOSER, EFFORT_ONLY_KINDS, CHAT_ACTIONS, FOCUS_KEYS, LIBRARY, OUTPUTS, QUOTE, SEARCH, SEND_AND_NEW, SEND_LATENCY, SHELL_MODE, PROJECT_MOVE } from '#config';
import { AGENT_CHOICE_LABEL, CLOSE_MANY, EDIT_PROMPT, OUTSIDE_CHATS, PERMISSION_MODE_IDS, GLOSSARY, CLAUDE_CLI, OPENCODE_CLI, KIMI_CLI, FOLDER_DROP, PROJECT_CLOSE, GEMINI_CLI, GROK_CLI, GROK_ERRORS, CURSOR_CLI, LIFECYCLE, RENDERER, REWIND, SENDING, sendingCopyFor, SIDEBAR_NAV, START_OVER, STOPPED_ASK, LAST_USED, AGENT_PRESENCE, agyPermissionModes } from '#config';
import { markChatSwitch } from '../obs/obs';
import { resolveSettingsTarget, type Reveal, type SettingsTarget } from '../settings/routes';
import { useSettingReveal } from '../settings/reveal';
import { isReportUrl, notePageAsked } from '../panel/reportsModel';
import { askCloseAll, openPageForChat } from '../openNow/helpers';
import { finishedChats, panelTerminals } from '../openNow/model';
import { askPutAwayFinished } from '../openNow/state';
import type { ChatOptions, EffortId, Message, Permission, Profile, Project, RewindMode, RewindResult, Session } from '../host/rpc';
import { withModels } from '../composer/switcher/carry';
import type { AttachmentRef, HostClient, RpcMap, OutsideChat, OutsideCli, PanelTab, PermissionAnswerExtra, PermissionDecision, PermissionMode, PhoneState, SendDelivery, TerminalChat } from '../host/rpc';
import { type DockedView, preload, type ViewSpec } from '../host/preload';
import { claudeNotFoundDetail, cliNotFound, isConnectionClosed, isTimedOut, isUnsent } from '../host/client';
import { plural } from '../lib/format';
import { uid } from '../lib/uid';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { useHostUi } from '../host/hostSession';
import { dismissSessionToasts, toast } from '../ui/Toast';
import { redactCliOutput } from '@idx/protocol/observability';
import { plainSendFailure, plainStop } from '../lib/plainError';
import { useCloseConfirm, useMoveConfirm } from '../shell/closeProjectConfirm';
import { checkChats } from '../shell/restartSheetState';
import { isChatStopped } from '../chat/stoppedAsk';
import { parseQuestions } from '../chat/toolSteps';
import { clearAnswerDraft, clearQuestionDrafts } from './answerDrafts';
import { markAnsweredHere, unmarkAnsweredHere } from './answeredHere';
import { clearTyped, typedId } from './typedDrafts';
import { archiveNeighbour } from '../sidebar/chatOrder';
import { isAdopting, nextWindowRev, seenWindowSeq, windowRevFailed } from './adoptEcho';
import { closeTry, isTryLane } from '../compare/tryHide';
import { isSummaryHit } from '../browse/allChats';
import { warmChat } from './chatWarm';
import { loadMessages, loadSessions, loadUntilMessage, profilesPatch } from './hydrate';
import { agentOf, bypassConfirmed, modeForProject, pickMode, rememberMode, resolveMode, type ModeAgent } from './modes';
import { carryChips, chipsOf, type DraftChips } from './draftCarry';
import { draftMemory } from './restoreMemory';
import { carryOnSwitch } from './cliSwitch';
import { type ChatSurface, rememberSurface, surfaceForProject, usePrefs, tuned } from '../theme/prefs';
import { chatTerminalTab, noMessageBoxReason } from '../chat/chatTerminalTab';
import { copyText } from '../lib/clipboard';
import { VIEWER } from '@idx/protocol/config-viewer';
import { askOwner, viewOwner, revealElsewhere } from '../attachments/viewAsk';
import { agentChoiceOf, canStartInTerminal, terminalStartProfile, isAntigravity, isAntigravityAgent, newChatAccount, profileForProject, rememberProfile, sortProfiles } from './profiles';
import { recoverDraft, markWorking, setDraftStartFailure } from '../startfailure/failedStarts';
import { listFor, modelStillListed, preferredModel, rememberModel } from '../composer/modelPrefs';
import { pendingCopyChoice } from '../composer/copyChoiceMemory';
import { appMasterIdOf, masterIdOf } from '../master/masterId';
import { chatOptionsForProject, rememberChatOptions } from '../composer/chatOptionsPrefs';
import { chatOfPaneKey, filesViewOf, paneKey, usePaneStore } from '../panes/paneStore';
import { nothingOpened } from '../details/memoryShown';
import { type FilesViewName, paneOfTab, viewOfTab } from '../panes/filesViews';
import { allPanes, closePane, hasPane } from '../panes/paneLayout';
import { detailsMemory } from '../details/detailsMemory';
import { closePanelTab, type CloseStep, type FocusPane, nextClose, notePane } from './closeFocused';
import { focusAreaItem, frontPanelTab, holdPanelFocus, noteNothing } from './focusAreaUi';
import { newTarget } from './newByFocus';
import { applyManualOrder, moveWithin, pruneManual, type MoveTo } from '../sidebar/manualOrder';
import { isChatWaiting, nextWaiting, prevWaiting } from './needsYou';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { landOn, nextReview, reviewRows, useReview } from '../work/review';
import { type Reading, readingState } from './reading';
import { byPinRank, closesOnArchive, focusedProjectId, homeTargetProject, isListedProject, isQuickChat, isSandbox, isUnread, poppedSession, popOutSpecOf, projectChats, projectLabel, projectOfChatInFront, sessionLabel, selectActiveSessionId, selectPanelOpen, stripOrder, thisProjectId, windowPlaces } from './selectors';
import type { ResizablePart } from '../shell/layout';
import { currentPlace, isStartPlace, moveTo, placeIsOpenable, recordPlace, stepTarget } from './chatHistory';
import { addChat, arrangeChats, type ArrangeMode, type Edge, moveChat, type Place, placeChatAt, plain, type Spot } from './placement';
import { columnsFromSaved, columnsOf, columnsToSaved, reconcileColumns, visibleSlots, withChatInColumn, withoutColumn, type ColumnsState } from './columns';
import type { ArchivedRead, BrowserSpec, CarriedChat, ClosedEntry, DiffTarget, Draft, IdxState, IdxStore, NavState, PaletteScope, RememberDraft, TerminalTab } from './store';
import { SIGN_IN_SWITCH } from '@idx/protocol/config-start-failure';
import { engineBack, useEngine } from '../app/engine';
import { addOutgoing, adoptFailedOutgoing, dropArrived, holdFailedOutgoing, loadFailedOutgoing, moveOutgoing, patchOutgoing, removeOutgoing, saveFailedOutgoing, type Outgoing } from './outgoing';
import { newClientId } from '@idx/protocol/client-id';
import { preloadBrowserView, preloadTerminalView } from '../app/lazySurfaces';
import { focusAsk, takeTerminalKeys } from '../ui/focusPolicy';
import { PANEL_TERMINAL_INPUT, terminalInput } from '../terminal/terminalInput';
import { isOpeningByApp, openedByApp } from '../usage/UsageTimelineRecorder';
import { QUICK_ENTRY } from '@idx/protocol/config-quick-entry';

/** ticket 1874: a message's `clientId` is a uuid; anything else is a bubble an older build saved. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ticket 1908: a chat that was made while its first message did not reach it. */
export interface StartAgain { sessionId: string; id: string }
export type BackgroundStart = { ok: true; sessionId: string } | { ok: false; reason: string; again?: StartAgain };

/** ticket 199: 'queue' = Send mid-turn (folded in at the next step), 'now' = Send now (cuts the reply being written), 'redirect' = stop, then send. */
export type SendMode = 'send' | 'queue' | 'now' | 'redirect';
/**
 * ticket 46: whether a prompt left the composer. When it did not, the composer puts it back (a prompt is never lost);
 * `cliMissing` = the host found no Claude Code (or, Gemini parity, no Gemini CLI), shown inline with install / set-path actions instead of a toast.
 * ticket 663: `kept` = the message's bubble stays in the chat, marked not sent, with Retry and Edit (so the composer does not take it back too).
 */
export type SendResult = { sent: true; /** The chat it went to. */ sessionId?: string } | { sent: false; cliMissing: boolean; error?: string; kept?: boolean };
/** ticket 165: how an open is placed: default (focus if open, else a tab here), newWindow (⌘↵ / ⌘-click), bringHere (⌥↵ / ⌥-click). */
export type OpenMode = 'default' | 'newWindow' | 'bringHere';

export interface Actions {
  /** ticket 7: pop a view out into its own window (one window per view: popping it again jumps to it). */
  popOut(spec: ViewSpec): Promise<void>;
  /** ticket 7 ⌥⌘N: pop out the chat in front. */
  popOutChat(): Promise<void>;
  /** ticket 7: dock a popped-out view back (by id), or, in a view window, everything it shows (⌥⌘B). */
  dockBack(viewId?: string): Promise<void>;
  /** ticket 7: a view docked into this window: bring its project, session or panel tab forward. */
  adoptDockedView(view: DockedView): Promise<void>;
  openProject(projectId: string): Promise<void>;
  selectSession(projectId: string, sessionId: string | null): void;
  /** Opens the session, loads history back to `messageId` and asks the transcript to scroll to and highlight it. */
  revealMessage(hit: { projectId: string; sessionId: string; messageId: string; ts: number; term?: string }): Promise<void>;
  /** ticket 1936: the same for the chat already in front, in this window (⌘F's earlier matches): nothing is moved or selected. */
  revealHere(hit: { sessionId: string; messageId: string; ts: number; term?: string }): Promise<void>;
  /** ticket 2004: ⌘F on a long chat: put the row holding this message on screen; `nth` is which of its matches. */
  findHere(hit: { sessionId: string; messageId: string; ts: number; hits: readonly { messageId: string; n: number }[]; nth: number }): Promise<void>;
  /** `as`: ticket 115: open it in the chat view or as `claude` in the chat column's terminal (default: the project's choice). */
  newSession(opts?: { as?: ChatSurface }): Promise<Session | null>;
  /** ticket 461 ⌘T: a new item of the kind that has focus (terminal tab, Browser tab), else a new chat (`newSession`). See store/newByFocus.ts. */
  newInFocus(pane: FocusPane, kind?: PanelTab | null): Promise<void>;
  /** ticket 115 / ticket 476: ⌥⌘T "New chat in terminal": opens the blank terminal draft on the CLI last started in a terminal (nothing is created). */
  newTerminalChat(): Promise<Session | null>;
  /** ticket 423 / ticket 476: Start on that draft: creates the session of the draft's CLI (Claude, Grok or Cursor) and its terminal. */
  startTerminal(): Promise<Session | null>;
  /** ticket 423: an explicit "Start in the Claude terminal" click: the same, on a Claude account. */
  startClaudeTerminal(): Promise<Session | null>;
  /** ticket 423: turn a blank terminal draft into the chat composer (still nothing created). */
  switchDraftToChat(): void;
  /** ticket 1707: the Harness picker's "Opens as: Terminal" on a draft whose CLI can start in a terminal (still nothing created). */
  switchDraftToTerminal(): void;
  /** ticket 275: opens Antigravity (agy) in a terminal chat for the draft's Antigravity account. Nothing is typed for the user. */
  startAntigravity(): Promise<Session | null>;
  /** ticket 275: ⌘K / New Antigravity chat: a draft on the last-used (else the built-in) Antigravity account, ready for Open Antigravity. */
  newAntigravityChat(): Promise<void>;
  /** ticket 115: show this Claude chat as its terminal (the CLI resumes it; one writer at a time) in the chat column. */
  openChatTerminal(sessionId: string): Promise<void>;
  /**
   * ⌘N / New chat. Without a prompt it creates NOTHING (Polish A, the Claude Desktop pattern): the window goes to the
   * Home composer, focused, and the quick chat and its folder (`<date>-<first words>-<id>`) are made when the first
   * prompt is sent, so an abandoned ⌘N leaves no empty chat or folder behind. With `firstPrompt` it starts the chat now.
   */
  newChat(firstPrompt?: string): Promise<Session | null>;
  /** ticket 2003: the New chat button: in the project of the chat in front, else with no project (⌘N is always no project). */
  newChatHere(): Promise<void>;
  /**
   * ticket 76 the one open rule, for every place (folder, sandbox, quick chat): open in another window → that window comes
   * forward; else here (a main window) or in a new window (a project's own window). Selects `sessionId`, else its newest.
   */
  openChat(projectId: string, sessionId?: string, mode?: OpenMode): Promise<void>;
  /** Decision D5: ⌃` shows / hides the terminal drawer under the chat (in the project folder); hiding refocuses the composer. */
  toggleDrawer(): void;
  /** The drawer's terminal for this project, created on first use (the drawer asks when it shows a project without one). */
  ensureDrawerTerminal(projectId: string): void;
  /** Drawer height (px), live while dragging; written with the window layout on release. */
  setDrawerHeight(px: number): void;
  /** ⤢: the drawer's terminal becomes a right-panel terminal tab (same PTY); the drawer hides. */
  moveDrawerToPanel(): void;
  /**
   * ticket 108 Keep as project: the sandbox's folder moves to a folder the user picks (the dialog starts in ~/code, else ~)
   * and it becomes a regular project; every chat keeps working (the host moves the CLIs' session stores with it).
   */
  keepProject(projectId: string): Promise<void>;
  /** ticket 108 Discard: a sandbox goes to the Archive (Undo in the toast); it is deleted only from the archived projects on Projects. */
  discardProject(projectId: string): Promise<void>;
  /** Display name only (the folder is not moved); shown at once, restored if the host refuses. */
  renameProject(projectId: string, name: string): Promise<void>;
  /** Hides the tab (the folder is kept) with an Undo toast; the active tab moves to a neighbour. */
  archiveProject(projectId: string): Promise<void>;
  /**
   * Polish A: takes the tab out of THIS window's strip only. Nothing is archived or stopped: its chats keep
   * running on the host and it stays in Home's recents and ⌘K. ⌘⇧T brings it back in the same slot.
   */
  closeProject(projectId: string): void;
  /** ticket 598: ask to close the project's browser tabs, terminals and dev servers (the confirm names them); says so when none is open. */
  closeAllOpen(projectId: string): void;
  /** ticket 598: ask to put away the project's finished chats (the confirm shows the count); says so when there are none. */
  putAwayFinished(projectId: string): void;
  /** ticket 415: the close itself, after the question a project with working or waiting chats asks once. Toast with Undo (position and active state come back). */
  closeProjectNow(projectId: string): void;
  /** ⌘⇧T: the last closed tab or popped-out view in this window; with none left, the last closed window. */
  reopenClosed(): Promise<void>;
  /** Trimmed; blank or unchanged titles send nothing. Shown at once, restored if the host refuses. */
  renameSession(sessionId: string, title: string): Promise<void>;
  /** Pinned rows float to the top of their sidebar group and never settle; persisted on the host. */
  setPinned(sessionId: string, pinned: boolean): Promise<void>;
  /** session.fork, then opens the fork. */
  forkSession(sessionId: string): Promise<Session | null>;
  /**
   * ticket 227: Rewind to a prompt. A conversation rewind opens the new chat with the prompt back in its message box;
   * a code-only rewind stays in the chat. Says what happened (files restored) or why it could not. Null on failure.
   */
  /** ticket 1183 (UX-31): `opts.resend` sends that text as the next message of the new chat, in place of putting the old prompt back in its box. */
  rewindTo(sessionId: string, messageId: string, mode: RewindMode, opts?: { resend?: string }): Promise<RewindResult | null>;
  /**
   * Hides the row at once with an Undo toast; `session.archive` (which stops the driver) is sent only
   * when the Undo window closes, so Undo never has to restart a turn. dispose() flushes it.
   */
  archiveSession(sessionId: string): void;
  /** ticket 53 ⌘W: closes what has focus, one step of the chain in store/closeFocused.ts. Never deletes anything. */
  closeFocused(pane: FocusPane, stripProjectId?: string | null, kind?: PanelTab | null): Promise<CloseStep['do']>;
  /** ticket 53: a Browser or Terminal tab the user closed, so ⌘⇧T can bring it back. */
  noteClosed(entry: ClosedEntry): void;
  /** Back to the chat with the composer focused (⌘L). */
  focusComposer(): void;
  /** ticket 217: open a chat of the front project in a new column beside the focused one (a chat already in a column is just focused). Without room for two columns it opens as usual. */
  openInColumn(sessionId: string, alsoSessionId?: string): void;
  /** ticket 217: bring a chat of the front project into view: focus its column, else open it in a new column when there is room, else open it as usual. */
  showChat(sessionId: string): void;
  /** ticket 217 ⌥⌘C: a new (draft) chat in a new column, composer focused. Without room for columns it is New chat. */
  newColumn(): void;
  /** ticket 217: close a column (default: the focused one). The chat keeps running and stays in the sidebar; the last column never closes. */
  closeColumn(index?: number): void;
  /** ticket 217: make column `index` the focused one (a pointer or caret went into it); `composer` also puts the caret in its composer (the keyboard path). */
  focusColumn(index: number, opts?: { composer?: boolean }): void;
  /** ticket 217 ⌥⌘← / ⌥⌘→: the neighbouring column on screen takes focus, caret in its composer. */
  moveColumnFocus(dir: -1 | 1): void;
  /**
   * ticket 298: move the thing that has focus one place left (-1) or right (+1): the focused chat column; in the right panel the open
   * Terminal tab; else the project tab in front. Nothing is closed or archived; the order is saved with the window.
   */
  moveTab(dir: -1 | 1, pane?: FocusPane): void;
  /** ticket 217: the front project's column widths (relative weights, one per column; undefined = equal). */
  setColumnWeights(weights: number[] | undefined): void;
  /** ticket 217: how many columns the area has room for (measured by the columns view). */
  setColumnFit(fit: number): void;
  /** The chat area's size (measured by the columns view); null = chats cannot stand together here. */
  setChatArea(area: { width: number; height: number } | null): void;
  /** Put a chat of the front project (null = its new chat) at an edge of slot `at`, or in its middle (swap, or open there instead). False = refused, nothing changed. */
  placeChat(chat: string | null, at: number, spot: Spot): boolean;
  /** All open chats side by side, stacked or in a grid. */
  arrangeChats(mode: ArrangeMode): void;
  /** Move slot `index` (default: the focused one) one place to that side. */
  moveChatTo(edge: Edge, index?: number): void;
  /** Keep a layout whose dividers were dragged. */
  setChatPlace(place: Place): void;
  /** Slot `index` (default: the focused one) fills the view, or all open chats come back. */
  toggleFillChat(index?: number): void;
  /** Appends `text` (e.g. `@src/a.ts`) to the composer and focuses it. */
  /** `command`: the text is a slash command, so it goes in front of what is already typed. */
  mentionInComposer(text: string, opts?: { command?: boolean }): void;
  /** Adds files to the composer's attachments (Browser ▸ Attach page screenshot) and focuses it. */
  attachToComposer(paths: string[], skipped?: number): void;
  /** ticket 1879: `text` goes into chat `sessionId`'s message box as a Markdown quote above the caret. */
  quoteInComposer(sessionId: string, text: string): void;
  /** ticket 1933: go to another chat and quote there; with no message box for it, the words are copied. */
  quoteIntoChat(projectId: string, sessionId: string, text: string): Promise<void>;
  /** A dev server printed this URL in one of the project's terminals; a new URL un-dismisses. */
  /**
   * ticket 456 Projects (⌘0, ⌘⇧H, the launch page): the full-width table of every project and the chats with no project. Nothing is
   * in front, the strip keeps its tabs. A project's own window has no such page: it opens the project switcher.
   */
  openProjects(): void;
  /** ticket 727: Home, like Projects: nothing in front, the tabs stay. */
  openHome(): void;
  /** ticket 697: Back (-1) / Forward (1) through the chats and projects this window opened. False when there is nowhere to go. Never reorders the sidebar. */
  historyStep(dir: -1 | 1): boolean;
  /** ticket 66: merge into this window's navigation state (persisted with the layout). */
  setNav(patch: Partial<NavState>): void;
  /** ticket 66: expand or collapse a project in the sidebar. */
  toggleExpanded(projectId: string, open?: boolean): void;
  /**
   * ticket 66: the project in its own window. Open in another window: that window comes forward. Else it moves (or, when no
   * window holds it, opens) into a new window; the only project of this window just comes to the front here.
   */
  openProjectWindow(projectId: string): Promise<void>;
  /** Ticket 719: move a detached window's project back into the main window. */
  reattachProject(projectId: string): Promise<void>;
  /** ticket 165: Bring Here (⌥↵ / ⌥-click): a project open in another window MOVES into this one (never copied); a locked window asks to unlock. */
  bringProjectHere(projectId: string): Promise<void>;
  /** ticket 165: lock this window to its one project (opt-in) or unlock it; refreshes the lock map. */
  setWindowLocked(locked: boolean): Promise<void>;
  /** ticket 165: the project the unlock question is about (null closes it). */
  askUnlock(projectId: string | null): void;
  /** ticket 165: "Unlock and move": unlocks this window and takes the project. */
  unlockAndMove(projectId: string): Promise<void>;
  refreshWindowLocks(): Promise<void>;
  /** ticket 113: "Open terminal here" from any place's menu (same open rule; another window holding it comes forward). */
  openTerminalIn(projectId: string): Promise<void>;
  /** ticket 63 / ticket 113: the Import from terminal… dialog for this project (null closes it). */
  openImport(projectId: string | null, focus?: { cli: OutsideCli; nativeId: string }): void;
  /** ticket 716: a chat started elsewhere: open the chat that holds it, else adopt it (the next send resumes it), then open it. */
  /** ticket 1405: `quiet` = no error toast (the caller falls back to the Started elsewhere dialog, which says why). */
  openOutsideChat(chat: Pick<OutsideChat, 'projectId' | 'cli' | 'nativeId'>, opts?: { quiet?: boolean }): Promise<boolean>;
  /**
   * ticket 112 long lists, never a modal: a project's (or quick chats') All chats page in this window's main area; All
   * projects goes to Home's full project list (a project's own window: the ⌘K switcher). null leaves the page.
   */
  openBrowser(spec: BrowserSpec | null): void;
  /** ticket 1264: the All chats page in this window's main area, every chat in every project, optionally starting on one project. */
  openAllChats(projectId?: string | null, filter?: AllChatsFilter, opts?: { noProject?: boolean; query?: string }): void;
  /** The Outputs page: one project, or every project when `projectId` is omitted. `focusId` selects a file. */
  openOutputs(projectId?: string | null, focusId?: string | null): void;
  /** A new chat in the file's project, with the file's text in the box. Nothing is sent. */
  continueFromOutput(id: string): Promise<void>;
  /** ticket 76: pin a project (to the end of Pinned) or unpin it; shown at once, restored if the host refuses. */
  pinProject(projectId: string, pinned: boolean): Promise<void>;
  /** ticket 76: move a pinned project up (-1) or down (+1) in Pinned's manual order. */
  movePinnedProject(projectId: string, delta: -1 | 1): Promise<void>;
  /** ticket 298: move a pinned project inside Pinned (saved on the host, so every window agrees). */
  movePinnedProjectTo(projectId: string, to: MoveTo): Promise<void>;
  /**
   * ticket 298: move an item by hand inside its group: `visible` is the group as shown now. Active projects and each project's chats keep a
   * manual list per window (saved with the layout); items never moved keep the recency order; nothing is archived or deleted.
   */
  moveManual(list: { kind: 'projects' } | { kind: 'quick' } | { kind: 'chats'; projectId: string }, visible: readonly string[], id: string, to: MoveTo): void;
  /** ticket 66: a new chat in this project (focuses the project's window when another window holds it). */
  newChatInProject(projectId: string): Promise<void>;
  /** ticket 1587 slice 2: the project's Master row: opens its master chat, or (none yet) a draft whose first send creates it. */
  openMaster(projectId: string): Promise<void>;
  /** ticket 1563: the sidebar's pinned "Master · all projects" row: opens the app-level master chat when it exists; else Home, where its box makes it on the first send (no session before). */
  openAppMaster(): Promise<void>;
  /** Slice 4: the Home box. The first send makes the app-level master from the Home pickers and opens it; later ones send to it and open it. */
  askAppMaster(text: string, attachments?: AttachmentRef[]): Promise<SendResult>;
  /** The In chip on a new chat. `null` is No project. Nothing is created until the first send. */
  /** `ownWords`: the box choosing keeps its own words (Quick entry): no other box's draft moves and no window comes forward. */
  placeNewChat(projectId: string | null, opts?: { ownWords?: boolean }): void;
  /**
   * ticket 104: another window asked for a new chat in `projectId`, which this window holds: once this window has booted,
   * the project comes to the front with a new chat and the caret in its composer.
   */
  startNewChatHere(projectId: string): Promise<void>;
  send(input: { text: string; attachments: AttachmentRef[]; mode: SendMode; /** ticket 1879: then at once a fresh New chat draft in the same project. */ moveOn?: boolean }): Promise<SendResult>;
  /** ticket 1908 Quick entry: a blank draft in `projectId` (null = no project) with that place's own new-chat defaults, read fresh. Asks the host nothing. */
  blankDraftIn(projectId: string | null): void;
  /**
   * ticket 1908 Quick entry: the first send of the draft in front, in the background (nothing comes forward). The same create and send as the
   * message box. The words are the caller's to keep: a failure leaves no bubble behind and says why; when the chat was made but the message
   * did not reach it, `again` sends to that chat (with the same id while the words are the same, so the host never takes it twice).
   */
  startInBackground(input: { text: string; attachments: AttachmentRef[]; again?: StartAgain | undefined }): Promise<BackgroundStart>;
  /** ticket 663: send a bubble that did not go again (its chat, or the draft it was typed in). */
  retryOutgoing(key: string, id: string): Promise<SendResult>;
  /** ticket 663: a bubble that did not go back into the message box (text and files); the bubble goes. */
  editOutgoing(key: string, id: string): void;
  /** ticket 1659: remove a bubble that did not go (store and local storage). Nothing is sent. */
  discardOutgoing(key: string, id: string): void;
  interrupt(): Promise<void>;
  /**
   * ticket 63: withdraw a queued message (sent mid-turn, not yet delivered). `edit` puts its text back into that chat's
   * composer. Resolves false when it was already delivered (nothing to undo then).
   */
  withdrawQueued(sessionId: string, messageId: string, edit: boolean): Promise<boolean>;
  /** ticket 1878: send a paused message now (the same id, so never twice); without `messageId`, every paused one, oldest first. */
  resumePaused(sessionId: string, messageId?: string): Promise<boolean>;
  /** ticket 689: Send now on one message already queued with Send (the running step moves to the background; nothing is stopped). */
  promoteQueued(sessionId: string, messageId: string): Promise<boolean>;
  /** ticket 77: the chat continues here again (its terminal tab closes; the terminal's turns are read back). */
  returnToChat(sessionId: string): Promise<void>;
  /** ticket 77: after a terminal branched the chat, continue the chat's own branch (a new chat). */
  keepChatBranch(sessionId: string, markerId: string): Promise<void>;
  /** ticket 375: the CLI has no conversation for this chat: give the same chat a fresh provider session id (title, settings and rows stay). */
  startChatOver(sessionId: string): Promise<void>;
  /** ticket 1865: the CLI refused this chat's sign-in: carry the chat on with the current one and send the unsent message once. */
  continueOnSignIn(sessionId: string): Promise<void>;
  /** The chat's own copy could not be made: start it in the project folder instead (this chat only). */
  startInProjectFolder(sessionId: string): Promise<void>;
  /** ticket 63: a terminal chat: open the chat that already holds it, else import it first, then open it. */
  openTerminalChat(chat: TerminalChat): Promise<void>;
  /** ticket 63: phone access (Remote Control) on/off for one chat; the new state lands in `phone`. */
  setPhoneAccess(sessionId: string, enabled: boolean): Promise<void>;
  /** ticket 62: stop one task (subagent, background shell, monitor) of a chat. */
  stopTask(sessionId: string, taskId: string): Promise<void>;
  /** ticket 1399: stop one program the chat started on its own (one SIGTERM to that pid; the host re-checks it is still that program). */
  stopChatAgent(sessionId: string, pid: number): Promise<boolean>;
  /** ticket 1421: the STATUS.log of one listed program, as the host read it (for the in-app Logs view). */
  readChatAgentLog(sessionId: string, pid: number): Promise<{ found: boolean; text: string; bytes: number; cut: boolean }>;
  /** ticket 399: the last lines of a running background job's output; empty when there are none (or the host cannot say). ticket 758: `cpu` is the host's latest sample. */
  jobTail(sessionId: string, taskId: string): Promise<{ lines: string[]; cpu: { pct: number; quietMs: number } | null }>;
  /** ticket 1410: the job's log for Details (the host reads only the job's own file); `reason` says why there is none. Never throws. */
  jobLog(sessionId: string, taskId: string): Promise<{ lines: string[]; reason: 'no_file' | 'refused' | 'unreadable' | 'failed' | null; truncated: boolean }>;
  /**
   * ticket 357: run a command typed in shell mode (`!`). False = it did not start (the reason is a toast: shell mode off, an approval waiting, too many running).
   * Only ever called by the person's Enter in the message box.
   */
  runShell(sessionId: string, command: string): Promise<boolean>;
  /** ticket 357: stop a running `!` command (its whole process group). */
  stopShell(sessionId: string, messageId: string): Promise<void>;
  /** ticket 200: Ctrl+B for a running foreground task (or every one when `toolUseId` is omitted). True when something moved. */
  moveToBackground(sessionId: string, toolUseId?: string): Promise<boolean>;
  answerPermission(sessionId: string, permissionId: string, decision: PermissionDecision, extra?: PermissionAnswerExtra): Promise<boolean>;
  /** False when the agent did not take it (a toast says so). */
  setModel(model: string): Promise<boolean>;
  setMode(mode: PermissionMode): Promise<void>;
  /** ticket 202: effort / fast mode / output style of the open chat (or the draft); `null` = the CLI default. Remembered per project. */
  setChatOptions(change: { effort?: EffortId | null; fastMode?: boolean | null; outputStyle?: string | null }): Promise<void>;
  /** ticket 2009: one Claude chat's summarise point; `null` = the agent's default. Never a draft's and never remembered for new chats. */
  setSummarisePoint(sessionId: string, tokens: number | null): Promise<void>;
  setDraftProfile(profileId: string, opts?: { remember?: boolean }): void;
  /** ticket 68: reload accounts after Settings ▸ Accounts changed one. */
  refreshProfiles(): Promise<void>;
  /** ticket 97: saves the model ids typed in a Gemini account's model menu (its `models` field); true when saved. */
  saveCustomModels(accountId: string, ids: readonly string[]): Promise<boolean>;
  /** ticket 97: re-reads one account (the host may have dropped a model id Gemini rejected); others are untouched. */
  refreshProfile(accountId: string): Promise<void>;
  /** ticket 68: the user confirmed a metered account (for the active project, or for the next quick chat on Home). */
  confirmMetered(profileId: string): Promise<boolean>;
  /** ticket 68 "Continue with another account…" (never automatic). */
  setSessionAccount(sessionId: string, profileId: string, meteredConsent?: boolean): Promise<void>;
  /** ticket 68: the account's CLI sign-in in a built-in terminal, with that account's env. */
  signInAccount(accountId: string): Promise<string | null>;
  /** ticket 78: the CLI's own sign-out for this account (`claude auth logout`), in a terminal tab. */
  signOutAccount(accountId: string): Promise<string | null>;
  /** ticket 1930: Changes, Reports and Opened open Files on that view; `view` picks Files' view when the tab is 'files' (else it stays). */
  openPanel(tab: PanelTab, view?: FilesViewName): void;
  /** ticket 151: a web page (or a local file:// page) in a new tab of the project's Browser panel, in front. */
  /** ticket 598: `forChat` = the chat this page is shown for; the tab the app opens is closed when that chat is put away (Labs switch). */
  openUrlInPanel(projectId: string, url: string, forChat?: string | null): void;
  /** ticket 152: a project file (path relative to the project) in the Files panel's viewer, in front. */
  /** ticket 317: `line` (1-based) scrolls the preview to that line. */
  openFileInPanel(projectId: string, path: string, line?: number): void;
  /** ticket 1331: the Files tab in front, with the tree opened down to this folder of the project (`path` is relative to it; '' = its top). */
  showFolderInPanel(projectId: string, path: string): void;
  togglePanel(): void;
  closePanel(): void;
  /** Maximize / restore the right panel; a closed panel opens maximized. */
  toggleMaximizePanel(): void;
  toggleSidebar(): void;
  /** Live size while dragging (`resizing` true) or a one-off change (keyboard nudge, reset). */
  resize(part: ResizablePart, px: number): void;
  setResizing(resizing: boolean): void;
  openDiff(target: DiffTarget): void;
  /** ticket 1165: any id, old or new (`SETTINGS_ROUTES`): Settings entries stay in Settings, 'usage' and 'time' open Activity, 'archive' opens All chats ▸ Archived. `reveal` scrolls a section or row into view. */
  openSettings(section?: SettingsTarget, opts?: { reveal?: Reveal; query?: string }): void;
  /** ticket 1165: back to the view Settings was opened from (the chat when there was none). */
  closeSettings(): void;
  /** ticket 1165: the Activity place; `region: 'time'` scrolls its Time region into view. */
  openActivity(region?: 'time'): void;
  /** The memory page. `scope` picks You or This project; omitted keeps the level already showing. */
  openMemory(scope?: IdxState['memoryScope'], projectId?: string): void;
  /** Opens the remember dialog for one message, or for a blank note from the page. */
  openRemember(draft: RememberDraft): void;
  closeRemember(): void;
  /** A note changed. The page reads again and the dialog closes. */
  touchMemory(): void;
  /** The Scheduled place: a prompt the host starts on a cadence while it is open. */
  openScheduled(): void;
  /** ticket 1792: the page "Running on this Mac". */
  openRunning(): void;
  /** ticket 1946: All chats, its Archived filter (the toast's Archive button, the project menu, ⌘K, the shortcut). */
  openArchive(projectId?: string): void;
  /** ticket 1946: Projects with the fold of archived projects open. */
  openArchivedProjects(): void;
  closeArchivedChat(): void;
  /** ticket 174: archived chats in a project (for its menu). */
  archivedCount(projectId: string): number;
  /** `scope: 'recent'` limits ⌘K to projects and chats (Home's "Open recent…"). */
  setPaletteOpen(open: boolean, scope?: PaletteScope): void;
  /**
   * ticket 109 New sandbox: an empty sandbox project ((the app owns its folder); `git init` unless `gitInit` is false, so Diff
   * works), opened like any project (same open rule), the caret in its composer.
   */
  newSandbox(opts?: { gitInit?: boolean }): Promise<void>;
  addFolder(): Promise<void>;
  /** A git URL cloned on the machine this window is using. */
  cloneUrl(url: string, parent?: string, name?: string): Promise<boolean>;
  /** ticket 99: folders dropped on the sidebar or Home's Projects become projects (the last one opens); files are refused. */
  addFolders(paths: readonly string[]): Promise<void>;
  /** Opens a terminal tab; with a session id it hands that Claude session to the CLI (terminal-only commands). */
  /** `remoteControl`: the handoff starts `claude --resume … --remote-control` (phone fallback). */
  /** ticket 2002: the new tab takes the keyboard; `keys: false` for a tab the person did not ask to look at. */
  openTerminal(handoffSessionId?: string, opts?: { remoteControl?: boolean; keys?: boolean }): Promise<string | null>;
  /** ticket 47: runs `<claude> auth login` in a built-in terminal (in a new sandbox when no project is open). */
  signInToClaude(claudePath: string): Promise<string | null>;
  /** Gemini parity: runs `<gemini>` (its own first-run sign-in picker) in a built-in terminal, like signInToClaude. */
  signInToGemini(geminiPath: string): Promise<string | null>;
  closeTerminal(projectId: string, terminalId: string): void;
  /** ticket 541: brings a project terminal to the front (the drawer, or the right panel's Terminal tab with that tab selected) without sending anything. */
  showTerminal(projectId: string, terminalId: string): void;
  jumpToNextAttention(): void;
  /** The other way around the same oldest-first list. */
  jumpToPrevAttention(): void;
  /** ticket 1903: open a finished result to look at it (its last request lands at the top). */
  reviewOpen(projectId: string, sessionId: string): void;
  /** ticket 1903: the result in front is reviewed (`later`: it stays in the list): open the next finished one. */
  reviewNext(opts?: { later?: boolean; /** The follow-up in the box has just been sent. */ sent?: boolean }): void;
  /** Clears a session's Needs-you item (it stays in the sidebar); restored if the host refuses. */
  dismissAttention(sessionId: string): Promise<void>;
  /** ticket 1879: the chat gets its New reply mark again, in every window, until it is opened next. */
  markUnread(sessionId: string): Promise<void>;
  /** ticket 1918: the finished reply was in front: no unread mark, still to review. */
  seeAttention(sessionId: string): Promise<void>;
  /** ticket 46: restart the session in front (Try again after fixing Claude Code); a missing CLI shows the notice again. */
  retrySession(): Promise<void>;
  dispose(): void;
  /** ticket 2035: these actions for a chat read beside the Inbox list: what acts on "the chat in front" acts on that chat, and what opens beside a chat opens the chat first. */
  reading(front: Reading): Actions;
}

/** Polish A: the chat in front of each tab this window holds (null entries and tabs it no longer holds left out). */
export function activeChats(s: { windowProjectIds: readonly string[]; activeSessionByProject: Record<string, string | null> }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of s.windowProjectIds) {
    const sid = s.activeSessionByProject[id];
    if (sid) out[id] = sid;
  }
  return out;
}

/**
 * ticket 1178, ticket 1265 (owner, 21 Nov: he directs agents and manages by exception): a closed panel opens on this chat's own panes, the
 * pane in front of its first stack; a chat with none opens on Details. Changes, Files and Terminal are one click away and never the default.
 */
function openingTab(s: IdxState): PanelTab {
  return usePaneStore.getState().get(paneKey(s)).columns[0]?.stacks[0]?.active ?? 'info';
}

export function createActions(client: HostClient, store: IdxStore): Actions {
  const { getState } = store;
  /** ticket 2035: set only while an action of a reader starts (never across an await): "the chat in front" is then the one being read. */
  let aim: Reading | null = null;
  const get = (): IdxState => (aim ? readingState(getState(), aim) : getState());
  /** Whatever listens to the store is told the truth, also about a change such an action makes. */
  const set: IdxStore['setState'] = (part: Parameters<IdxStore['setState']>[0]) => { const was = aim; aim = null; try { store.setState(part); } finally { aim = was; } };
  /** ticket 1930: the panel as asked for. Changes, Reports and Opened are views of Files. */
  const panelOn = (tab: PanelTab, view: FilesViewName | null = viewOfTab(tab)): { open: true; tab: PanelTab } => {
    const key = paneKey(get());
    // ticket 2049: Opened with nothing in it does not open: Files comes on the view it is on. Only asked of a chat: with none in front the item may be another chat's.
    const chat = chatOfPaneKey(key);
    if (view && key && !(view === 'opened' && chat !== null && nothingOpened(chat))) usePaneStore.getState().setFilesView(key, view);
    return { open: true, tab: paneOfTab(tab) };
  };
  // ticket 663: bubbles that did not go come back after a reload; every change to them is kept.
  {
    const kept = loadFailedOutgoing(get().windowId);
    if (Object.keys(kept).length > 0) set((s) => ({ outgoing: { ...kept, ...s.outgoing } }));
    let last = get().outgoing;
    // ticket 1925: Quick entry keeps its own words in its box until they have gone, so it keeps no second copy here.
    store.subscribe((s) => { if (s.outgoing !== last) { last = s.outgoing; if (s.windowId !== QUICK_ENTRY.windowId) saveFailedOutgoing(s.windowId, s.outgoing); } });
    // ticket 1891: a window that came back with a new id takes over the messages its old self could not send. Not at once: other windows are opening too.
    holdFailedOutgoing(get().windowId);
    // ticket 1908: the Quick entry panel shows no chat, so it never takes over another window's unsent messages.
    if (get().windowId !== QUICK_ENTRY.windowId) setTimeout(() => {
      void adoptFailedOutgoing(get().windowId, (found) => {
        set((s) => {
          const outgoing = { ...s.outgoing };
          for (const [chat, list] of Object.entries(found)) {
            const have = new Set((outgoing[chat] ?? []).map((o) => o.id));
            outgoing[chat] = [...list.filter((o) => !have.has(o.id)), ...(outgoing[chat] ?? [])];
          }
          return { outgoing };
        });
      }).catch(() => { /* the lists stay where they are; the next start tries again */ });
    }, SEND_LATENCY.adoptFailedAfterMs);
    // ticket 1874: a bubble that did not seem to go (the connection dropped) but whose row is in the chat leaves.
    store.subscribe((s, was) => {
      if (s.messages === was.messages || !Object.values(s.outgoing).some((list) => list.some((o) => o.state === 'failed'))) return;
      const left = dropArrived(s.outgoing, s.messages);
      if (left !== s.outgoing) set({ outgoing: left });
    });
  }
  const fail = (title: string) => (e: unknown) => {
    // ticket 1434: a CLI's output (launch line, chat token) never reaches a toast; a raw stop reads as its plain reason.
    toast({ title, description: plainStop(redactCliOutput(plainSendFailure(e instanceof Error ? e.message : String(e)))), tone: 'error' });
  };
  /**
   * ticket 1834: an idempotent call that hit a closed socket (the host restarting) waits for the reconnect and goes again once, silently.
   * Only a second failure reaches the caller (and its toast). ticket 1899: a call that is not safe to repeat (it makes a chat) passes `isUnsent`:
   * it goes again only when it never left this window.
   */
  const callAfterReconnect = async <M extends keyof RpcMap>(method: M, params: RpcMap[M]['params'], mayRepeat: (e: unknown) => boolean = isConnectionClosed): Promise<RpcMap[M]['result']> => {
    try {
      return await client.call(method, params);
    } catch (e) {
      if (!mayRepeat(e)) throw e;
      await new Promise<void>((resolve) => {
        let off: () => void = () => undefined;
        const timer = setTimeout(() => { off(); resolve(); }, RENDERER.reconnect.retryWaitMs);
        off = client.onStatus((st) => { if (st === 'open') { clearTimeout(timer); off(); resolve(); } });
      });
      return client.call(method, params);
    }
  };
  /**
   * ticket 1915: a request the engine knows by the message's id. It goes again after a closed socket or a time-out (a frozen engine is restarted)
   * and happens once: a send, and (ticket 1925) the chat a first message asks for.
   */
  const callNamed = async <M extends keyof RpcMap>(method: M, params: RpcMap[M]['params']): Promise<RpcMap[M]['result']> => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await callAfterReconnect(method, params);
      } catch (e) {
        if (!isTimedOut(e) || tries >= SEND_LATENCY.timedOutTries) throw e;
      }
    }
  };
  /** Why the last newSession / newChat / sendNow failed (read by `send` to tell the composer). */
  let lastFailure: unknown = null;
  /** Inside `send` the composer shows a missing Claude Code itself; elsewhere (⌘T) a toast points at it too. */
  let inSend = 0;
  const missingWords = (cli: NonNullable<ReturnType<typeof cliNotFound>>): string =>
    (cli === 'gemini' ? GEMINI_CLI : cli === 'grok' ? GROK_CLI : cli === 'cursor' ? CURSOR_CLI : cli === 'kimi' ? KIMI_CLI : cli === 'opencode' ? OPENCODE_CLI : CLAUDE_CLI).notFoundMessage;
  /**
   * A missing Claude Code is shown inline above the composer of the place it happened (with the fix), and Home's
   * pre-flight re-checks. Any other failure is a toast.
   */
  const failSend = (title: string, bubbleAt?: string) => (e: unknown) => {
    lastFailure = e;
    const cli = cliNotFound(e);
    // ticket 475: a signed-out Grok / Cursor is said once, by the inline notice on the composer: no toast on top of it.
    const text = e instanceof Error ? e.message : '';
    if (!cli && (text.includes(GROK_ERRORS.not_signed_in) || text.includes(CURSOR_CLI.signedOutLead))) return;
    // ticket 2003: one failed send is one report. With its bubble on screen (marked Not sent, with Retry) there is no toast on top.
    const here = get();
    if (!cli && bubbleAt !== undefined && here.view === 'chat' && (selectActiveSessionId(here) ?? here.activeProjectId ?? '') === bubbleAt && here.outgoing[bubbleAt]?.length) return;
    if (!cli) { fail(title)(e); return; }
    const detail = claudeNotFoundDetail(e);
    set((s) => ({
      claudeNotice: { key: s.activeProjectId ?? '', ...(detail ? { detail } : {}), ...(cli !== 'claude' ? { cli } : {}) },
      claudeCheckNonce: s.claudeCheckNonce + 1,
    }));
    if (inSend === 0) toast({ title: missingWords(cli), ...(detail ? { description: detail } : {}), tone: 'warning' });
  };
  /** A sent message back into its chat's box as it was typed: the text as text, each long paste as its chip again, its files with it. */
  const giveBack = (key: string, sent: string, files: readonly AttachmentRef[], after = false): boolean => {
    const { text, pasted } = draftPartsOf(sent);
    return handBack(store, { key, text, pasted, after, attachments: files.map((f) => ({ kind: f.kind, path: f.path, name: basename(f.path) })) });
  };
  /** The words that name a no-project chat's folder: what was typed, else the start of the first paste (never the whole expanded message). */
  const namingWords = (sent: string): string => { const { text, pasted } = draftPartsOf(sent); return text.trim() ? text : (pasted[0] ?? sent); };
  const notSent = (kept = false): SendResult => ({
    sent: false, cliMissing: cliNotFound(lastFailure) !== null,
    ...(lastFailure instanceof Error ? { error: lastFailure.message } : {}),
    ...(kept ? { kept: true } : {}),
  });

  /**
   * ticket 166: what a new chat's chips start at: the account last used in this project (else Settings), that agent's model
   * last used here, the mode last used here. Nothing comes from another chat: this is memory per project, not the chat in front.
   */
  /** Ticket 1384: the gone accounts this window already explained once. */
  const announcedGone = new Set<string>();
  const draftDefaults = (s: ReturnType<typeof get>, projectId: string | null, wantedId?: string): Pick<Draft, 'profileId' | 'model' | 'mode' | 'chatOptions' | 'surface' | 'modelAgent' | 'switchNote'> => {
    // Ticket 1384: never an account whose agent is missing on this Mac; the first time that happens for an account, one line says so.
    const recent = Object.values(s.sessions).sort((a, b) => (b.lastActivityAt ?? b.lastEventAt) - (a.lastActivityAt ?? a.lastEventAt)).map((x) => x.profileId);
    const pick = wantedId === undefined ? newChatAccount(s.profiles, projectId, recent) : null;
    const wanted = wantedId ?? pick?.id ?? s.draft.profileId;
    // ticket 531: never reopen the account whose start just failed: the last WORKING account and mode (else the default), with one calm line saying why.
    const rec = recoverDraft(s.profiles, wanted);
    const profileId = rec?.profileId ?? wanted;
    const profile = s.profiles.find((p) => p.id === profileId);
    const mode = rec?.mode && rec.mode !== 'bypass' && (PERMISSION_MODE_IDS as readonly string[]).includes(rec.mode) ? (rec.mode as PermissionMode) : modeForProject(projectId, agentOf(profile?.provider));
    const settled = modelStillListed(preferredModel(projectId, profile?.provider), listFor(s, profileId));
    const rememberedId = profile ? usePrefs.getState().lastProfileByCli[agentChoiceOf(profile)] : undefined;
    const accountGone = rememberedId !== undefined && !s.profiles.some((p) => p.id === rememberedId);
    const fellBack = pick?.gone && profile && !announcedGone.has(pick.gone.id) ? AGENT_PRESENCE.fellBack(AGENT_CHOICE_LABEL[agentChoiceOf(pick.gone)], AGENT_CHOICE_LABEL[agentChoiceOf(profile)]) : undefined;
    if (fellBack && pick?.gone) announcedGone.add(pick.gone.id);
    // Ticket 1389: a vanished account or model is explained once, by name, and then forgotten; it is not repeated on every open.
    const goneKey = accountGone ? `account:${rememberedId}` : settled.dropped ? `model:${preferredModel(projectId, profile?.provider)}` : undefined;
    const usedNow = profile?.label ?? 'the default';
    const goneNote = goneKey === undefined || announcedGone.has(goneKey) || !profile ? undefined
      : accountGone ? LAST_USED.goneAccount(AGENT_CHOICE_LABEL[agentChoiceOf(profile)], usedNow)
        : LAST_USED.goneModel(preferredModel(projectId, profile.provider) ?? 'That model', usedNow);
    if (goneKey !== undefined) announcedGone.add(goneKey);
    if (accountGone && profile) { const { [agentChoiceOf(profile)]: _forgotten, ...rest } = usePrefs.getState().lastProfileByCli; usePrefs.getState().update({ lastProfileByCli: rest }); }
    const switchNote = rec?.note ?? fellBack ?? goneNote;
    return { surface: undefined, profileId, chatOptions: chatOptionsForProject(projectId, profile?.provider), model: settled.model, mode, modelAgent: undefined, switchNote };
  };

  /**
   * ticket 1720: one "last used" record per field (account, model, mode, effort and the rest), written whenever the person changes one
   * or sends with it, on any chat. A new chat anywhere starts from it; a project's own memory is only a fallback.
   */
  const rememberUsed = (session: Session | undefined): void => {
    if (!session || session.kind === 'shell') return;
    const profile = get().profiles.find((p) => p.id === session.profileId);
    const agy = isAntigravityAgent(profile);
    rememberProfile(session.projectId, session.profileId, profile ? agentChoiceOf(profile) : agentOf(session.kind));
    if (agy) return;
    if (session.permissionMode) rememberMode(session.projectId, session.permissionMode, agentOf(session.kind));
    if (session.model) rememberModel(session.projectId, session.model, session.kind);
    if (session.kind === 'claude' || session.kind === 'grok' || hasEffortOnly(session.kind)) rememberChatOptions(session.projectId, session.chatOptions ?? {}, session.kind);
  };

  /** ticket 499: the options a new chat of this CLI is created with: Claude's three, Grok's effort and context window, else the effort where the CLI has one. */
  const hasEffortOnly = (provider: string | undefined): boolean => provider === 'antigravity' || EFFORT_ONLY_KINDS.includes(provider ?? '');
  const sendableOptions = (o: ChatOptions | undefined, provider: string | undefined): { chatOptions?: ChatOptions } => {
    const grok: ChatOptions = { ...(o?.effort !== undefined ? { effort: o.effort } : {}), ...(o?.contextWindow !== undefined ? { contextWindow: o.contextWindow } : {}) };
    const effort: ChatOptions = o?.effort !== undefined ? { effort: o.effort } : {};
    const kept: ChatOptions | undefined = provider === 'claude' ? o : provider === 'grok' ? grok : hasEffortOnly(provider) ? effort : undefined;
    return kept && Object.keys(kept).length > 0 ? { chatOptions: kept } : {};
  };

  /** Projects whose blank composer was opened on purpose (New chat): its first send starts a new chat, never continues a quick chat's only one. */
  const openedDrafts = new Set<string>();

  const selectSession = (projectId: string, sessionId: string | null) => {
    if (sessionId && get().masterPending) set({ masterPending: null }); // ticket 1587: leaving the master draft drops it
    if (sessionId) { openedDrafts.delete(projectId); if (get().draft.surface) set((s) => ({ draft: { ...s.draft, surface: undefined } })); } // ticket 423: leaving a blank terminal draft drops it
    // ticket 7: a chat popped out into another window is shown there (focused), never opened here as a second copy.
    const popped = poppedSession(get(), projectId, sessionId);
    if (popped) { void preload().views.focus(popped.id); return; }
    if (sessionId && get().activeSessionByProject[projectId] !== sessionId) markChatSwitch(sessionId);
    // ticket 2014: asked for before the switch is drawn, so the answer is in by the time the drawing is done.
    if (sessionId && !get().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
    set((s) => ({ activeSessionByProject: { ...s.activeSessionByProject, [projectId]: sessionId }, view: 'chat' }));
  };

  /** ticket 104: resolves true once this window has booted (false after RENDERER.newChatInBootWaitMs or a boot error). */
  type BootWait = { timer: ReturnType<typeof setTimeout> | null; off: () => void; resolve: (ok: boolean) => void; settled: boolean };
  const bootWaits = new Set<BootWait>();
  const booted = (): Promise<boolean> => new Promise((resolve) => {
    const status = get().boot.status;
    if (status === 'ready') { resolve(true); return; }
    if (status === 'error') { resolve(false); return; }
    const wait: BootWait = { timer: null, off: () => {}, resolve, settled: false };
    const finish = (ok: boolean) => {
      if (wait.settled) return;
      wait.settled = true;
      if (wait.timer) clearTimeout(wait.timer);
      wait.off();
      bootWaits.delete(wait);
      resolve(ok);
    };
    wait.off = store.subscribe((s) => {
      if (s.boot.status === 'ready') finish(true);
      else if (s.boot.status === 'error') finish(false);
    });
    wait.timer = setTimeout(() => finish(false), RENDERER.newChatInBootWaitMs);
    bootWaits.add(wait);
  });

  /** ticket 298: Pinned's order is the host's (pinRank), so every window agrees; the new order shows at once and is restored if the host refuses. */
  const movePinnedTo = async (projectId: string, to: MoveTo): Promise<void> => {
    const pinned = Object.values(get().projects).filter((p) => p.pinned && isListedProject(p)).sort(byPinRank).map((p) => p.id);
    const moved = moveWithin(pinned, [], projectId, to);
    if (!moved) return;
    const order = applyManualOrder(pinned, moved);
    const before = get().projects;
    set((s) => ({ projects: { ...s.projects, ...Object.fromEntries(order.map((id, i) => [id, { ...s.projects[id]!, pinRank: i + 1 }])) } }));
    const out = await client.call('project.reorderPinned', { ids: order }).catch(fail("Couldn't reorder pinned projects"));
    if (out) set((s) => ({ projects: { ...s.projects, ...Object.fromEntries(out.map((p) => [p.id, p])) } }));
    else set((s) => {
      const projects = { ...s.projects };
      for (const id of order) {
        const cur = projects[id];
        if (!cur) continue;
        const prevRank = before[id]?.pinRank;
        if (prevRank === undefined) {
          if (cur.pinRank === undefined) continue;
          const { pinRank: _drop, ...rest } = cur;
          projects[id] = rest;
        } else if (cur.pinRank !== prevRank) projects[id] = { ...cur, pinRank: prevRank };
      }
      return { projects };
    });
  };

  /**
   * The In chip: what is typed goes with the draft to its new place, and the place it left is emptied (a stale copy there came
   * back on the next No project chat and was sent instead of what was typed). `draftBecame` tells a composer that stays mounted to
   * keep its box as it is rather than load the new place's saved text.
   */
  const moveTypedDraft = (from: string, to: string) => {
    if (from === to) return;
    draftMemory.flush();
    const typed = draftMemory.get(from);
    // ticket 1917: text parked in the store (no box was on screen) moves too, so it never shows up again where it left.
    const { [from]: parked, ...composerDrafts } = get().composerDrafts;
    const text = parked ?? typed?.text ?? '';
    const attachments = typed?.attachments ?? [];
    // ticket 1953: changing the place never loses words or files: with nothing to move, what waits there stays; otherwise it goes to
    // that box's stash (ctrl+S brings it back), and the words being carried take the box.
    if (!text && attachments.length === 0) return;
    const there = draftMemory.get(to);
    // ticket 1954: files that wait there are kept too, even when the words are the same or there are none.
    if (there && (there.attachments.length > 0 || (there.text && there.text !== text))) stashPush(to, there);
    draftMemory.set(to, { text, attachments }, true);
    draftMemory.set(from, { text: '', attachments: [] }, true);
    set({ draftBecame: { from, to }, composerDrafts });
  };

  /** A place with no project has nowhere to run a terminal: a throwaway sandbox hosts it, and what was typed (and picked) goes along. */
  const sandboxFromHome = async (failTitle: string): Promise<string | null> => {
    const p = await client.call('project.createSandbox', {}).catch(fail(failTitle));
    if (!p) return null;
    set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
    const keep = chipsOf(get().draft);
    moveTypedDraft('', p.id);
    await openProject(p.id, keep);
    return p.id;
  };

  /** A moved draft (`keep`) lands with the chips the person picked; any other open loads the project's defaults. */
  const landDraft = (s: IdxState, projectId: string | null, keep: DraftChips | undefined): Partial<Draft> => {
    const fresh = draftDefaults(s, projectId);
    return keep ? { ...fresh, ...carryChips(keep, fresh, s.profiles, bypassConfirmed(projectId)), switchNote: undefined } : fresh;
  };

  const openProject = async (projectId: string, keep?: DraftChips, /** The chat being opened: in front in the same step, so the project's last chat never flashes by and is not on the Back trail (ticket 1899). */ front?: string) => {
    const chat = front !== undefined && get().sessions[front] && !poppedSession(get(), projectId, front) ? front : undefined;
    if (chat && get().activeSessionByProject[projectId] !== chat) markChatSwitch(chat);
    set((s) => ({
      activeProjectId: projectId,
      ...(chat ? { activeSessionByProject: { ...s.activeSessionByProject, [projectId]: chat } } : {}),
      // ticket 295: the project in front is the sidebar's "This project" (always open); it is not added to the expanded list of Other projects.
      view: 'chat',
      draft: { ...s.draft, ...landDraft(s, projectId, keep) },
      // A quick chat joins the window only while in front; it never gets a strip tab (a sandbox project does).
      windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, projectId),
    }));
    await client.call('project.open', { projectId }).catch(fail("Couldn't open project"));
    if (!get().sessionsLoad[projectId]) await loadSessions(client, store, projectId);
  };

  /**
   * ticket 1946: opening an archived chat (or a chat of an archived project) never restores it: it is read only. True when that is what was asked for;
   * the reader is then open. A live chat the window already holds is told apart at once, with no host call.
   */
  const readIfArchived = async (target: ArchivedRead): Promise<boolean> => {
    const { projectId, sessionId } = target;
    const chat = sessionId ? get().sessions[sessionId] : undefined;
    const project = get().projects[projectId];
    let archived = chat?.archived === true || project?.archived === true;
    if (!archived && !(project && (chat || !sessionId))) {
      const [chats, projects] = await Promise.all([
        sessionId && !chat ? client.call('session.list', { projectId, includeArchived: true }).catch(() => []) : [],
        project ? [] : client.call('project.list', { includeArchived: true }).catch(() => []),
      ]);
      archived = (chats ?? []).some((x) => x.id === sessionId && x.archived) || (projects ?? []).some((x) => x.id === projectId && x.archived);
    }
    if (archived) set({ archivedRead: target, paletteOpen: false });
    return archived;
  };
  /** A live chat (or project) already in the window: nothing to ask, so the open stays in the same frame (ticket 1572). */
  const knownLive = (projectId: string, sessionId?: string): boolean => {
    const project = get().projects[projectId];
    const chat = sessionId ? get().sessions[sessionId] : undefined;
    return !!project && !project.archived && (!sessionId || (!!chat && !chat.archived));
  };

  /**
   * ticket 76 the one open rule for paths that open a place directly (⌘K message hits and terminal chats, ⌘⇧U, Add
   * folder): true when the project belongs in this window (already here, or main said "here"); false when main focused
   * another window or opened a new one for it (with `sessionId` in front).
   */
  /** Loads back to a message and highlights it; says so when it cannot be reached. */
  const showInTranscript = async (sessionId: string, messageId: string, ts: number, term?: string, find?: { hits: readonly { messageId: string; n: number }[]; nth: number }): Promise<void> => {
    if (!(await loadUntilMessage(client, store, sessionId, messageId, ts))) { toast({ title: SEARCH.copy.notReached, description: SEARCH.copy.notReachedHint, tone: 'warning' }); return; }
    set((s) => ({ transcriptTarget: { sessionId, messageId, ...(term ? { term } : {}), ...(find ? { find } : {}), nonce: (s.transcriptTarget?.nonce ?? 0) + 1 } }));
  };
  const placeHere = async (projectId: string, sessionId?: string): Promise<boolean> =>
    get().windowProjectIds.includes(projectId) || (await preload().openPlace(projectId, sessionId ? { sessionId } : {})).here;

  /** ticket 76: a waiting chat may live in another window. Same open rule for next and previous. */
  const openWaiting = (pick: { projectId: string; sessionId: string } | null): void => {
    if (!pick) return;
    void (async () => {
      if (!(await placeHere(pick.projectId, pick.sessionId))) return;
      if (get().activeProjectId !== pick.projectId) void openProject(pick.projectId, undefined, pick.sessionId);
      selectSession(pick.projectId, pick.sessionId);
    })();
  };

  /**
   * ticket 99: a folder just added (picked or dropped) opens like any project (ticket 76: from a project window, in its own
   * window) and the caret lands in its composer, ready for the first message.
   */
  const openAdded = async (p: Project) => {
    set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
    if (!(await placeHere(p.id))) return;
    // ticket 1953: a folder added from New chat takes the draft with it: the words, the files and the picks.
    const before = get();
    const draft = before.view === 'chat' && selectActiveSessionId(before) === null && before.activeProjectId !== p.id;
    const keep = draft ? chipsOf(before.draft) : undefined;
    if (draft) moveTypedDraft(before.activeProjectId ?? '', p.id);
    await openProject(p.id, keep);
    set((s) => ({ view: 'chat', composerFocus: s.composerFocus + 1, ...(draft ? { homeIn: p.id } : {}) }));
  };

  /** A pick on the blank composer applies to the session it creates; the one after starts from the resolved mode again. */
  const resetDraftMode = (projectId: string) => set((s) => ({ draft: { ...s.draft, surface: undefined, switchNote: undefined, mode: modeForProject(projectId, agentOf(s.profiles.find((p) => p.id === s.draft.profileId)?.provider)) } }));

  /**
   * ticket 115: the chat's terminal in the chat column. A tab that already holds it (this window's panel, or one restored after a
   * relaunch) moves there; otherwise a new tab runs `claude --resume` (or `--session-id` for a chat with nothing said yet).
   */
  const openChatTerminal = async (sessionId: string): Promise<void> => {
    void preloadTerminalView();
    const sess = get().sessions[sessionId];
    if (!sess) return;
    const pid = sess.projectId;
    const held = sess.handoff?.terminalId;
    set((st) => {
      const tabs = st.terminals[pid] ?? [];
      const mine = tabs.find((t) => (held !== undefined && t.id === held) || (t.launch?.type === 'claude-handoff' && t.launch.sessionId === sessionId));
      const next: TerminalTab[] = mine
        ? tabs.map((t) => (t === mine ? { ...t, inChat: true as const } : t))
        : [...tabs, { id: held ?? uid('term'), launch: { type: 'claude-handoff', sessionId, remoteControl: false }, inChat: true as const, ...(held ? { restored: true as const } : {}) }];
      return { terminals: { ...st.terminals, [pid]: next } };
    });
    selectSession(pid, sessionId);
    set({ view: 'chat' });
    takeChatTerminalKeys(pid, sessionId);
  };

  /** ticket 2002: the chat the person opened shows its terminal: the keyboard goes there. */
  const takeChatTerminalKeys = (projectId: string, sessionId: string): void => {
    const tab = chatTerminalTab(get(), projectId, sessionId);
    if (tab) takeTerminalKeys(terminalInput(tab.id));
  };

  /**
   * ticket 166: A new chat is a draft until the first send. This only opens the blank composer (no host session, no CLI, no row);
   * `createSession` runs when the first message is sent. ticket 423: a project that opens Claude in a terminal is a draft
   * too: the blank view is the terminal's Start card, and the session, its provider session id and the PTY are created by
   * `startClaudeTerminal` (Start / Enter), never by opening the view.
   */
  const newSession = async (opts: { as?: ChatSurface; keep?: DraftChips } = {}): Promise<Session | null> => {
    // ticket 460 A3: a new draft is not the fork of anything unless Fork to another CLI marks it again right after.
    if (get().forkPending) set({ forkPending: null });
    if (get().ticketPending) set({ ticketPending: null });
    if (get().masterPending) set({ masterPending: null });
    const s = get();
    // ticket 99: ⌘T on Home has no project to add a chat to: it is New chat (the composer, ready to type), never nothing.
    if (!s.activeProjectId) { openNewChat(); return null; }
    // ticket 531: after a failed start the draft opens on the last working account, so the kind and surface follow that one.
    const wantsTerminalCli = opts.as === 'terminal' ? terminalStartProfile(s.profiles, s.draft.profileId)?.id : undefined; // ⌥⌘T opens on the CLI last started in a terminal
    const wantedId = wantsTerminalCli ?? profileForProject(s.profiles, s.activeProjectId) ?? s.draft.profileId;
    // A moved draft keeps its picked account, so its kind (and the surface it opens on) follows that pick.
    const rec = opts.keep ? null : recoverDraft(s.profiles, wantedId);
    const kind = s.profiles.find((p) => p.id === (opts.keep?.profileId ?? rec?.profileId ?? s.draft.profileId))?.provider ?? 'claude';
    // ticket 476: ⌥⌘T opens on the CLI last started in a terminal; a project that opens Claude in a terminal keeps doing so for Claude.
    const explicit = opts.as === 'terminal';
    const inTerminal = rec
      ? (explicit ? rec.surface === 'terminal' || canStartInTerminal(s.profiles.find((p) => p.id === rec.profileId)) : rec.surface === 'terminal')
      : explicit ? terminalStartProfile(s.profiles, s.draft.profileId) !== undefined : kind === 'claude' && surfaceForProject(s.activeProjectId) === 'terminal';
    const pid = s.activeProjectId;
    const surface = inTerminal ? ('terminal' as const) : undefined;
    openedDrafts.add(pid);
    if (s.activeSessionByProject[pid] == null && s.view === 'chat' && s.draft.surface === surface) { set((st) => ({ composerFocus: st.composerFocus + 1 })); return null; } // already this draft
    setDraftStartFailure(null);
    set((st) => ({
      activeSessionByProject: { ...st.activeSessionByProject, [pid]: null }, view: 'chat', composerFocus: st.composerFocus + 1,
      draft: { ...st.draft, ...(opts.keep ? landDraft(st, pid, opts.keep) : draftDefaults(st, pid, rec ? wantedId ?? undefined : undefined)), surface },
    }));
    if (explicit && inTerminal) {
      const want = rec ? get().profiles.find((p) => p.id === rec.profileId) : terminalStartProfile(get().profiles, s.draft.profileId);
      if (want && want.id !== get().draft.profileId) api.setDraftProfile(want.id, { remember: false });
    }
    return null;
  };

  /** ticket 423 / ticket 476: Start on a terminal draft: the one place a terminal chat's session and process are created (Claude, Grok or Cursor). */
  const startTerminal = async (): Promise<Session | null> => {
    if (!get().activeProjectId) { openNewChat(); return null; }
    return createSession({ as: 'terminal' });
  };
  /** ticket 423: the explicit "Start in the Claude terminal" buttons: the draft moves to a Claude account first when it is on another CLI. */
  const startClaudeTerminal = async (): Promise<Session | null> => {
    const st = get();
    if (!st.activeProjectId) { openNewChat(); return null; }
    if (st.profiles.find((p) => p.id === st.draft.profileId)?.provider !== 'claude') {
      const claude = st.profiles.find((p) => p.provider === 'claude' && canStartInTerminal(p));
      if (claude) api.setDraftProfile(claude.id, { remember: false });
    }
    return createSession({ as: 'terminal' });
  };

  /**
   * ticket 1868: true while the person is where they were when a create began (same view, same place, same chat there). A finished create
   * takes them to the new chat only then; after going elsewhere it just appears in the lists.
   */
  const stillHere = (from: IdxState): boolean => {
    const s = get();
    const at = (x: IdxState) => (x.activeProjectId ? x.activeSessionByProject[x.activeProjectId] ?? null : null);
    return s.view === from.view && s.activeProjectId === from.activeProjectId && at(s) === at(from);
  };

  /** The first send of a draft (or Start on a terminal draft): the session with exactly the chips' values. */
  const createSession = async (opts: { as?: ChatSurface; adopt?: string; /** ticket 1925: the first message's id: asking again gets the same chat. */ clientId?: string | undefined; /** ticket 1879: the person has moved on: nothing comes to the front, and the caller reports a failure. */ background?: boolean } = {}): Promise<Session | null> => {
    const asked = focusAsk(); // ticket 1882
    const s = get();
    if (!s.activeProjectId || !s.draft.profileId) return null;
    const draftProfile = s.profiles.find((p) => p.id === s.draft.profileId);
    const kind = draftProfile?.provider ?? 'claude';
    // ticket 275: an Antigravity chat starts in `ask` with no model flag, whatever a previous draft left in the chips.
    const agy = isAntigravity(draftProfile);
    const agyAgent = isAntigravityAgent(draftProfile);
    // ticket 115: Claude chats of a "Terminal" project open as the real CLI (Gemini chats keep the chat view).
    // ticket 476: Grok and Cursor start as their own terminal UI only from the terminal Start card (explicit); Claude also by the project's surface.
    setDraftStartFailure(null);
    const ticket = s.ticketPending && s.ticketPending.projectId === s.activeProjectId ? s.ticketPending.key : null; // ticket 726: read before the await; the box empties meanwhile
    const copyChoice = pendingCopyChoice(s.activeProjectId);
    const fork = s.forkPending; // read before the await, like the ticket above
    const inTerminal = canStartInTerminal(draftProfile) && !agy && (kind === 'claude' ? (opts.as ?? surfaceForProject(s.activeProjectId)) === 'terminal' : opts.as === 'terminal');
    if (inTerminal) void preloadTerminalView();
    try {
      const asMaster = s.masterPending !== null && s.masterPending.projectId === s.activeProjectId && !inTerminal && !agy;
      const createParams = {
        ...(opts.clientId ? { clientId: opts.clientId } : {}),
        projectId: s.activeProjectId,
        profileId: s.draft.profileId,
        // Gemini parity: the session runs the draft profile's CLI (a Gemini profile → a Gemini session).
        kind,
        // ticket 734: an Antigravity chat starts in the mode picked on its Start card (agy has no Don't ask: that steps to Ask first).
        permissionMode: agyAgent && !agyPermissionModes().includes(s.draft.mode) ? 'ask' : s.draft.mode,
        // What the pickers show is what starts: an unset model or effort is the CLI's own default, not the host's last-used memory.
        asPicked: true,
        ...(s.draft.model && !agy ? { model: s.draft.model } : {}),
        ...sendableOptions(s.draft.chatOptions, agyAgent ? 'antigravity' : kind),
        // A fork or hand-off draft keeps the folder of the chat it comes from.
        ...(fork && fork.projectId === s.activeProjectId ? { continueFrom: fork.parentId } : {}),
        // ticket 115: no SDK process: the terminal's `claude --session-id` starts the conversation.
        ...(inTerminal ? { deferStart: true } : {}),
        ...(copyChoice ? { ownCopy: copyChoice === 'copy', rememberCopy: true } : {}),
      };
      // ticket 1587: the draft of a project's Master row: its first send makes the master chat (the host links it before its CLI starts). The same picks apply.
      const session = asMaster
        ? (await client.call('master.ensure', { projectId: createParams.projectId, profileId: createParams.profileId, kind: createParams.kind, permissionMode: createParams.permissionMode, asPicked: true, ...(s.draft.model && !agy ? { model: s.draft.model } : {}), ...('chatOptions' in createParams && createParams.chatOptions ? { chatOptions: createParams.chatOptions as ChatOptions } : {}) })).session
        : await (opts.clientId ? callNamed('session.create', createParams) : callAfterReconnect('session.create', createParams, isUnsent));
      if (asMaster) set({ masterPending: null });
      openedDrafts.delete(session.projectId);
      const here = opts.background ? false : stillHere(s);
      set((st) => ({
        sessions: { ...st.sessions, [session.id]: session }, messagesLoad: { ...st.messagesLoad, [session.id]: { status: 'ready', error: null } },
        ...(opts.adopt !== undefined && !inTerminal ? handOver(st, opts.adopt, session.projectId, session.id, false, here) : {}),
      }));
      // ticket 460 A3: the draft was a Fork to another CLI: link the new chat to its parent (both ways). A failed link never stops the chat.
      if (fork && fork.projectId === session.projectId) {
        set({ forkPending: null });
        void client.call('context.linkFork', { parentId: fork.parentId, childId: session.id }).catch(() => undefined);
      }
      // ticket 726: the ticket loaded into this draft stays with the chat. A failed tag never stops the chat.
      if (ticket) {
        set({ ticketPending: null });
        void client.call('jira.tag', { sessionId: session.id, key: ticket }).catch(() => undefined);
      }
      // ticket 476: a Grok / Cursor terminal start is remembered as the terminal CLI, not as the project's chat CLI (D4: no accidental default).
      if (inTerminal && kind !== 'claude') usePrefs.getState().update({ lastTerminalProfileId: session.profileId });
      else { rememberProfile(session.projectId, session.profileId, draftProfile ? agentChoiceOf(draftProfile) : agentOf(session.kind)); if (inTerminal) usePrefs.getState().update({ lastTerminalProfileId: session.profileId }); }
      // ticket 471: an Antigravity chat always starts in ask with no model: that is not a Gemini pick, so Gemini's memory is left alone.
      if (session.permissionMode && !agy) rememberMode(session.projectId, session.permissionMode, agentOf(session.kind));
      if (session.model && !agy) rememberModel(session.projectId, session.model, session.kind);
      if (here) resetDraftMode(session.projectId); // elsewhere, the draft on screen is another one
      // ticket 293 / ticket 1893: how a new chat was STARTED is what the next one opens as, for every agent. Looking at a started chat in its terminal
      // is not a choice for new chats, so it changes nothing here.
      // ticket 1908: Quick entry always starts a chat, so it says nothing about a project whose new chats open in the terminal.
      if (!agy && s.windowId !== QUICK_ENTRY.windowId) rememberSurface(session.projectId, inTerminal ? 'terminal' : 'chat');
      if (!here) return session;
      if (inTerminal) { await openChatTerminal(session.id); return session; }
      selectSession(session.projectId, session.id);
      // ticket 99: the caret lands in the new chat's composer (a sidebar menu or ⌘K would otherwise keep focus).
      set((st) => ({ composerFocus: st.composerFocus + (asked.movedOn() ? 0 : 1) }));
      return session;
    } catch (e) {
      if (opts.background) { lastFailure = e; return null; }
      failSend("Couldn't start the chat", opts.adopt)(e);
      // ticket 531: a Start card (terminal, Antigravity) has no composer to show the reason in: it shows the failure screen.
      if (opts.as === 'terminal' || agy) setDraftStartFailure(e instanceof Error ? e.message : String(e));
      return null;
    }
  };

  /** ticket 275: Home has no project to host the terminal, so a throwaway sandbox does (a quick chat, archived like any idle one). */
  const startAntigravity = async (): Promise<Session | null> => {
    if (!get().activeProjectId && !(await sandboxFromHome("Couldn't open Antigravity"))) return null;
    return createSession({ as: 'chat' });
  };

  /** A CLI's own sign-in in a built-in terminal (in a new sandbox when no project is open: Home has none). */
  const runInTerminal = async (file: string, args: readonly string[]): Promise<string | null> =>
    openLaunchTab({ type: 'command', file, args: [...args] });
  const openLaunchTab = async (launch: NonNullable<TerminalTab['launch']>): Promise<string | null> => {
    // ticket 1958: a popped-out window has no terminal panel, so a tab here would never start. Accounts has its own sign-in terminal.
    if (get().windowKind === 'view') {
      if (launch.type === 'account-login') startSignIn(client, { id: launch.accountId }, launch.logout ? 'logout' : 'login');
      api.openSettings('profiles');
      return null;
    }
    // Home has no project to host a terminal: a throwaway sandbox does (a quick chat, archived like any idle one).
    const projectId = get().activeProjectId ?? await sandboxFromHome("Couldn't open a terminal");
    if (!projectId) return null;
    const pid = projectId;
    const tab: TerminalTab = { id: uid('term'), launch };
    set((s) => ({ terminals: { ...s.terminals, [pid]: [...(s.terminals[pid] ?? []), tab] }, rightPanel: { open: true, tab: 'terminal' } }));
    takeTerminalKeys(terminalInput(tab.id));
    return tab.id;
  };

  const newChat = async (firstPrompt?: string): Promise<Session | null> => {
    if (!firstPrompt?.trim()) {
      // New chat follows where you are. Inside a project it is that project's blank chat. Inbox, Home and a quick chat start with no project.
      openNewChat();
      return null;
    }
    return startChat(firstPrompt);
  };

  /** One host call: the quick chat's folder (named from `firstPrompt` when there is text) and its session. */
  const startChat = async (firstPrompt: string, adopt?: string, background = false, clientId?: string): Promise<Session | null> => {
    const asked = focusAsk(); // ticket 1882
    const from = get();
    const { draft } = from;
    // ticket 1879: a background start never holds the next draft's Send back.
    if (!background) set({ startingChat: true });
    try {
      const quick = {
        ...(clientId ? { clientId } : {}),
        permissionMode: draft.mode,
        asPicked: true,
        ...(firstPrompt?.trim() ? { firstPrompt: nameHintOf(namingWords(firstPrompt)) } : {}),
        ...(draft.profileId ? { profileId: draft.profileId } : {}),
        ...(draft.profileId && draft.consentFor === draft.profileId ? { meteredConsent: true } : {}),
        ...(draft.model ? { model: draft.model } : {}),
        ...sendableOptions(draft.chatOptions, get().profiles.find((p) => p.id === draft.profileId)?.provider),
      };
      const { project, session } = await (clientId ? callNamed('session.quickStart', quick) : callAfterReconnect('session.quickStart', quick, isUnsent));
      const here = background ? false : stillHere(from);
      set((st) => ({
        projects: { ...st.projects, [project.id]: project },
        sessions: { ...st.sessions, [session.id]: session },
        sessionsLoad: { ...st.sessionsLoad, [project.id]: { status: 'ready', error: null } },
        messagesLoad: { ...st.messagesLoad, [session.id]: { status: 'ready', error: null } },
        ...(adopt !== undefined ? handOver(st, adopt, project.id, session.id, true, here) : {}),
      }));
      const started = get().profiles.find((p) => p.id === session.profileId);
      rememberProfile(project.id, session.profileId, started ? agentChoiceOf(started) : agentOf(session.kind));
      // ticket 68: a Home confirm covers this one quick chat (its own new project), never the next.
      set((st) => ({ draft: { ...st.draft, consentFor: null } }));
      if (session.permissionMode) rememberMode(project.id, session.permissionMode, agentOf(session.kind));
      if (session.model) rememberModel(project.id, session.model, session.kind);
      if (here) {
        resetDraftMode(project.id);
        await openProject(project.id);
        selectSession(project.id, session.id);
        set((st) => ({ composerFocus: st.composerFocus + (asked.movedOn() ? 0 : 1) }));
      }
      return session;
    } catch (e) {
      if (background) lastFailure = e; else failSend("Couldn't start a chat", adopt)(e);
      return null;
    } finally {
      if (!background) set({ startingChat: false });
    }
  };

  const bumpSending = (sessionId: string, by: 1 | -1) => set((s) => {
    const n = (s.sending[sessionId] ?? 0) + by;
    const { [sessionId]: _was, ...rest } = s.sending;
    return { sending: n > 0 ? { ...rest, [sessionId]: n } : rest };
  });
  const sendNow = async (sessionId: string, text: string, attachments: AttachmentRef[], delivery?: SendDelivery, clientId?: string, quiet = false) => {
    bumpSending(sessionId, 1);
    try {
      const params = { sessionId, text, attachments, ...(delivery ? { delivery } : {}), ...(clientId ? { clientId } : {}) };
      // ticket 1899: a send that hit a closed socket (the engine restarting) goes again once it is back. The clientId makes it the same message, so the
      // engine never runs it twice (ticket 1874); without one it is not safe to repeat.
      await (clientId ? callNamed('session.send', params) : client.call('session.send', params));
      if (get().claudeNotice) set({ claudeNotice: null });
      return true;
    } catch (e) {
      if (quiet) lastFailure = e; else failSend("Message wasn't sent", sessionId)(e);
      return false;
    } finally {
      bumpSending(sessionId, -1);
    }
  };

  /** ticket 663: a draft's first send in flight, per draft key: a second Enter meanwhile goes to the same new chat, never a second one. */
  const creating = new Map<string, Promise<Session | null>>();
  /** ticket 663: the CLI's name for a chat (or the draft's account) on the "Starting <CLI>…" line. */
  const cliName = (sessionId: string | null): string => {
    const s = get();
    const kind = sessionId ? s.sessions[sessionId]?.kind : s.profiles.find((p) => p.id === s.draft.profileId)?.provider;
    // An Antigravity chat is a Gemini-kind chat on an Antigravity account: the line names the agent that is starting, not Gemini.
    const account = s.profiles.find((p) => p.id === (sessionId ? s.sessions[sessionId]?.profileId : s.draft.profileId));
    if (isAntigravityAgent(account)) return AGENT_CHOICE_LABEL.antigravity;
    return sendingCopyFor(kind).name;
  };

  /** ticket 1879: send and move on. `onDispatched` runs once the message has left the draft it was typed in. */
  interface MoveOn { id?: string; onDispatched(): void }

  const sendInner = async (text: string, attachments: AttachmentRef[], mode: SendMode, moveOn?: MoveOn): Promise<SendResult> => {
    // A first message on the New chat page goes where the In chip says. No project starts a chat of its own.
    if (!get().activeProjectId && selectActiveSessionId(get()) === null) {
      const target = homeTargetProject(get());
      // The chips the person sees go with the message: the project's defaults never replace them on the way.
      if (target) { const keep = chipsOf(get().draft); await openProject(target, keep); await newSession({ keep }); }
    }
    let sessionId = selectActiveSessionId(get());
    // ticket 110: a quick chat is one conversation until you add another; with its view closed (⌘W), typing continues it.
    const front = get().activeProjectId;
    if (!sessionId && front && isQuickChat(get().projects[front]) && !openedDrafts.has(front)) {
      const only = projectChats(get(), front)[0];
      if (only) { selectSession(front, only.id); sessionId = only.id; }
    }
    // ticket 663: the bubble is on screen before anything is asked of the host (which may have to start the CLI first).
    const id = newClientId();
    // ticket 1879: a draft sent on its way gets a key of its own: the next draft of the same place shows none of it and joins nothing.
    const key = sessionId ?? (moveOn ? `moveon:${id}` : front ?? '');
    if (moveOn) moveOn.id = id;
    const s0 = get();
    const out: Outgoing = {
      id, text, attachments, mode, at: Date.now(), state: 'sending', cli: cliName(sessionId), ...(sessionId === null && moveOn ? { place: front ?? '' } : {}),
      starting: sessionId === null || (s0.liveKnown && !s0.live[sessionId]),
    };
    set((s) => ({ outgoing: addOutgoing(s.outgoing, key, out) }));
    // ticket 1925: the new message goes by itself. An earlier one that did not go stays "Not sent" with its Retry, and never holds this one up.
    if (!moveOn) return deliver(key, sessionId, out);
    // `deliver` reads the draft before its first await, so the next draft can be opened at once.
    const going = deliver(key, sessionId, out, true);
    moveOn.onDispatched();
    return going;
  };

  /**
   * ticket 1879: send, and at once a fresh New chat draft in the same project (no project: the start screen). The bubble of a failed send
   * stays in its own chat and a note says so here; a draft that never became a chat gives its words back to the box.
   */
  const sendAndMoveOn = async (text: string, attachments: AttachmentRef[], mode: SendMode): Promise<SendResult> => {
    let place = '';
    const move: MoveOn = {
      onDispatched: () => {
        const s = get();
        const project = s.activeProjectId ? s.projects[s.activeProjectId] : undefined;
        place = s.activeProjectId ?? '';
        const sid = selectActiveSessionId(s);
        if (sid) rememberUsed(s.sessions[sid]); // the next draft starts with what was just sent with
        // ticket 1903: while walking finished results, the change is sent and the next result comes to the front instead of a new chat.
        const { held, walking } = useReview.getState();
        // ticket 1960: on the last result it sends and stays; a walk never ends in a new chat.
        if (walking && sid && held?.sessionId === sid) { if (nextReview(reviewRows(s, held), held)) api.reviewNext({ sent: true }); return; }
        if (!project || isQuickChat(project)) openNewChat(); else void newSession();
      },
    };
    const result = await sendInner(text, attachments, mode, move);
    if (result.sent) return result;
    const held = Object.entries(get().outgoing).find(([, list]) => list.some((o) => o.id === move.id));
    if (!held) return result;
    const [key, list] = held;
    const session = get().sessions[key];
    const reason = lastFailure instanceof Error ? { description: redactCliOutput(plainSendFailure(lastFailure.message)) } : {};
    if (session) {
      // Still in front (it was never left): the bubble says it itself.
      if (selectActiveSessionId(get()) !== session.id) {
        toast({ title: SEND_AND_NEW.notSent(sessionLabel(session)), ...reason, tone: 'error', action: { label: SEND_AND_NEW.open, onClick: () => void api.openChat(session.projectId, session.id) } });
      }
    } else if (key.startsWith('moveon:')) {
      const lost = list.find((o) => o.id === move.id)!;
      const back = giveBack(place, lost.text, lost.attachments, true);
      // No room in the box for its files: the bubble moves to the draft it was typed in, where it can be seen and retried.
      set((s) => ({ outgoing: back ? removeOutgoing(s.outgoing, key, lost.id) : moveOutgoing(s.outgoing, key, place, lost.id) }));
      toast({ title: SEND_AND_NEW.notStarted, description: [reason.description, back ? SEND_AND_NEW.backInBox : COMPOSER.handBackFull].filter(Boolean).join(' '), tone: 'error' });
    }
    return { sent: false, cliMissing: false, kept: true };
  };

  /** Ticket 777: send one failed copy again (the person's Retry). */
  const resendOutgoing = async (key: string, out: Outgoing): Promise<SendResult> => {
    const isChat = get().sessions[key] !== undefined;
    const again: Outgoing = { ...out, state: 'sending', handed: false, error: undefined, at: Date.now(), starting: !isChat || (get().liveKnown && !get().live[key]) };
    set((s) => ({ outgoing: patchOutgoing(s.outgoing, key, out.id, again) }));
    lastFailure = null;
    return deliver(key, isChat ? key : null, again);
  };

  /**
   * ticket 1182: the draft becomes the chat its first send created in ONE store update: the chat in front, the draft's bubbles under
   * the chat's key and the composer's text all change together. Done in steps (project in front, then the chat selected after a
   * host call, then the bubbles moved after the create resolved) the chat view saw a draft with no bubble in between, centred the
   * box again and docked it a second time about 100 ms after Enter. `front`: a new sandbox (Home) also comes in front here; a chat in a
   * project only gets selected in its project, as selectSession does.
   */
  const handOver = (st: IdxState, from: string, projectId: string, sessionId: string, front: boolean, here: boolean): Partial<IdxState> => {
    let map = st.outgoing;
    for (const id of (map[from] ?? []).map((o) => o.id)) map = moveOutgoing(map, from, sessionId, id);
    if (!here) return { outgoing: map }; // ticket 1868: the person left that draft: only its bubbles move
    return {
      outgoing: map, ...(front ? { activeProjectId: projectId, view: 'chat' as const } : {}),
      activeSessionByProject: { ...st.activeSessionByProject, [projectId]: sessionId },
      draftBecame: { from, to: sessionId },
    };
  };

  /** ticket 2023: the person took this copy back (Edit). Under any key: a draft's copies move to the chat it creates. */
  const takenBack = (id: string): boolean => !Object.values(get().outgoing).some((list) => list.some((o) => o.id === id));

  /** ticket 663: takes one bubble to the host: creates the chat first for a draft, then sends. A failure keeps the bubble (Retry, Edit). */
  const deliver = async (key: string, sessionIdIn: string | null, out: Outgoing, background = false): Promise<SendResult> => {
    // ticket 2023: the bubble waits for a service that does not answer and is handed over once. Taken back meanwhile = never sent.
    // Only a chat that exists waits here: a draft is read before the first await (send and move on), and is checked again after it.
    const kept: SendResult = { sent: false, cliMissing: false, kept: true };
    if (sessionIdIn !== null && useEngine.getState().down !== null) await engineBack();
    let sessionId = sessionIdIn;
    const failed = (at: string): SendResult => {
      if (takenBack(out.id)) return kept; // its words are already back in the box: never a second copy
      // ticket 46: a CLI that is missing or signed out is fixed from the notice over the message box, so the text goes back there (no bubble).
      const text = lastFailure instanceof Error ? lastFailure.message : '';
      if (!background && (cliNotFound(lastFailure) || text.includes(GROK_ERRORS.not_signed_in) || text.includes(CURSOR_CLI.signedOutLead))) {
        set((s) => ({ outgoing: removeOutgoing(s.outgoing, at, out.id) }));
        return notSent();
      }
      set((s) => ({ outgoing: patchOutgoing(s.outgoing, at, out.id, { state: 'failed', error: text ? redactCliOutput(plainSendFailure(text)) : undefined }) })); // ticket 1434: kept in local storage, never raw
      return notSent(true);
    };
    if (!sessionId) {
      // On Home (no project in front) the first message starts a sandbox chat; in a project, a session.
      let pending = creating.get(key);
      if (!pending) {
        const made = UUID.test(out.id) ? out.id : undefined;
        pending = (get().activeProjectId ? createSession({ as: 'chat', adopt: key, background, clientId: made }) : startChat(out.text, key, background, made)).finally(() => creating.delete(key));
        creating.set(key, pending);
      }
      const created = await pending;
      if (!created) return failed(key);
      // The draft's other copies (a failed one, a second Enter) follow the chat this send just opened.
      set((s) => {
        let map = s.outgoing;
        for (const id of (map[key] ?? []).map((o) => o.id)) map = moveOutgoing(map, key, created.id, id);
        return { outgoing: map };
      });
      sessionId = created.id;
    }
    // A chat that went on in another agent carries the earlier conversation, hidden, on its next message, and any pictures
    // that travel with it. Kept until that message is really sent (a Retry still carries it).
    const carried = get().carryBySession[sessionId];
    const images = carried?.images ?? [];
    let attachments = out.attachments;
    if (images.length > 0) {
      const have = new Set(attachments.filter((a) => a.kind === 'image').map((a) => a.path));
      const extra = images.filter((p) => !have.has(p)).map((p) => ({ kind: 'image' as const, path: p }));
      if (extra.length > 0) attachments = [...extra, ...attachments];
    }
    // ticket 1874: the bubble's id goes with it, so the host's row answers it and a Retry is the same message. A bubble saved by an older
    // build has no uuid: the host makes one.
    const clientId = UUID.test(out.id) ? out.id : undefined;
    // The last look before it leaves this window; from the next line on it cannot be taken back.
    if (takenBack(out.id)) return kept;
    set((s) => ({ outgoing: patchOutgoing(s.outgoing, sessionId!, out.id, { handed: true }) }));
    const sent = await sendTo(sessionId, carried?.text ? `${carried.text}\n${out.text}` : out.text, attachments, out.mode, clientId, background);
    if (!sent.sent) return failed(sessionId);
    if (carried) set((s) => { const { [sessionId!]: _gone, ...rest } = s.carryBySession; return { carryBySession: rest }; });
    set((s) => ({ outgoing: removeOutgoing(s.outgoing, sessionId, out.id) }));
    return { ...sent, sessionId };
  };

  const sendTo = async (sessionId: string, text: string, attachments: AttachmentRef[], mode: SendMode, clientId?: string, quiet = false): Promise<SendResult> => {
    const status = get().sessions[sessionId]?.status;
    const working = status === 'working';
    // ticket 199: a chat waiting on an approval or a question is mid-turn too: the agent holds the message until it is answered.
    const midTurn = working || status === 'needs_you';
    // ticket 63: 'queue' (Enter mid-turn) goes straight to the host, which folds it into the running turn at the next tool
    // boundary like the terminal does; until then it shows as a queued bubble (Message.queued) that can be edited or cancelled.
    // ticket 199: 'now' (Send now) is cut-and-send in one request; 'redirect' stops the turn and sends in one request too.
    // ticket 1878: one request, so the host has the words before anything stops (every agent's `send` cuts its own turn for a redirect).
    const delivery: SendDelivery | undefined = midTurn && mode === 'now' ? 'now' : working && mode === 'redirect' ? 'redirect' : undefined;
    return (await sendNow(sessionId, text, attachments, delivery, clientId, quiet)) ? { sent: true } : notSent();
  };


  // Spec §8: the window record (strip, active project, layout) is what restore uses, so every change
  // is persisted. It goes through the bridge: main owns window records (it registered this window
  // under the bridge's windowId), resolves cross-window moves, and writes them to the host.
  const windowState = (s: ReturnType<typeof get>) => ({
    projectIds: s.windowProjectIds,
    activeProjectId: s.activeProjectId,
    layout: {
      sidebarOpen: s.sidebarOpen, rightPanel: s.rightPanel, sizes: s.sizes, drawer: s.drawer,
      ...(s.panelMaximized && s.rightPanel.open ? { panelExpanded: true } : {}),
      nav: s.nav,
      ...(s.chatHistory.places.length > 0 ? { chatHistory: s.chatHistory } : {}),
      ...(s.dedicatedProjectId ? { dedicatedProjectId: s.dedicatedProjectId } : {}),
      // Polish A: the chat in front per tab (and the one a closed tab had), so a relaunch opens exactly that chat.
      activeSessionByProject: activeChats(s),
      // ticket 217: a project's chat columns, remembered per window (only projects with two or more).
      ...(Object.keys(columnsToSaved(s.columns)).length > 0 ? { chatColumns: columnsToSaved(s.columns) } : {}),
      // ticket 69: terminal tabs and drawer terminals come back after a relaunch (the host restores their output).
      terminals: s.terminals, drawerTerminals: s.drawerTerminals,
      // Polish A: a window whose tabs were all closed is still open (on Home) and restores after ⌘Q.
      ...(s.windowProjectIds.length === 0 ? { emptyHome: true as const } : {}),
      ...(s.view !== 'chat' ? { otherView: true as const } : {}),
    },
  });
  let lastWindow = JSON.stringify(windowState(get()));
  let inflight = lastWindow;
  const markWindow = (key: string, ok: boolean) => {
    if (ok && JSON.stringify(windowState(get())) === key) { lastWindow = key; inflight = key; return; }
    if (inflight === key) inflight = lastWindow;
  };
  const unsubLayout = store.subscribe((s) => {
    if (s.boot.status !== 'ready') return; // hydrate sets these from the host; don't echo partial state
    if (useHostUi.getState().remote) return; // a remote window's projects live on that machine; this Mac keeps its own window list
    if (s.windowKind === 'view') return; // ticket 7: a view window owns no strip or layout (main keeps only its bounds)
    if (s.resizing) return; // a drag writes once, on release
    const state = windowState(s);
    const key = JSON.stringify(state);
    if (key === lastWindow || key === inflight) return;
    if (isAdopting()) { lastWindow = key; inflight = key; return; } // ticket 569: main pushed this state; writing it back would return a stale copy
    inflight = key;
    const rev = nextWindowRev(); // ticket 731: numbered, so main can tell which pushes already include this change
    void preload().persistWindow({ ...state, rev, seenSeq: seenWindowSeq() }).then(
      () => { markWindow(key, true); },
      () => {
        windowRevFailed(rev);
        markWindow(key, false);
        // One retry. A second failure stops, so a dead bridge cannot spin.
        queueMicrotask(() => {
          if (lastWindow === key || inflight === key) return;
          if (JSON.stringify(windowState(get())) !== key || isAdopting()) return;
          const live = windowState(get());
          if (JSON.stringify(live) !== key) return;
          inflight = key;
          const rev2 = nextWindowRev();
          void preload().persistWindow({ ...live, rev: rev2, seenSeq: seenWindowSeq() }).then(
            () => { markWindow(key, true); },
            () => { windowRevFailed(rev2); markWindow(key, false); },
          );
        });
      },
    );
  });

  // ticket 217: a project's chat columns follow the chat in front and which chats still exist: a sidebar click, New chat, an
  // archive or a restore changes the focused slot; an archived or popped-out chat leaves its column.
  const unsubColumns = store.subscribe((s, prev) => {
    if (s.boot.status !== 'ready' || s.windowKind === 'view') return;
    if (s.activeSessionByProject === prev.activeSessionByProject && s.sessions === prev.sessions && s.columns === prev.columns
      && s.windowProjectIds === prev.windowProjectIds && s.views === prev.views && s.pendingArchive === prev.pendingArchive
      && s.sessionsLoad === prev.sessionsLoad && s.boot === prev.boot) return;
    let next = s.columns;
    for (const pid of Object.keys(s.columns)) {
      if (!s.windowProjectIds.includes(pid)) continue;
      const loaded = s.sessionsLoad[pid]?.status === 'ready';
      const valid = loaded ? (id: string): boolean => {
        const x = s.sessions[id];
        return x !== undefined && x.projectId === pid && !x.archived && !s.pendingArchive[id] && poppedSession(s, pid, id) === null;
      } : null;
      const cur = s.columns[pid];
      const r = reconcileColumns(cur, s.activeSessionByProject[pid] ?? null, valid);
      if (r === cur) continue;
      if (next === s.columns) next = { ...s.columns };
      if (r.slots.length <= 1) delete next[pid]; else next[pid] = r;
    }
    if (next !== s.columns) store.setState({ columns: next });
  });

  // Polish A: a popped-out view of this window that went away (window closed or docked back) can be popped out again.
  let knownViews = get().views;
  const unsubViews = store.subscribe((s) => {
    if (s.views === knownViews) return;
    const before = knownViews;
    knownViews = s.views;
    if (s.windowKind === 'view' || s.boot.status !== 'ready') return;
    const gone = Object.values(before).filter((v) => !s.views[v.id] && v.homeWindowId === s.windowId);
    for (const v of gone) pushClosed({ kind: 'view', spec: { kind: v.kind, projectId: v.projectId, ref: v.ref } });
  });
  /** ticket 2002: the panel's terminal in front takes the keyboard, when the person (not the app) brought it up and there is one. */
  const takePanelTerminalKeys = (): void => {
    const pid = get().activeProjectId;
    if (!pid || isOpeningByApp() || !(get().terminals[pid] ?? []).some((t) => !t.inChat)) return;
    takeTerminalKeys(PANEL_TERMINAL_INPUT);
  };
  const pushClosed = (e: ClosedEntry) => set((s) => ({ closedTabs: [...s.closedTabs, e].slice(-LIFECYCLE.closedTabsMax) }));

  /**
   * ticket 53 ⌘⇧T for what ⌘W closed inside a project: the chat, panel, drawer, Browser tab (same URL) or Terminal tab (a
   * fresh shell in the project; the old one was stopped). False when it cannot come back (project or chat archived, or
   * the project now lives in another window: that window comes forward with the chat instead).
   */
  const reopenInside = async (e: Exclude<ClosedEntry, { kind: 'tab' } | { kind: 'view' }>): Promise<boolean> => {
    const projectId = e.projectId;
    if (projectId !== null) {
      const p = get().projects[projectId];
      if (!p || p.archived) return false;
      if (e.kind === 'chat' && (!get().sessions[e.sessionId] || get().sessions[e.sessionId]?.archived)) return false;
      if (!(await placeHere(projectId, e.kind === 'chat' ? e.sessionId : undefined))) return true;
      if (get().activeProjectId !== projectId) await openProject(projectId);
    }
    switch (e.kind) {
      case 'chat': selectSession(e.projectId, e.sessionId); break;
      case 'panel': set({ view: 'chat', rightPanel: panelOn(e.tab) }); break;
      case 'drawer': if (!get().drawer.open) api.toggleDrawer(); break;
      case 'browser':
        preload().browser.newTab(e.projectId, e.url || undefined);
        set({ view: 'chat', rightPanel: { open: true, tab: 'browser' } });
        break;
      case 'terminal': await api.openTerminal(); break;
    }
    return true;
  };

  const putSession = (x: Session) => set((s) => ({ sessions: { ...s.sessions, [x.id]: x } }));
  const unhide = (sessionId: string) => set((s) => {
    const { [sessionId]: _gone, ...rest } = s.pendingArchive;
    return { pendingArchive: rest };
  });
  const pendingArchives = new Map<string, ReturnType<typeof setTimeout>>();
  const flushArchive = async (sessionId: string) => {
    const t = pendingArchives.get(sessionId);
    if (t !== undefined) { clearTimeout(t); await commitArchive(sessionId); }
  };
  const bumpArchive = () => set((s) => ({ archiveRev: s.archiveRev + 1 }));
  const commitArchive = async (sessionId: string) => {
    pendingArchives.delete(sessionId);
    dismissSessionToasts(sessionId);
    try {
      const s = await callAfterReconnect('session.archive', { sessionId });
      if (s) putSession(s);
      else { const cur = get().sessions[sessionId]; if (cur) putSession({ ...cur, archived: true }); }
      bumpArchive();
    } catch (e) {
      fail("Couldn't archive the chat")(e);
    } finally {
      unhide(sessionId);
    }
  };

  const beginInProject = async (projectId: string, keep?: DraftChips): Promise<void> => {
    if (!get().windowProjectIds.includes(projectId) && !(await preload().openPlace(projectId, { newChat: true })).here) return;
    await openProject(projectId, keep);
    await newSession(keep ? { keep } : {});
    set({ homeIn: projectId });
  };

  const newChatHere = async (): Promise<void> => {
    const at = projectOfChatInFront(get());
    if (at) await beginInProject(at); else openNewChat();
  };

  // A project's own window stays on its project. In a main window ⌘N is always the start screen (with Recent), with the project in front kept
  // selected in its In row; a project's own "New chat" row starts there too (ticket 1388).
  const openNewChat = () => set((s) => {
    const own = focusedProjectId(s);
    if (own) {
      return {
        activeProjectId: own, homeIn: own, view: 'chat' as const, composerFocus: s.composerFocus + 1,
        activeSessionByProject: { ...s.activeSessionByProject, [own]: null },
        draft: { ...s.draft, ...draftDefaults(s, own) },
      };
    }
    // ticket 1734: New chat (the top button, the key, the menu) is a normal chat with no project, whatever project is in front; a start screen already open keeps
    // its In choice. A chat in one project starts from that project's own New chat mark.
    const keep = s.activeProjectId ? null : s.homeIn ?? null;
    return {
    activeProjectId: null,
    homeIn: keep,
    windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, null),
    view: 'chat',
    composerFocus: s.composerFocus + 1,
    draft: { ...draftDefaults(s, null) },
    };
  });


  // ticket 697: every chat or project this window comes to is added to its Back / Forward trail. Back / Forward set `navigating`
  // while they move, so the place they land on is not recorded again (and the trail ahead is not cut).
  // ticket 715: nor is a front project that main pushed (window.changed). Main sends every saved window state back to this window,
  // and on a busy Mac the echo of a state saved just before a step lands after it: recording that brief flip added the chat
  // you came from (and the one you went to) to the trail again, so the next Back returned where you had just been.
  let navigating = false;
  const unsubHistory = store.subscribe((s, prev) => {
    if (s.boot.status !== 'ready' || s.windowKind === 'view' || navigating || isAdopting()) return;
    const place = currentPlace(s);
    if (!place) return;
    const before = prev.boot.status === 'ready' ? currentPlace(prev) : null;
    if (before && before.projectId === place.projectId && before.sessionId === place.sessionId) return;
    const next = recordPlace(s.chatHistory, place);
    if (next !== s.chatHistory) store.setState({ chatHistory: next });
  });

  // ticket 1889: which chat was left to answer another one. Pages in between (Home, Settings) do not count as a chat.
  let lastChat: { projectId: string; sessionId: string } | null = null;
  const unsubCameFrom = store.subscribe((s) => {
    if (s.boot.status !== 'ready' || s.windowKind === 'view' || isAdopting()) return;
    const at = currentPlace(s);
    if (!at?.sessionId || lastChat?.sessionId === at.sessionId) return;
    const before = lastChat;
    lastChat = { projectId: at.projectId, sessionId: at.sessionId };
    const next = !isChatWaiting(s, at.sessionId) || s.cameFrom?.sessionId === at.sessionId ? null : s.cameFrom ?? before;
    if (next !== s.cameFrom) store.setState({ cameFrom: next });
  });

  // ticket 1933: "quote where you were" belongs to the visit a search made: it goes once another chat is in front.
  const unsubRevealedFrom = store.subscribe((s) => {
    const at = s.revealedFrom ? currentPlace(s)?.sessionId : undefined;
    if (at && at !== s.revealedFrom?.to) store.setState({ revealedFrom: null });
  });

  const historyStep = (dir: -1 | 1): boolean => {
    const s = get();
    // On a page that is not a chat (Settings, All chats, Projects) Back first returns to the chat you left; Forward goes on from there.
    const here = s.chatHistory.places[s.chatHistory.index];
    const target = dir === -1 && currentPlace(s) === null && here && placeIsOpenable(s, here)
      ? { place: here, index: s.chatHistory.index }
      : stepTarget(s.chatHistory, dir, (p) => placeIsOpenable(s, p));
    if (!target) return false;
    const { place, index } = target;
    navigating = true;
    let opened: Promise<void> | null = null;
    try {
      if (isStartPlace(place)) openNewChat();
      else {
        if (get().activeProjectId !== place.projectId || get().view !== 'chat') opened = openProject(place.projectId);
        selectSession(place.projectId, place.sessionId);
      }
      // Last, on purpose: every state saved with this window while it moves already names the place it is moving TO. Saving the
      // new trail position first would save the OLD project beside it, and main's echo of that would flip the window back.
      set((st) => ({ chatHistory: moveTo(st.chatHistory, index) }));
    } finally { navigating = false; }
    void opened;
    return true;
  };

  /** ticket 456: the Projects page in a main window (nothing in front; the tabs stay); a project's own window opens its switcher. */
  const openProjects = () => {
    // A popped-out window is one view. The Projects page cannot stay there (the view is put back in front).
    // The project switcher is what the Projects chord does in a project's own window.
    if (get().windowKind === 'view' || focusedProjectId(get())) { set({ paletteOpen: true, paletteScope: 'recent' }); return; }
    set((s) => ({
      activeProjectId: null,
      windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, null),
      view: 'projects', archivedProjectsOpen: false, projectsLegacyTab: null, paletteOpen: false,
    }));
  };

  /** ticket 727: Home; like Projects it rests a window with nothing in front (a project's own window shows it too). */
  const openHome = () => {
    set((s) => ({
      activeProjectId: null,
      windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, null),
      view: 'home', paletteOpen: false,
    }));
  };

  /**
   * ticket 217: take `chat` out of the project's columns (the slot at `at`, else the one showing `chat`) and focus its
   * neighbour. False when the project is not in columns, or the chat is not in one (the caller does the single-chat thing).
   */
  const closeColumnOf = (projectId: string, chat: string | null, at?: number): boolean => {
    const s = get();
    const cols = s.columns[projectId];
    if (!cols || cols.slots.length < 2) return false;
    const index = at ?? cols.slots.indexOf(chat);
    if (index < 0) return false;
    const next = withoutColumn(cols, index);
    const front = next.slots[next.focus] ?? null;
    if (front) markChatSwitch(front);
    set((st) => ({
      columns: next.slots.length > 1 ? { ...st.columns, [projectId]: next } : Object.fromEntries(Object.entries(st.columns).filter(([k]) => k !== projectId)),
      activeSessionByProject: { ...st.activeSessionByProject, [projectId]: front },
      view: 'chat',
    }));
    if (front && !get().messagesLoad[front]) void loadMessages(client, store, front);
    return true;
  };

  /** The project's open chats as given, with the focused slot's chat in front; `caret` puts the caret in its message box. */
  const putColumns = (pid: string, cols: ColumnsState, caret: boolean): void => {
    const front = cols.slots[cols.focus] ?? null;
    if (front && front !== get().activeSessionByProject[pid]) markChatSwitch(front);
    if (front) openedDrafts.delete(pid);
    set((st) => {
      const { [pid]: _gone, ...rest } = st.columns;
      return {
        columns: cols.slots.length > 1 ? { ...rest, [pid]: cols } : rest,
        activeSessionByProject: { ...st.activeSessionByProject, [pid]: front }, view: 'chat',
        ...(caret ? { composerFocus: st.composerFocus + 1 } : {}),
      };
    });
    if (front && !get().messagesLoad[front]) void loadMessages(client, store, front);
  };

  const withSession = (fn: (id: string) => Promise<unknown>) => async () => {
    const id = selectActiveSessionId(get());
    if (id) await fn(id);
  };

  const popOut = async (spec: ViewSpec) => {
    try {
      const r = await preload().views.popOut(spec);
      if (!r.ok) toast({ title: "Couldn't pop out", description: r.reason, tone: 'error' });
    } catch (e) {
      fail("Couldn't pop out")(e);
    }
  };

  const api: Actions = {
    popOut,
    async popOutChat() {
      const s = get();
      const sessionId = selectActiveSessionId(s);
      if (s.windowKind === 'view' || !s.activeProjectId || !sessionId) return;
      const own = s.sessions[sessionId];
      await popOut(own ? popOutSpecOf(own) : { kind: 'session', projectId: s.activeProjectId, ref: { sessionId } }); // ticket 1587: a CEO / Team Lead leaves by role
    },
    async dockBack(viewId) {
      if (viewId) { await preload().views.dock(viewId).catch(fail("Couldn't dock back")); return; }
      if (get().windowKind === 'view') { await preload().views.dockThisWindow().catch(fail("Couldn't dock back")); return; }
      // ⌥⌘B in a project window: dock back the chat in front when it is popped out.
      const s = get();
      const popped = s.activeProjectId ? poppedSession(s, s.activeProjectId, selectActiveSessionId(s)) : null;
      if (popped) await preload().views.dock(popped.id).catch(fail("Couldn't dock back"));
    },
    async adoptDockedView(view) {
      const s = get();
      if (s.windowKind === 'view') return;
      // The docked view may still be listed until its view.changed arrives: drop it now so nothing waits on it.
      const { [view.id]: _gone, ...rest } = s.views;
      set({ views: rest });
      if (s.activeProjectId !== view.projectId || !s.windowProjectIds.includes(view.projectId)) await openProject(view.projectId);
      const p = view.projectId;
      if (view.kind === 'session' && view.ref.sessionId) selectSession(p, view.ref.sessionId);
      else if (view.kind === 'diff') set({ rightPanel: panelOn('diff') });
      else if (view.kind === 'file' && view.ref.path) {
        const path = view.ref.path;
        set((st) => ({ rightPanel: panelOn('files', 'files'), fileTarget: { projectId: p, path, nonce: (st.fileTarget?.nonce ?? 0) + 1 } }));
      } else if (view.kind === 'browser' && view.ref.tabId) {
        // ticket 65: the tab comes home to the panel's Browser tab, in front.
        set({ rightPanel: { open: true, tab: 'browser' } });
        preload().browser.selectTab(p, view.ref.tabId);
      } else if (view.kind === 'terminal' && view.ref.terminalId) {
        const id = view.ref.terminalId;
        const launch = view.ref.launch as TerminalTab['launch'];
        // A terminal that came home to a different window (its source closed) gets its tab here, same PTY id.
        set((st) => ({
          terminals: (st.terminals[p] ?? []).some((t) => t.id === id) ? st.terminals : { ...st.terminals, [p]: [...(st.terminals[p] ?? []), { id, ...(launch ? { launch } : {}) }] },
          rightPanel: { open: true, tab: 'terminal' },
        }));
      }
    },
    openProject,
    historyStep,
    setNav: (patch) => set((s) => ({ nav: { ...s.nav, ...patch } })),
    toggleExpanded(projectId, open) {
      set((s) => {
        const has = s.nav.expanded.includes(projectId);
        const want = open ?? !has;
        if (want === has) return {};
        return { nav: { ...s.nav, expanded: want ? [...s.nav.expanded, projectId] : s.nav.expanded.filter((id) => id !== projectId) } };
      });
    },
    async reattachProject(projectId) {
      try { await preload().reattach(projectId); } catch (e) { fail("Couldn't re-attach")(e); }
    },
    async openProjectWindow(projectId) {
      const s = get();
      const offset = { kind: 'new-window' as const, screenX: window.screenX + RENDERER.newWindowOffsetPx, screenY: window.screenY + RENDERER.newWindowOffsetPx };
      try {
        if (s.windowProjectIds.includes(projectId)) {
          // Already alone in this window: it is in its own window; bring it to the front here.
          if (s.windowProjectIds.length <= 1) { await openProject(projectId); return; }
          await preload().moveProject(projectId, offset);
          return;
        }
        // ticket 76: open in another window → focus it; open nowhere → a new project window (never a tab here).
        await preload().openPlace(projectId, { newWindow: true });
      } catch (e) {
        fail("Couldn't open a new window")(e);
      }
    },
    openBrowser(spec) {
      if (!spec) { if (get().view === 'chats') set((s) => ({ view: 'chat', composerFocus: s.composerFocus + 1 })); return; }
      // ticket 1899: every list of chats is the All chats page, on the chats asked for.
      if (spec.kind === 'chats') { api.openAllChats(spec.projectId, undefined, { noProject: spec.projectId === null && !focusedProjectId(get()) }); return; }
      openProjects();
    },
    openAllChats: (projectId, filter, opts) => set((s) => ({ view: 'chats', chatsFor: projectId ?? null, chatsNoProject: opts?.noProject === true && !projectId, chatsStartFilter: filter ?? null, chatsStartQuery: opts?.query ?? '', chatsOpened: s.chatsOpened + 1, paletteOpen: false })),
    openOutputs: (projectId, focusId) => set((s) => ({
      view: 'outputs', outputsFor: projectId ?? null, outputsFocus: focusId ?? null, outputsOpened: s.outputsOpened + 1, paletteOpen: false,
      settingsReturn: s.view === 'outputs' || s.view === 'settings' ? s.settingsReturn : s.view,
    })),
    async continueFromOutput(id) {
      const asked = focusAsk(); // ticket 1882
      let got: { projectId: string; text: string; name: string };
      try { got = await client.call('output.continue', { id }); }
      catch (err) { toast({ title: OUTPUTS.copy.missing, description: err instanceof Error ? err.message : String(err), tone: 'error' }); return; }
      if (got.projectId === LIBRARY.noProject) { toast({ title: OUTPUTS.copy.noProject, tone: 'error' }); return; }
      if (!get().windowProjectIds.includes(got.projectId)) {
        const opened = await preload().openPlace(got.projectId, { newChat: true });
        if (!opened.here) {
          try { await navigator.clipboard?.writeText(got.text); } catch { /* the notice still says to paste */ }
          toast({ title: LIBRARY.copy.openedElsewhere });
          return;
        }
      }
      if (get().activeProjectId !== got.projectId || !get().windowProjectIds.includes(got.projectId)) await openProject(got.projectId);
      await newSession();
      const st = get();
      if (st.activeProjectId === got.projectId && (st.activeSessionByProject[got.projectId] ?? null) === null) {
        set((s) => ({ view: 'chat', composerFocus: s.composerFocus + (asked.movedOn() ? 0 : 1), composerInsert: { text: got.text, nonce: (s.composerInsert?.nonce ?? 0) + 1 } }));
      }
    },
    closeAllOpen(projectId) {
      const { windowProjectIds, openByWindow, windowId } = get();
      if (!windowProjectIds.includes(projectId)) {
        const elsewhere = Object.entries(openByWindow).some(([w, ids]) => w !== windowId && ids.includes(projectId));
        toast({ title: elsewhere ? CLOSE_MANY.copy.closeAllOtherWindow : CLOSE_MANY.copy.closeAllNotOpen });
        return;
      }
      const terminals = panelTerminals(get(), projectId).map((t) => t.id);
      void askCloseAll(client, projectId, terminals, !useHostUi.getState().remote).then((asked) => { if (!asked) toast({ title: CLOSE_MANY.copy.closeAllNone }); });
    },
    putAwayFinished(projectId) {
      const ids = finishedChats(get(), projectId).map((x) => x.id);
      if (!askPutAwayFinished(ids, projectId)) toast({ title: CLOSE_MANY.copy.menuFinishedNone });
    },
    async openTerminalIn(projectId) {
      if (!(await placeHere(projectId))) return;
      if (get().activeProjectId !== projectId) await openProject(projectId);
      await api.openTerminal();
    },
    openImport: (projectId, focus) => set({ importFor: projectId, importFocus: projectId ? focus ?? null : null }),
    async pinProject(projectId, pinned) {
      const before = get().projects[projectId];
      if (!before) return;
      const rank = pinned ? Math.max(0, ...Object.values(get().projects).map((p) => p.pinRank ?? 0)) + 1 : undefined;
      const { pinRank: _r, ...rest } = before;
      // ticket 110: a pinned quick chat is a sandbox project from now on (the host says the same).
      set((s) => ({ projects: { ...s.projects, [projectId]: { ...rest, pinned, ...(rank ? { pinRank: rank } : {}), ...(pinned && isQuickChat(before) ? { quick: false } : {}) } } }));
      try {
        const p = await client.call('project.setPinned', { projectId, pinned });
        if (p) set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
      } catch (e) {
        set((s) => ({ projects: { ...s.projects, [projectId]: before } }));
        fail(pinned ? "Couldn't pin the project" : "Couldn't unpin the project")(e);
      }
    },
    movePinnedProject: (projectId, delta) => movePinnedTo(projectId, delta < 0 ? 'up' : 'down'),
    movePinnedProjectTo: movePinnedTo,
    moveManual(list, visible, id, to) {
      set((s) => {
        const bucket = list.kind === 'chats' ? list.projectId : 'quick';
        const cur = list.kind === 'projects' ? s.nav.order.projects : (s.nav.order.chats[bucket] ?? []);
        const next = moveWithin(visible, cur, id, to);
        if (!next) return {};
        const pruned = pruneManual(next, (x) => (list.kind === 'chats' ? s.sessions[x] !== undefined : s.projects[x] !== undefined));
        // ticket 383: moving a project by hand (sidebar or tab strip) means "my order": the window switches to Manual.
        if (list.kind === 'projects') return { nav: { ...s.nav, projectSort: 'manual', order: { ...s.nav.order, projects: pruned } } };
        const chats = { ...s.nav.order.chats, [bucket]: pruned };
        const keys = Object.keys(chats);
        for (const k of keys.slice(0, Math.max(0, keys.length - SIDEBAR_NAV.manualProjectsMax))) delete chats[k];
        // ticket 1650: only pinned chats are placed by hand (the sidebar offers a hand-move on pinned rows only); the window's chat sort is never changed.
        return { nav: { ...s.nav, order: { ...s.nav.order, chats } } };
      });
    },
    async openMaster(projectId) {
      // ticket 1587: one click on a project's Master row. The chat when it exists (the store, else the host), else a draft: no chat or process exists until the first send.
      let id = masterIdOf(get().sessions, projectId);
      if (id === null) { try { id = (await client.call('master.get', { projectId })).sessionId; } catch { id = null; } }
      if (id !== null) { await api.openChat(projectId, id); return; }
      await beginInProject(projectId);
      // ticket 1602: asked from a window that does not hold the project (a popped-out CEO window), main opened the project where it belongs: the draft is not made here.
      if (!get().windowProjectIds.includes(projectId)) return;
      set({ masterPending: { projectId } });
    },
    async openAppMaster() {
      let id = appMasterIdOf(get().sessions);
      if (id === null) { try { id = (await client.call('master.get', { projectId: null })).sessionId; } catch { id = null; } }
      const projectId = id !== null ? get().sessions[id]?.projectId ?? null : null;
      if (id !== null && projectId !== null) { await api.openChat(projectId, id); return; }
      api.openHome();
    },
    async askAppMaster(text, attachments = []) {
      // ticket 1587 slice 4: the one app-level master. The chat when it exists (the store, else the host), else made now from the pickers of the box.
      const none: SendResult = { sent: false, cliMissing: false };
      let id = appMasterIdOf(get().sessions);
      if (id === null) { try { id = (await client.call('master.get', { projectId: null })).sessionId; } catch { id = null; } }
      let projectId = id !== null ? get().sessions[id]?.projectId ?? null : null;
      if (id === null || projectId === null) {
        const d = get().draft;
        const profile = get().profiles.find((p) => p.id === d.profileId);
        try {
          const r = await client.call('master.ensure', {
            projectId: null, asPicked: true, ...(d.profileId ? { profileId: d.profileId } : {}), kind: profile?.provider ?? 'claude', permissionMode: d.mode, ...(d.model ? { model: d.model } : {}),
          });
          set((st) => ({ sessions: { ...st.sessions, [r.session.id]: r.session }, ...(r.project ? { projects: { ...st.projects, [r.project.id]: r.project } } : {}) }));
          id = r.sessionId; projectId = r.session.projectId;
        } catch (e) { failSend(`Couldn't reach the ${GLOSSARY.roles.ceo}`)(e); return none; }
      }
      await api.openChat(projectId, id);
      if (selectActiveSessionId(get()) !== id) return none;
      return api.send({ text, attachments, mode: 'send' });
    },
    async newChatInProject(projectId) {
      // ticket 76: same open rule as every other surface. ticket 104: a project shown in another window (or opened in a new
      // one) gets its new chat THERE: main asks that window to start it (startNewChatHere), not only to come forward.
      await beginInProject(projectId);
    },
    /** The In chip: a project, or no project. Nothing is created until the first send. */
    placeNewChat(projectId: string | null, opts?: { ownWords?: boolean }) {
      // The draft moves with what the pickers show (CLI, model, mode): choosing a place never changes them.
      const keep = chipsOf(get().draft);
      if (opts?.ownWords) {
        if (projectId) openedDrafts.add(projectId);
        set((s) => ({
          activeProjectId: projectId, homeIn: projectId, view: 'chat' as const,
          ...(projectId ? { activeSessionByProject: { ...s.activeSessionByProject, [projectId]: null } } : {}),
          windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, projectId),
          draft: { ...s.draft, ...landDraft(s, projectId, keep) },
        }));
        return;
      }
      const move = () => moveTypedDraft(get().activeProjectId ?? '', projectId ?? '');
      if (projectId) {
        if (get().windowProjectIds.includes(projectId)) { move(); void beginInProject(projectId, keep); return; }
        // ticket 1953: a project shown in another window opens there; the words then stay in this box.
        void preload().openPlace(projectId, { newChat: true }).then(async (r) => {
          if (!r.here) return;
          move();
          await openProject(projectId, keep);
          await newSession({ keep });
          set({ homeIn: projectId });
        });
        return;
      }
      move();
      set((s) => ({
        activeProjectId: null,
        homeIn: null,
        view: 'chat' as const,
        windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, null),
        composerFocus: s.composerFocus + 1,
        draft: { ...s.draft, ...landDraft(s, null, keep) },
      }));
    },
    async startNewChatHere(projectId) {
      if (!(await booted())) return;
      const p = get().projects[projectId];
      if (!p || p.archived) return;
      await openProject(projectId);
      await newSession();
      set((s) => ({ view: 'chat', composerFocus: s.composerFocus + 1 }));
    },
    selectSession,
    newSession,
    async newInFocus(pane, kind) {
      const s = get();
      const asked = focusAsk();
      notePane(pane, kind); // ticket 633: the area keeps the key while its new item mounts
      const target = newTarget(s, pane, kind);
      const pid = s.activeProjectId;
      if (target === 'none') noteNothing('open');
      else if (target === 'terminal') {
        // From the panel's terminals the new tab takes focus; from the drawer focus stays in the drawer.
        await api.openTerminal(undefined, { keys: pane !== 'drawer' });
      } else if (target === 'browser' && pid) { preload().browser.newTab(pid); set({ rightPanel: { open: true, tab: 'browser' } }); }
      else await newSession();
    },
    newTerminalChat: () => newSession({ as: 'terminal' }),
    startTerminal,
    startClaudeTerminal,
    switchDraftToChat: () => { const at = get().activeProjectId; if (at) rememberSurface(at, 'chat'); set((st) => ({ draft: { ...st.draft, surface: undefined }, composerFocus: st.composerFocus + 1 })); },
    switchDraftToTerminal: () => {
      const st = get();
      if (!st.activeProjectId || !canStartInTerminal(st.profiles.find((p) => p.id === st.draft.profileId))) return;
      rememberSurface(st.activeProjectId, 'terminal'); // ticket 1893: a pick in the switch is kept for the next New chat
      set((x) => ({ draft: { ...x.draft, surface: 'terminal' }, composerFocus: x.composerFocus + 1 }));
    },
    startAntigravity,
    newAntigravityChat: async () => {
      const list = get().profiles.filter((p) => isAntigravityAgent(p));
      const last = usePrefs.getState().lastProfileId;
      const pick = list.find((p) => p.id === last) ?? list[0];
      if (!pick) return;
      await newSession();
      set((st) => ({ draft: { ...st.draft, profileId: pick.id, model: null } }));
      rememberProfile(get().activeProjectId, pick.id, 'antigravity');
    },
    openChatTerminal,
    newChat,
    newChatHere,
    async bringProjectHere(projectId) {
      if (get().windowProjectIds.includes(projectId)) { await openProject(projectId); return; }
      const r = await preload().openPlace(projectId, { mode: 'bringHere' });
      if (r.here) await openProject(projectId);
    },
    async setWindowLocked(locked) {
      if (!(await preload().setWindowLocked(locked))) { fail(locked ? "Couldn't lock this window" : "Couldn't unlock this window")(new Error('refused')); return; }
      await api.refreshWindowLocks();
    },
    askUnlock: (projectId) => set({ unlockFor: projectId }),
    async unlockAndMove(projectId) {
      set({ unlockFor: null });
      await preload().moveProject(projectId, { kind: 'window', windowId: get().windowId, index: Number.MAX_SAFE_INTEGER, unlock: true });
      await api.refreshWindowLocks();
    },
    async refreshWindowLocks() {
      const ws = await preload().listWindows();
      set({
        windowLocks: Object.fromEntries(ws.map((w) => [w.id, w.locked])),
        windowDetached: Object.fromEntries(ws.map((w) => [w.id, w.detached === true])),
      });
    },
    async openChat(projectId, sessionId, mode) {
      closeTry();
      if (!knownLive(projectId, sessionId) && (await readIfArchived({ projectId, ...(sessionId ? { sessionId } : {}) }))) return;
      // ticket 7: the chat (asked for, or the one in front of it) is popped out: focus its window instead.
      const popped = poppedSession(get(), projectId, sessionId ?? get().activeSessionByProject[projectId] ?? null);
      if (popped) { void preload().views.focus(popped.id); return; }
      // ticket 76 the one open rule (main decides): in this window → here; open elsewhere → that window comes forward;
      // else here when this is a main window, or a new window when this is one project's own window.
      if (!get().windowProjectIds.includes(projectId)) {
        const r = await preload().openPlace(projectId, { ...(sessionId ? { sessionId } : {}), ...(mode && mode !== 'default' ? { mode } : {}) });
        if (!r.here) return;
      }
      // ticket 1572: a chat of a project this window already holds is selected AT ONCE (its messages are asked for now), while the host
      // records the open; before, the click waited for the project.open round trip (240 ms on a busy window) before asking for the chat.
      if (sessionId && get().sessions[sessionId] && get().sessionsLoad[projectId]) {
        warmChat(client, store, sessionId); // ticket 2014: the request goes before anything is drawn
        const opening = openProject(projectId, undefined, sessionId);
        selectSession(projectId, sessionId);
        takeChatTerminalKeys(projectId, sessionId);
        await opening;
        return;
      }
      await openProject(projectId);
      const st = get();
      const target = sessionId ?? (st.activeSessionByProject[projectId] ? undefined
        : Object.values(st.sessions).filter((x) => x.projectId === projectId && !x.archived && !st.pendingArchive[x.id] && x.kind !== 'shell' && !isTryLane(x.id))
          .sort((a, b) => b.lastEventAt - a.lastEventAt)[0]?.id);
      if (target) selectSession(projectId, target);
      if (sessionId) takeChatTerminalKeys(projectId, sessionId);
    },
    toggleDrawer() {
      const s = get();
      if (!s.activeProjectId) return; // Home has no folder for a shell (an open drawer shows again in the next project)
      if (s.drawer.open) { set({ drawer: { ...s.drawer, open: false }, composerFocus: s.composerFocus + 1 }); return; }
      const projectId = s.activeProjectId;
      set((st) => ({
        view: 'chat',
        drawer: { ...st.drawer, open: true },
        drawerTerminals: st.drawerTerminals[projectId] ? st.drawerTerminals : { ...st.drawerTerminals, [projectId]: uid('term') },
      }));
      const id = get().drawerTerminals[projectId];
      if (id) takeTerminalKeys(terminalInput(id));
    },
    ensureDrawerTerminal(projectId) {
      set((s) => (s.drawerTerminals[projectId] ? {} : { drawerTerminals: { ...s.drawerTerminals, [projectId]: uid('term') } }));
    },
    setDrawerHeight: (px) => set((s) => (s.drawer.height === px ? {} : { drawer: { ...s.drawer, height: px } })),
    moveDrawerToPanel() {
      const projectId = get().activeProjectId;
      const id = projectId ? get().drawerTerminals[projectId] : undefined;
      if (!projectId || !id) return;
      set((s) => {
        const { [projectId]: _moved, ...rest } = s.drawerTerminals;
        return {
          drawerTerminals: rest,
          drawer: { ...s.drawer, open: false },
          terminals: { ...s.terminals, [projectId]: [...(s.terminals[projectId] ?? []), { id }] },
          rightPanel: { open: true, tab: 'terminal' },
        };
      });
    },
    async keepProject(projectId) {
      const before = get().projects[projectId];
      if (!before || !isSandbox(before)) return;
      const name = projectLabel(before);
      const destDir = await preload().pickFolder({ purpose: 'keep', title: `Keep “${name}” as a project`, buttonLabel: 'Keep Here' });
      if (!destDir) return;
      // ticket 1926: the move stops every chat of the project: name the busy ones and ask first.
      const running = await checkChats(client);
      const busy = running === null ? null : running.filter((c) => !c.command && get().sessions[c.id]?.projectId === projectId).map((c) => c.title);
      if ((busy === null || busy.length > 0) && !(await useMoveConfirm.getState().ask(name, busy))) return;
      const p = await client.call('project.promote', { projectId, destDir }).catch(fail("Couldn't keep the scratch folder as a project"));
      if (!p) return;
      // A kept quick chat is a project now: it gets this window's strip tab when it is here (it left Quick chats).
      set((s) => ({ projects: { ...s.projects, [p.id]: p }, windowProjectIds: s.activeProjectId === p.id && !s.windowProjectIds.includes(p.id) ? [...s.windowProjectIds, p.id] : s.windowProjectIds }));
      toast({ title: `Kept “${projectLabel(p)}” as a project`, description: `Moved to ${p.path}. Its chats came with it.${busy === null || busy.length > 0 ? ` ${PROJECT_MOVE.stopped}` : ''}`, tone: 'success' });
    },
    async discardProject(projectId) {
      if (!isSandbox(get().projects[projectId])) return;
      await api.archiveProject(projectId);
    },
    async renameProject(projectId, name) {
      const before = get().projects[projectId];
      if (!before) return;
      const put = (p: Project) => set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
      put({ ...before, name });
      try {
        const p = await callAfterReconnect('project.rename', { projectId, name });
        if (p) put(p);
      } catch (e) {
        put(before);
        fail("Couldn't rename the project")(e);
      }
    },
    async archiveProject(projectId) {
      const before = get().projects[projectId];
      if (!before) return;
      // ticket 89: archived from inside its own project window → that window closes (it never becomes a second
      // all-projects window showing Home). Nothing changes on screen until the host agrees; a failure keeps it open.
      // Settings ▸ Archive brings the project back (as a tab in a main window).
      if (closesOnArchive(get(), projectId)) {
        try {
          await client.call('project.archive', { projectId });
          bumpArchive();
        } catch (e) {
          fail("Couldn't archive the project")(e);
          return;
        }
        preload().closeThisWindow();
        return;
      }
      const wasActive = get().activeProjectId === projectId;
      const order = stripOrder(get());
      const at = order.indexOf(projectId);
      const neighbour = order[at + 1] ?? order[at - 1] ?? null;
      // The tab leaves this window's strip (so the saved window never refills it); Undo puts it back in place.
      const slot = get().windowProjectIds.indexOf(projectId);
      const putBack = () => set((s) => {
        if (slot < 0 || s.windowProjectIds.includes(projectId)) return {};
        const ids = [...s.windowProjectIds];
        ids.splice(Math.min(slot, ids.length), 0, projectId);
        return { windowProjectIds: ids };
      });
      set((s) => ({
        projects: { ...s.projects, [projectId]: { ...before, archived: true } },
        windowProjectIds: s.windowProjectIds.filter((id) => id !== projectId),
      }));
      if (wasActive) {
        if (neighbour) void openProject(neighbour);
        else openProjects();
      }
      try {
        const p = await client.call('project.archive', { projectId });
        if (p) set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
        bumpArchive();
      } catch (e) {
        // The hop to `neighbour` (or Home, when there is none) is ours. Undo it. A move to some other
        // project while the host call was in flight stays where the user put it. A newer name stays too.
        set((s) => {
          const automatic = s.activeProjectId === null || s.activeProjectId === projectId || s.activeProjectId === neighbour;
          return {
            projects: { ...s.projects, [projectId]: { ...(s.projects[projectId] ?? before), archived: false } },
            ...(wasActive && automatic ? { activeProjectId: projectId } : {}),
          };
        });
        putBack();
        fail("Couldn't archive the project")(e);
        return;
      }
      const sandbox = isSandbox(before);
      toast({
        // ticket 108: one word per kind. A sandbox is discarded to the Archive (deleted only from Settings ▸ Archive).
        title: sandbox ? `Discarded “${projectLabel(before)}”` : `Archived “${projectLabel(before)}”`,
        description: sandbox ? 'Archived with its chats and files. Delete it for good at the foot of Projects.' : 'Hidden from your lists. The folder is kept.',
        durationMs: tuned('archiveToastMs'),
        secondaryAction: { label: ACTION_COPY.seeArchived, onClick: () => api.openArchivedProjects() },
        action: {
          label: 'Undo',
          onClick: () => {
            set((s) => ({ projects: { ...s.projects, [projectId]: { ...(s.projects[projectId] ?? before), archived: false } } }));
            putBack();
            // project.open un-archives on the host; reselect only if it was the tab in front.
            if (wasActive) void openProject(projectId).then(bumpArchive);
            else void client.call('project.open', { projectId }).then(bumpArchive, fail("Couldn't restore the project"));
          },
        },
      });
    },
    closeProject(projectId) {
      const s = get();
      if (!s.windowProjectIds.includes(projectId) && s.activeProjectId !== projectId) return;
      // ticket 415: a project with a working chat or one waiting for you asks once (Cancel is the default); anything else closes at once.
      const busy = Object.values(s.sessions).filter((x) => x.projectId === projectId && !x.archived
        && (x.status === 'working' || s.attention.some((a) => a.sessionId === x.id && a.kind !== 'done'))).map((x) => sessionLabel(x));
      if (busy.length > 0) { useCloseConfirm.getState().ask(projectId, busy); return; }
      api.closeProjectNow(projectId);
    },
    closeProjectNow(projectId) {
      const s = get();
      if (!s.windowProjectIds.includes(projectId) && s.activeProjectId !== projectId) return;
      const order = stripOrder(s);
      const at = order.indexOf(projectId);
      const neighbour = order[at + 1] ?? order[at - 1] ?? null;
      const wasActive = s.activeProjectId === projectId;
      const index = Math.max(0, s.windowProjectIds.indexOf(projectId));
      const sessionId = s.activeSessionByProject[projectId] ?? null;
      // Ticket 165: a locked window holds one project. Closing that project closes the window (⌘W on the tab did this; the strip is hidden while the window holds one project, so Close project is the same step).
      const closeWindow = s.windowKind !== 'view' && s.dedicatedProjectId !== null && order.filter((id) => id !== projectId).length === 0;
      // ticket 299: the tab's idle chats stop quietly, like ⌘W on a chat (a busy chat keeps running; the threads stay).
      void client.call('project.releaseIdle', { projectIds: [projectId] }).catch(() => undefined);
      const entry: ClosedEntry = { kind: 'tab', projectId, index, sessionId };
      pushClosed(entry);
      set((st) => ({ windowProjectIds: st.windowProjectIds.filter((id) => id !== projectId) }));
      if (wasActive && !closeWindow) {
        if (neighbour && neighbour !== projectId) void openProject(neighbour);
        else openProjects();
      }
      if (closeWindow) preload().closeThisWindow();
      const p = get().projects[projectId];
      // ticket 415: no dialog, but a calm notice with Undo (same place in the order, in front again if it was in front).
      toast({
        title: PROJECT_CLOSE.copy.toast(p ? projectLabel(p) : 'project'),
        description: PROJECT_CLOSE.copy.toastDetail,
        durationMs: tuned('undoToastMs'),
        action: {
          label: 'Undo',
          onClick: () => {
            if (get().windowProjectIds.includes(projectId)) return;
            set((st) => ({ closedTabs: st.closedTabs.filter((c) => c !== entry) }));
            set((st) => {
              const ids = st.windowProjectIds.filter((id) => id !== projectId);
              ids.splice(Math.min(index, ids.length), 0, projectId);
              return { windowProjectIds: ids };
            });
            if (!wasActive) return;
            void openProject(projectId).then(() => { if (sessionId && get().sessions[sessionId] && !get().sessions[sessionId]?.archived) selectSession(projectId, sessionId); });
          },
        },
      });
    },
    async closeFocused(pane, stripProjectId, kind) {
      const asked = focusAsk();
      notePane(pane, kind); // ticket 633: focus falls to <body> when the focused tab goes; the area must not change with it
      // ticket 1930: with an item up in Files' Opened view, ⌘W closes that item's tab first.
      const chatUp = selectActiveSessionId(get());
      const itemUp = pane === 'panel' && (kind ?? get().rightPanel.tab) === 'files' && filesViewOf(paneKey(get())) === 'opened' && !!chatUp && detailsMemory.get(chatUp).active !== null;
      const step = nextClose(get(), pane, stripProjectId, itemUp ? 'details' : kind);
      // Pane groups: the group in focus goes, the others stay; the panel goes with the last one. A group that is not open: nothing to close.
      const closeGroup = (k: PanelTab): boolean => {
        const key = paneKey(get());
        const l = usePaneStore.getState().get(key);
        if (!kind || !key) return false;
        // The view may have closed its own group already (a Terminal group goes with its last tab): only the panel's state is left to follow.
        if (!hasPane(l, k)) { const first = allPanes(l)[0]; if (first) openedByApp(() => api.openPanel(first)); else api.closePanel(); return true; }
        const next = closePane(l, k);
        const first = allPanes(next).find((p) => p !== 'info') ?? allPanes(next)[0];
        if (first) holdPanelFocus();
        usePaneStore.getState().set(key, next);
        if (first) openedByApp(() => api.openPanel(first)); else api.closePanel();
        return true;
      };
      const groupOpen = (k: PanelTab): boolean => hasPane(usePaneStore.getState().get(paneKey(get())), k);
      const focusComposer = () => set((s) => ({ composerFocus: s.composerFocus + 1 }));
      switch (step.do) {
        case 'window':
          preload().closeThisWindow();
          break;
        case 'settings':
          api.closeSettings();
          break;
        case 'panelTab': {
          // The panel holds focus while the tab goes (a closed terminal leaves the page and would drop focus to the message box), then the neighbour takes it.
          if (kind) holdPanelFocus();
          const gone = frontPanelTab(kind);
          const r = await closePanelTab(step.tab);
          const group = paneOfTab(step.tab);
          // The group in focus was closed already (its last tab went): nothing to close, never another group or the chat.
          if (r === 'none' && kind && !groupOpen(group)) { noteNothing('close'); return 'none'; }
          if (r === 'none') pushClosed({ kind: 'panel', projectId: step.projectId, tab: step.tab });
          // ticket 633: focus stays in the panel on the neighbour tab; with its last tab the panel (pane groups: that group) goes and the area keeps the key.
          if (r === 'none' || r === 'last') { if (!closeGroup(group)) api.closePanel(); }
          else if (r === 'closed') focusAreaItem('panel', kind ?? group, asked, gone);
          break;
        }
        case 'group':
          if (!groupOpen(step.kind) || !closeGroup(step.kind)) { noteNothing('close'); return 'none'; }
          break;
        case 'panel':
          pushClosed({ kind: 'panel', projectId: step.projectId, tab: get().rightPanel.tab });
          api.closePanel();
          break;
        case 'drawer':
          pushClosed({ kind: 'drawer', projectId: step.projectId });
          set((s) => ({ drawer: { ...s.drawer, open: false } }));
          break;
        case 'column':
          api.closeColumn(step.index);
          break;
        case 'chat':
          pushClosed({ kind: 'chat', projectId: step.projectId, sessionId: step.sessionId });
          // ticket 157: a closed chat frees its CLI (unless it is busy); ⌘⇧T and the next message resume the conversation.
          if (step.sessionId) void client.call('session.release', { sessionId: step.sessionId }).catch(() => undefined);
          selectSession(step.projectId, null);
          set({ view: 'chat' });
          focusComposer();
          break;
        case 'project':
          api.closeProject(step.projectId);
          // Ticket 165: the window close lives in closeProjectNow, so a confirm can finish it and a menu Close does the same.
          if (!step.closeWindow) focusAreaItem('strip', null, asked);
          break;
        case 'none':
          noteNothing('close');
          break;
      }
      return step.do;
    },
    noteClosed: (entry) => pushClosed(entry),
    async reopenClosed() {
      // ticket 1514: a window that has not hydrated has no projects to judge a closed item by: do nothing (no toast, nothing used up).
      if (get().boot.status !== 'ready') return;
      for (;;) {
        const s = get();
        const entry = s.closedTabs.at(-1);
        if (!entry) break;
        set({ closedTabs: s.closedTabs.slice(0, -1) });
        if (entry.kind === 'view') {
          const p = get().projects[entry.spec.projectId];
          if (!p || p.archived) continue;
          await popOut({ kind: entry.spec.kind, projectId: entry.spec.projectId, ref: entry.spec.ref } as Parameters<typeof popOut>[0]);
          return;
        }
        if (entry.kind !== 'tab') {
          if (await reopenInside(entry)) return;
          continue;
        }
        const p = get().projects[entry.projectId];
        if (!p || p.archived) continue; // archived since: Settings ▸ Archive brings it back, not ⌘⇧T
        if (get().windowProjectIds.includes(entry.projectId)) { await openProject(entry.projectId); return; }
        // Open in another window now: that window comes forward instead (one window per project).
        if (await preload().focusProjectElsewhere(entry.projectId)) return;
        set((st) => {
          const ids = st.windowProjectIds.filter((id) => id !== entry.projectId);
          ids.splice(Math.min(entry.index, ids.length), 0, entry.projectId);
          return { windowProjectIds: ids };
        });
        await openProject(entry.projectId);
        const sid = entry.sessionId;
        if (sid && get().sessions[sid] && !get().sessions[sid]?.archived) selectSession(entry.projectId, sid);
        return;
      }
      if (await preload().reopenClosedWindow()) return;
      toast({ title: FOCUS_KEYS.nothingToReopen, tone: 'neutral', durationMs: FOCUS_KEYS.noteMs });
    },
    async renameSession(sessionId, raw) {
      const before = get().sessions[sessionId];
      const title = raw.trim();
      // ticket 1587 (rename): a CEO or Team Lead chat keeps the person's name with its link (blank = back to the default name); it is never a plain title.
      if (before?.role === 'master') {
        if (title === (before.masterName ?? '')) return;
        try { const s = await client.call('master.rename', { sessionId, name: title === '' ? null : title }); if (s) putSession(s); } catch { /* the name stays as it was */ }
        return;
      }
      // Blank or unchanged titles send nothing.
      if (!before || !title || title === before.title) return;
      putSession({ ...before, title });
      try {
        const s = await callAfterReconnect('session.rename', { sessionId, title });
        if (s) putSession(s);
      } catch (e) {
        putSession(before);
        fail("Couldn't rename the chat")(e);
      }
    },
    async setPinned(sessionId, pinned) {
      const before = get().sessions[sessionId];
      if (!before) return;
      putSession({ ...before, pinned });
      try {
        const s = await client.call('session.setPinned', { sessionId, pinned });
        if (s) putSession(s);
      } catch (e) {
        putSession({ ...(get().sessions[sessionId] ?? before), pinned: before.pinned });
        fail(pinned ? "Couldn't pin the chat" : "Couldn't unpin the chat")(e);
      }
    },
    async forkSession(sessionId) {
      try {
        const f = await client.call('session.fork', { sessionId });
        putSession(f);
        // No load state for the fork: selectSession then loads its copied history the normal way.
        selectSession(f.projectId, f.id);
        toast({ title: `Forked into “${f.title}”`, tone: 'success' });
        return f;
      } catch (e) {
        fail("Couldn't fork the chat")(e);
        return null;
      }
    },
    async rewindTo(sessionId, messageId, mode, opts) {
      const asked = focusAsk(); // ticket 1882
      try {
        const r = await client.call('session.rewind', { sessionId, messageId, mode });
        putSession(r.session);
        if (mode === 'code') {
          toast({ title: r.filesRestored === 0 ? REWIND.copy.noFiles : `${r.filesRestored === 1 ? '1 file' : `${r.filesRestored} files`} restored`, tone: 'success' });
          return r;
        }
        // No load state for the new chat: selectSession loads its copied history the normal way.
        selectSession(r.session.projectId, r.session.id);
        if (opts?.resend !== undefined) {
          // ticket 1183 (UX-31): edit and resend: the edited text goes to the new chat at once (the earlier chat is kept as it was).
          const text = opts.resend;
          try {
            await client.call('session.send', { sessionId: r.session.id, text, attachments: [] });
          } catch (e) {
            fail(EDIT_PROMPT.failed)(e);
            set((s) => ({ composerPut: { key: r.session.id, text, nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + (asked.movedOn() ? 0 : 1) }));
            return null;
          }
          // Ticket 1183 R3-03: rewind copies the source title onto the fork (titleFromFirstPrompt only names a default title),
          // so the header kept the source name. The open chat takes the resent prompt; the source chat is not renamed.
          const next = text.replace(/\s+/g, ' ').trim();
          const opened = get().sessions[r.session.id];
          if (opened && next && opened.title !== next) await api.renameSession(r.session.id, next);
          toast({ title: 'Resent in a new chat', description: 'The earlier chat is kept.', tone: 'success' });
          return r;
        }
        if (r.prompt) set((s) => ({ composerPut: { key: r.session.id, text: r.prompt, nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + (asked.movedOn() ? 0 : 1) }));
        toast({ title: mode === 'both' ? `Rewound: ${r.filesRestored === 1 ? '1 file' : `${r.filesRestored} files`} restored, new chat open` : 'Rewound: new chat open', description: 'The earlier chat is kept.', tone: 'success' });
        return r;
      } catch (e) {
        fail("Couldn't rewind")(e);
        return null;
      }
    },
    archiveSession(sessionId) {
      const sess = get().sessions[sessionId];
      if (!sess || pendingArchives.has(sessionId)) return;
      const wasActive = get().activeSessionByProject[sess.projectId] === sessionId;
      const inFront = wasActive && get().view === 'chat' && get().activeProjectId === sess.projectId;
      // ticket 2005: asked before the chat leaves the list.
      const next = inFront ? archiveNeighbour(get(), sessionId, Date.now()) : null;
      set((s) => ({ pendingArchive: { ...s.pendingArchive, [sessionId]: true } }));
      // ticket 217: an archived chat in a column closes that column (the neighbour takes focus) instead of leaving a blank one.
      if (wasActive && !closeColumnOf(sess.projectId, sessionId)) {
        if (!inFront) set((s) => ({ activeSessionByProject: { ...s.activeSessionByProject, [sess.projectId]: null } }));
        else if (next && next.projectId !== sess.projectId) { selectSession(sess.projectId, null); void api.openChat(next.projectId, next.sessionId); }
        else selectSession(sess.projectId, next?.sessionId ?? null);
      }
      const timer = setTimeout(() => void commitArchive(sessionId), tuned('archiveToastMs'));
      pendingArchives.set(sessionId, timer);
      toast({
        title: `Archived “${sessionLabel(sess)}”`,
        description: 'Hidden, not deleted. It is in All chats \u203a Archived.', // ticket 1183 (UX-22): the real place
        durationMs: tuned('archiveToastMs'),
        secondaryAction: { label: ACTION_COPY.seeArchived, onClick: () => api.openArchive() },
        action: {
          label: 'Undo',
          onClick: () => {
            const t = pendingArchives.get(sessionId);
            if (t === undefined) return;
            clearTimeout(t);
            pendingArchives.delete(sessionId);
            unhide(sessionId);
            if (!wasActive) return;
            // ticket 2005: Undo comes back to the chat, also from a neighbour in another place.
            if (inFront && get().activeProjectId !== sess.projectId) void api.openChat(sess.projectId, sessionId);
            else selectSession(sess.projectId, sessionId);
          },
        },
      });
    },
    // Settings is a dialog over the page. Focusing the composer under it must not close the dialog.
    focusComposer: () => set((s) => ({ view: s.view === 'settings' ? 'settings' : 'chat', composerFocus: s.composerFocus + 1 })),
    openInColumn(first, second) {
      // ticket 1274: also callable as (projectId, sessionId), the shape a script reaching for it guessed (real-app sweep); the chat id decides.
      const sessionId = second ?? first;
      const s = get();
      const pid = s.activeProjectId;
      const sess = s.sessions[sessionId];
      if (!pid || !sess || sess.projectId !== pid) return;
      if (s.columnFit < 2 || poppedSession(s, pid, sessionId)) { selectSession(pid, sessionId); return; }
      const was = columnsOf(s.columns, pid, s.activeSessionByProject[pid] ?? null);
      const cols = was.place && s.chatArea ? addChat(was, s.chatArea, sessionId) : withChatInColumn(plain(was), sessionId, s.columnFit);
      if (sessionId !== s.activeSessionByProject[pid]) markChatSwitch(sessionId);
      openedDrafts.delete(pid);
      set((st) => ({ columns: { ...st.columns, [pid]: cols }, activeSessionByProject: { ...st.activeSessionByProject, [pid]: sessionId }, view: 'chat', composerFocus: st.composerFocus + 1 }));
      if (!get().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
    },
    showChat(sessionId) {
      const s = get();
      const pid = s.activeProjectId;
      const sess = s.sessions[sessionId];
      if (!pid || !sess || sess.projectId !== pid) { if (sess) void api.openChat(sess.projectId, sessionId); return; }
      const cols = s.columns[pid];
      const at = cols ? cols.slots.indexOf(sessionId) : -1;
      if (at >= 0 && visibleSlots(cols!, s.columnFit).includes(at)) { api.focusColumn(at, { composer: true }); return; }
      if (s.columnFit >= 2) { api.openInColumn(sessionId); return; }
      selectSession(pid, sessionId);
    },
    newColumn() {
      const s = get();
      const pid = s.activeProjectId;
      if (!pid) { void newChat(); return; }
      if (s.columnFit < 2) { void newSession(); return; }
      const was = columnsOf(s.columns, pid, s.activeSessionByProject[pid] ?? null);
      const cols = was.place && s.chatArea ? addChat(was, s.chatArea, null) : withChatInColumn(plain(was), null, s.columnFit);
      set((st) => ({ columns: { ...st.columns, [pid]: cols } }));
      void newSession();
    },
    closeColumn(index) {
      const s = get();
      const pid = s.activeProjectId;
      if (!pid) return;
      const cols = columnsOf(s.columns, pid, s.activeSessionByProject[pid] ?? null);
      const at = index ?? cols.focus;
      const closed = cols.slots[at];
      if (cols.slots.length <= 1) return;
      if (closed) {
        pushClosed({ kind: 'chat', projectId: pid, sessionId: closed });
        // Like ⌘W on a single chat: a closed chat frees its CLI (unless busy); the next message resumes it.
        void client.call('session.release', { sessionId: closed }).catch(() => undefined);
      }
      closeColumnOf(pid, closed ?? null, at);
      set((st) => ({ composerFocus: st.composerFocus + 1 }));
    },
    focusColumn(index, opts) {
      const s = get();
      const pid = s.activeProjectId;
      if (!pid) return;
      const cols = columnsOf(s.columns, pid, s.activeSessionByProject[pid] ?? null);
      const chat = cols.slots[index];
      if (chat === undefined) return;
      if (index !== cols.focus) {
        if (chat) markChatSwitch(chat);
        set((st) => ({ columns: { ...st.columns, [pid]: { ...plain(cols), focus: index } }, activeSessionByProject: { ...st.activeSessionByProject, [pid]: chat }, view: 'chat' }));
        if (chat && !get().messagesLoad[chat]) void loadMessages(client, store, chat);
      }
      if (opts?.composer) set((st) => ({ composerFocus: st.composerFocus + 1 }));
    },
    moveTab(dir, pane = 'main') {
      const s = get();
      const pid = s.activeProjectId;
      const swap = <T,>(list: readonly T[], at: number): T[] | null => {
        const to = at + dir;
        if (at < 0 || to < 0 || to >= list.length) return null;
        const out = [...list];
        [out[at], out[to]] = [out[to]!, out[at]!];
        return out;
      };
      if (pane === 'panel' && pid && s.rightPanel.tab === 'terminal') {
        const id = document.querySelector('[data-close-pane="panel"] [role="tab"][aria-selected="true"][data-tab-id]')?.getAttribute('data-tab-id');
        const tabs = s.terminals[pid] ?? [];
        const next = id ? swap(tabs, tabs.findIndex((t) => t.id === id)) : null;
        if (next) set((st) => ({ terminals: { ...st.terminals, [pid]: next } }));
        return;
      }
      // ticket 341: with the Browser tab in front in the panel, the key moves the browser tab you are on (the project's tab order lives in main).
      if (pane === 'panel' && pid && s.rightPanel.tab === 'browser') {
        const id = document.querySelector('[data-close-pane="panel"] [role="tab"][aria-selected="true"][data-tab-id]')?.getAttribute('data-tab-id');
        if (id) preload().browser.moveTab(pid, id, { by: dir });
        return;
      }
      if (!pid) return;
      const cols = columnsOf(s.columns, pid, s.activeSessionByProject[pid] ?? null);
      if (cols.slots.length > 1) {
        const slots = swap(cols.slots, cols.focus);
        if (slots) {
          const weights = cols.weights ? swap(cols.weights, cols.focus) : null;
          set((st) => ({ columns: { ...st.columns, [pid]: { ...cols, slots, focus: cols.focus + dir, ...(weights ? { weights } : {}) } } }));
        }
        return;
      }
      const strip = stripOrder(s);
      const at = strip.indexOf(pid);
      const to = strip[at + dir];
      if (at < 0 || to === undefined) return;
      set((st) => {
        const ids = [...st.windowProjectIds];
        const i = ids.indexOf(pid);
        const j = ids.indexOf(to);
        if (i < 0 || j < 0) return {};
        [ids[i], ids[j]] = [ids[j]!, ids[i]!];
        return { windowProjectIds: ids };
      });
    },
    moveColumnFocus(dir) {
      const s = get();
      const pid = s.activeProjectId;
      if (!pid) return;
      const cols = columnsOf(s.columns, pid, s.activeSessionByProject[pid] ?? null);
      const shown = visibleSlots(cols, s.columnFit);
      if (shown.length < 2) return;
      const at = shown.indexOf(cols.focus);
      api.focusColumn(shown[(at + dir + shown.length) % shown.length]!, { composer: true });
    },
    setColumnWeights(weights) {
      const s = get();
      const pid = s.activeProjectId;
      const cols = pid ? s.columns[pid] : undefined;
      if (!pid || !cols) return;
      const next = { slots: cols.slots, focus: cols.focus, ...(weights && weights.length === cols.slots.length ? { weights } : {}) };
      set((st) => ({ columns: { ...st.columns, [pid]: next } }));
    },
    setColumnFit(fit) {
      if (get().columnFit !== fit) set({ columnFit: fit });
    },
    setChatArea(area) {
      const was = get().chatArea;
      if (was?.width !== area?.width || was?.height !== area?.height) set({ chatArea: area });
    },
    placeChat(chat, at, spot) {
      const s = get();
      const pid = s.activeProjectId;
      if (!pid || !s.chatArea) return false;
      if (chat !== null) {
        const sess = s.sessions[chat];
        // Only this project's chats stand together. A chat in its own window is shown there.
        if (!sess || sess.projectId !== pid) { toast({ title: GROUPS.copy.otherProject }); return false; }
        if (poppedSession(s, pid, chat)) { selectSession(pid, chat); return false; }
      }
      const cols = columnsOf(s.columns, pid, s.activeSessionByProject[pid] ?? null);
      if (chat === null && !cols.slots.includes(null)) return false;
      const next = placeChatAt(cols, s.chatArea, chat, at, spot);
      if (typeof next === 'string') return false;
      putColumns(pid, next, true);
      return true;
    },
    arrangeChats(mode) {
      const s = get();
      const pid = s.activeProjectId;
      const next = pid && s.chatArea && s.columns[pid] ? arrangeChats(s.columns[pid], s.chatArea, mode) : null;
      if (pid && next) putColumns(pid, next, true);
    },
    moveChatTo(edge, index) {
      const s = get();
      const pid = s.activeProjectId;
      const cols = pid ? s.columns[pid] : undefined;
      const next = cols && s.chatArea ? moveChat(cols, s.chatArea, index ?? cols.focus, edge) : null;
      if (pid && next) putColumns(pid, next, true);
    },
    setChatPlace(place) {
      const s = get();
      const pid = s.activeProjectId;
      const cols = pid ? s.columns[pid] : undefined;
      if (pid && cols) putColumns(pid, { slots: cols.slots, focus: cols.focus, place }, false);
    },
    toggleFillChat(index) {
      const s = get();
      const pid = s.activeProjectId;
      const cols = pid ? s.columns[pid] : undefined;
      if (!pid || !cols || cols.slots.length < 2) return;
      putColumns(pid, cols.full ? plain(cols) : { ...cols, focus: index ?? cols.focus, full: true }, true);
    },
    async revealMessage({ projectId, sessionId, messageId, ts, term }) {
      // A hit on the chat's summary row is no message: the chat opens as it was, with no "too far back" warning.
      if (isSummaryHit({ messageId })) return api.openChat(projectId, sessionId);
      if (!knownLive(projectId, sessionId) && (await readIfArchived({ projectId, sessionId, messageId, ts }))) return;
      // ticket 7: a hit in a popped-out chat is shown in its own window (focused), never reopened here.
      const popped = poppedSession(get(), projectId, sessionId);
      // ticket 1969: the window that has the chat comes forward AND goes to the message.
      const elsewhere = (): void => revealElsewhere({ projectId, sessionId, messageId, ts, term });
      if (popped) { void preload().views.focus(popped.id); elsewhere(); return; }
      if (!(await placeHere(projectId, sessionId))) { elsewhere(); return; }
      // ticket 1933: the chat the person was in, so words found here can be quoted there.
      const from = selectActiveSessionId(get());
      void openProject(projectId);
      selectSession(projectId, sessionId);
      if (from && from !== sessionId) set({ revealedFrom: { from, to: sessionId } });
      await showInTranscript(sessionId, messageId, ts, term);
    },
    revealHere: ({ sessionId, messageId, ts, term }) => showInTranscript(sessionId, messageId, ts, term),
    findHere: ({ sessionId, messageId, ts, hits, nth }) => showInTranscript(sessionId, messageId, ts, undefined, { hits, nth }),
    // ticket 1917: with no message box in front, nothing is left pending: it would land in whichever chat's box came next.
    attachToComposer: (paths, skipped = 0) => {
      const owner = viewOwner(get()); // ticket 1962: the window that holds the chat decides whether it has a box
      if (owner) { void askOwner({ ...owner, paths }).then((why) => { if (why) toast({ title: why, tone: 'warning' }); }); return; }
      const why = noMessageBoxReason(get(), get().activeProjectId, selectActiveSessionId(get()));
      if (why) { toast({ title: why, tone: 'warning' }); return; }
      set((s) => ({ view: 'chat', composerFocus: s.composerFocus + 1, composerAttach: { paths, ...(skipped ? { skipped } : {}), nonce: (s.composerAttach?.nonce ?? 0) + 1 } }));
    },
    quoteInComposer: (key, text) => set((s) => ({ composerQuote: { key, text, nonce: (s.composerQuote?.nonce ?? 0) + 1 } })),
    async quoteIntoChat(projectId, sessionId, text) {
      await api.openChat(projectId, sessionId);
      // Popped out, shown by another window, or in its terminal: nothing is left pending, the words go to the clipboard.
      if (selectActiveSessionId(get()) !== sessionId || noMessageBoxReason(get(), projectId, sessionId)) {
        toast({ title: QUOTE.noBox, tone: 'warning' });
        void copyText(text, 'Quote');
        return;
      }
      // The box of that chat is on screen first: a quote is taken by the box that holds its chat.
      setTimeout(() => set((s) => ({ composerQuote: { key: sessionId, text, nonce: (s.composerQuote?.nonce ?? 0) + 1 } })), 0);
    },
    mentionInComposer: (text, opts) => {
      const owner = viewOwner(get()); // ticket 1962: a popped-out file or changes window fills the box of the chat it came from
      if (owner) {
        void askOwner({ ...owner, text }).then((why) => {
          if (!why) { toast({ title: VIEWER.copy.askAdded, tone: 'success' }); return; }
          toast({ title: why, tone: 'warning' });
          void copyText(text, 'Note');
        });
        return;
      }
      const why = noMessageBoxReason(get(), get().activeProjectId, selectActiveSessionId(get()));
      if (why) { toast({ title: why, tone: 'warning' }); void copyText(text, 'Note'); return; }
      set((s) => ({ view: 'chat', composerFocus: s.composerFocus + 1, composerInsert: { text, ...(opts?.command ? { command: true } : {}), nonce: (s.composerInsert?.nonce ?? 0) + 1 } }));
    },
    openProjects,
    openHome,
    async send({ text, attachments, mode, moveOn }) {
      lastFailure = null;
      inSend += 1;
      const before = selectActiveSessionId(get());
      try {
        if (moveOn) return await sendAndMoveOn(text, attachments, mode);
        const result = await sendInner(text, attachments, mode);
        // ticket 1720: a message sent in a running chat makes ITS settings the ones a new chat starts with.
        if (result.sent && before !== null) rememberUsed(get().sessions[before]);
        return result;
      } finally {
        inSend -= 1;
      }
    },
    blankDraftIn(projectId) {
      if (projectId) openedDrafts.add(projectId);
      set((s) => ({
        activeProjectId: projectId, homeIn: projectId, view: 'chat',
        ...(projectId ? { activeSessionByProject: { ...s.activeSessionByProject, [projectId]: null }, windowProjectIds: windowPlaces(s.windowProjectIds, s.projects, projectId) } : {}),
        draft: { ...s.draft, consentFor: null, ...draftDefaults(s, projectId) },
      }));
    },
    async startInBackground({ text, attachments, again }) {
      lastFailure = null;
      inSend += 1;
      const move: MoveOn = { onDispatched: () => undefined };
      try {
        let result: SendResult;
        if (again && get().sessions[again.sessionId]) {
          move.id = again.id;
          const out: Outgoing = { id: again.id, text, attachments, mode: 'send', at: Date.now(), state: 'sending', cli: cliName(again.sessionId), starting: true };
          set((s) => ({ outgoing: addOutgoing(s.outgoing, again.sessionId, out) }));
          result = await deliver(again.sessionId, again.sessionId, out, true);
        } else result = await sendInner(text, attachments, 'send', move);
        if (result.sent && result.sessionId) return { ok: true, sessionId: result.sessionId };
        const at = Object.entries(get().outgoing).find(([, list]) => list.some((o) => o.id === move.id))?.[0];
        if (at !== undefined && move.id !== undefined) set((s) => ({ outgoing: removeOutgoing(s.outgoing, at, move.id!) }));
        const cli = cliNotFound(lastFailure);
        const reason = cli ? missingWords(cli) : lastFailure instanceof Error ? plainStop(redactCliOutput(plainSendFailure(lastFailure.message))) : '';
        return { ok: false, reason, ...(at !== undefined && move.id !== undefined && get().sessions[at] ? { again: { sessionId: at, id: move.id } } : {}) };
      } finally {
        inSend -= 1;
      }
    },
    async retryOutgoing(key, id) {
      const asked = focusAsk(); // ticket 1882
      const list = get().outgoing[key] ?? [];
      const at0 = list.findIndex((o) => o.id === id);
      const out = list[at0];
      // Ticket 777: Retry sits on the oldest failed copy of a group and sends it and every later failed copy of this chat, in order.
      // Ticket 1668: the bubbles on screen have their own Retry when the oldest is folded away; folded older copies keep theirs.
      if (!out || out.state !== 'failed') return { sent: false, cliMissing: false };
      const queue = list.slice(at0).filter((o) => o.state === 'failed').map((o) => o.id);
      inSend += 1;
      try {
        let last: SendResult = { sent: true };
        for (const nextId of queue) {
          let at = key;
          let cur: Outgoing | undefined;
          for (const [k, rows] of Object.entries(get().outgoing)) {
            const hit = rows.find((o) => o.id === nextId);
            if (hit) { at = k; cur = hit; break; }
          }
          if (!cur || cur.state !== 'failed') continue;
          const r = await resendOutgoing(at, cur);
          if (!r.sent) {
            // Signed out / CLI missing took the bubble off the screen: its text AND its pictures and files go back to the box.
            if (r.kept !== true) {
              // A draft that moved on has no box of its own: its words go to the draft they were typed in.
              const home = at.startsWith('moveon:') ? cur.place ?? '' : at;
              if (!giveBack(home, cur.text, cur.attachments)) {
                const kept: Outgoing = { ...cur, state: 'failed' };
                set((s) => ({ outgoing: addOutgoing(s.outgoing, home, kept) }));
                toast({ title: COMPOSER.handBackFull, tone: 'warning' });
              }
              set((s) => ({ composerFocus: s.composerFocus + (asked.movedOn() ? 0 : 1) }));
            }
            return r;
          }
          last = r;
        }
        return last;
      } finally {
        inSend -= 1;
      }
    },
    discardOutgoing(key, id) {
      set((s) => ({ outgoing: removeOutgoing(s.outgoing, key, id) }));
    },
    editOutgoing(key, id) {
      const out = get().outgoing[key]?.find((o) => o.id === id);
      if (!out) return;
      if (!giveBack(key, out.text, out.attachments, true)) { toast({ title: COMPOSER.handBackFull, tone: 'warning' }); return; }
      set((s) => ({ outgoing: removeOutgoing(s.outgoing, key, id), composerFocus: s.composerFocus + 1 }));
    },
    interrupt: withSession((sessionId) => client.call('session.interrupt', { sessionId }).catch(fail("Couldn't stop"))),
    async returnToChat(sessionId) {
      try {
        const handoff = get().sessions[sessionId]?.handoff;
        putSession(await client.call('session.returnToChat', { sessionId }));
        const back = get().sessions[sessionId];
        // The host closed the tab that held the chat; drop it here too (other windows drop it on terminal.exit).
        // ticket 1845: a terminal that never reported in (a start that failed or timed out) has no `handoff.terminalId`, yet its tab is the
        // one that shows this chat as a terminal. Dropping only the held id left it open: Chat, Switch to Chat and Back did nothing.
        const tid = handoff?.terminalId;
        set((s) => ({ terminals: Object.fromEntries(Object.entries(s.terminals).map(([pid, tabs]) => [pid, tabs.filter((t) => t.id !== tid && !(t.inChat === true && t.launch?.type === 'claude-handoff' && t.launch.sessionId === sessionId))])) }));
      } catch (e) {
        fail("Couldn't return to the chat")(e);
      }
    },
    async startChatOver(sessionId) {
      try {
        putSession(await client.call('session.startOver', { sessionId }));
        toast({ title: START_OVER.copy.toast, tone: 'success' });
      } catch (e) {
        fail("Couldn't start the chat over")(e);
        throw e;
      }
    },
    async continueOnSignIn(sessionId) {
      try {
        const r = await client.call('session.continueOnSignIn', { sessionId });
        putSession(r.session);
        // A send that failed before the host took the message left it as this window's own "Not sent" bubble: that one is sent instead.
        // ticket 1925: only one typed a moment ago goes by itself; an older one waits for its Retry.
        const held = r.resent || r.session.status === 'error' ? undefined : get().outgoing[sessionId]?.find((o) => o.state === 'failed' && Date.now() - o.at < SEND_LATENCY.resendAheadMs);
        if (held) await api.retryOutgoing(sessionId, held.id);
      } catch (e) {
        fail(SIGN_IN_SWITCH.failed)(e);
      }
    },
    async startInProjectFolder(sessionId) {
      try {
        putSession(await client.call('session.startInFolder', { sessionId }));
      } catch (e) {
        fail("Couldn't start the chat")(e);
        throw e;
      }
    },
    async keepChatBranch(sessionId, markerId) {
      try {
        const f = await client.call('session.keepChatBranch', { sessionId, messageId: markerId });
        putSession(f);
        selectSession(f.projectId, f.id);
        toast({ title: `Continued the chat branch in “${f.title}”`, tone: 'success' });
      } catch (e) {
        fail("Couldn't continue the chat branch")(e);
      }
    },
    async withdrawQueued(sessionId, messageId, edit) {
      const asked = focusAsk(); // ticket 1882
      const msg = get().messages[sessionId]?.find((m) => m.id === messageId);
      const text = msg?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n') ?? '';
      // ticket 1606: the pictures go back with the text. A message with pictures and no words is still a message.
      const paths = msg?.parts.flatMap((p) => (p.type === 'image' ? [p.path] : [])) ?? [];
      // Nothing to put back (this window does not hold the message): it stays queued rather than being taken out and lost.
      if (edit && text.trim() === '' && paths.length === 0) { toast({ title: SENDING.withdraw.nothingToEdit, tone: 'warning' }); return false; }
      const files = paths.map((path) => ({ path, kind: 'image' as const, name: basename(path) }));
      // No room in the box for its pictures: it stays queued.
      if (edit && !hasRoom(draftMemory.get(sessionId)?.attachments ?? [], files)) { toast({ title: COMPOSER.handBackFull, tone: 'warning' }); return false; }
      let cancelled = false;
      try {
        cancelled = (await client.call('session.cancelQueued', { sessionId, messageId }))?.cancelled === true;
      } catch (e) {
        fail("Couldn't take the message back")(e);
        return false;
      }
      // ticket 839: Cancel always answers. Too late (the agent already has it) is said, never a click that does nothing.
      if (!cancelled) { toast({ title: SENDING.withdraw.tooLate(sendingCopyFor(get().sessions[sessionId]?.kind).name), tone: 'warning' }); return false; }
      set((s) => ({ messages: { ...s.messages, [sessionId]: (s.messages[sessionId] ?? []).filter((m) => m.id !== messageId) } }));
      if (edit) {
        try {
          // After what is already typed, with a blank line between; the pictures are added to the box's own.
          if (!giveBack(sessionId, text, files, true)) throw new Error(COMPOSER.handBackFull);
          set((s) => ({ composerFocus: s.composerFocus + (asked.movedOn() ? 0 : 1) }));
        } catch {
          // Putting it back failed: it is queued again, never dropped.
          await sendNow(sessionId, text, paths.map((path) => ({ path, kind: 'image' as const })));
          toast({ title: SENDING.withdraw.editFailed, tone: 'warning' });
          return false;
        }
      } else if (msg?.paused) {
        toast({ title: SENDING.paused.removed, sessionId, action: { label: SENDING.paused.undo, onClick: () => {
          void client.call('session.restorePaused', { sessionId, messageId }).then((r) => { if (r?.restored !== true) toast({ title: SENDING.paused.undoFailed, tone: 'warning', sessionId }); }, fail(SENDING.paused.undoFailed));
        } } });
      } else toast({ title: SENDING.withdraw.cancelled });
      return true;
    },
    async resumePaused(sessionId, messageId) {
      const rows = (get().messages[sessionId] ?? []).filter((m) => m.paused !== undefined && (messageId === undefined || m.id === messageId));
      // One at a time and stop at the first that does not go, so the order holds.
      for (const m of rows) {
        const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
        const attachments = m.parts.flatMap((p) => (p.type === 'image' ? [{ path: p.path, kind: 'image' as const }] : []));
        try {
          await client.call('session.send', { sessionId, text, attachments, ...(m.clientId ? { clientId: m.clientId } : {}), resume: true });
        } catch (e) {
          fail(SENDING.paused.resumeFailed)(e);
          return false;
        }
      }
      return true;
    },
    async promoteQueued(sessionId, messageId) {
      try {
        const r = await client.call('session.promoteQueued', { sessionId, messageId });
        if (r.state === 'read') toast({ title: SENDING.queuedNow.read });
        return r.state === 'now';
      } catch (e) {
        fail(SENDING.queuedNow.failed)(e);
        return false;
      }
    },
    async openOutsideChat(chat, opts) {
      const agent: ModeAgent = chat.cli === 'antigravity' ? 'gemini' : chat.cli === 'codex' ? 'claude' : chat.cli; // Codex has no mode memory of its own yet (lane C1 adds it)
      const session = await client.call('outside.open', { projectId: chat.projectId, cli: chat.cli, nativeId: chat.nativeId, permissionMode: modeForProject(chat.projectId, agent) })
        .catch(opts?.quiet ? () => undefined : fail(OUTSIDE_CHATS.copy.openFailed));
      if (!session) return false;
      set((s) => ({ sessions: { ...s.sessions, [session.id]: session }, outsideRev: s.outsideRev + 1 }));
      const popped = poppedSession(get(), chat.projectId, session.id);
      if (popped) { void preload().views.focus(popped.id); return true; }
      await api.openChat(chat.projectId, session.id);
      return true;
    },
    async openTerminalChat(chat) {
      let sessionId = chat.sessionId;
      if (!sessionId) {
        // Same mode a new chat in this folder would get (Always use Bypass, Claude Code's defaultMode, memory).
        const session = await client.call('session.importTerminal', { projectId: chat.projectId, providerSessionId: chat.providerSessionId, permissionMode: modeForProject(chat.projectId, 'claude') })
          .catch(fail("Couldn't open the terminal chat"));
        if (!session) return;
        set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
        sessionId = session.id;
      }
      const popped = poppedSession(get(), chat.projectId, sessionId);
      if (popped) { void preload().views.focus(popped.id); return; }
      await api.openChat(chat.projectId, sessionId);
    },
    async setPhoneAccess(sessionId, enabled) {
      try {
        const phone: PhoneState = await client.call('session.setPhoneAccess', { sessionId, enabled });
        if (phone) set((s) => ({ phone: { ...s.phone, [sessionId]: phone } }));
      } catch (e) {
        fail(enabled ? "Couldn't turn on phone access" : "Couldn't turn off phone access")(e);
      }
    },
    moveToBackground: (sessionId, toolUseId) => client.call('session.moveToBackground', { sessionId, ...(toolUseId ? { toolUseId } : {}) }).then((r) => r.moved, (e: unknown) => { fail("Couldn't move it to the background")(e); return false; }),
    stopTask: (sessionId, taskId) => client.call('session.stopTask', { sessionId, taskId }).catch(fail("Couldn't stop the task")),
    readChatAgentLog: (sessionId, pid) => client.call('chatAgents.readLog', { sessionId, pid }),
    stopChatAgent: (sessionId, pid) => client.call('chatAgents.stop', { sessionId, pid }).then((r) => r.stopped, (e: unknown) => { fail("Couldn't stop it")(e); return false; }),
    jobTail: (sessionId, taskId) => client.call('session.jobTail', { sessionId, taskId }).then(
      (r) => ({ lines: Array.isArray(r?.lines) ? r.lines : [], cpu: r?.cpu && typeof r.cpu.pct === 'number' && typeof r.cpu.quietMs === 'number' ? r.cpu : null }),
      () => ({ lines: [], cpu: null }),
    ),
    jobLog: (sessionId, taskId) => client.call('session.jobTail', { sessionId, taskId, full: true }).then(
      (r) => ({ lines: Array.isArray(r?.lines) ? r.lines : [], reason: r?.reason ?? null, truncated: r?.truncated === true }),
      () => ({ lines: [], reason: 'failed' as const, truncated: false }),
    ),
    async runShell(sessionId, command) {
      const chars = Array.from(command).length; // the host's limit counts characters, not UTF-16 units
      if (chars > SHELL_MODE.commandMaxChars) {
        toast({ title: "The command didn't run", description: SHELL_MODE.copy.tooLong(chars, SHELL_MODE.commandMaxChars), tone: 'warning' });
        return false;
      }
      try {
        await client.call('session.runShell', { sessionId, command });
        return true;
      } catch (e) {
        toast({ title: "The command didn't run", description: e instanceof Error ? e.message : String(e), tone: 'warning' });
        return false;
      }
    },
    stopShell: (sessionId, messageId) => client.call('session.stopShell', { sessionId, messageId }).catch(fail("Couldn't stop the command")),
    async answerPermission(sessionId, permissionId, decision, extra = {}) {
      const st = get();
      const permission = st.permissions[sessionId]?.find((p) => p.id === permissionId);
      // ticket 371: the chat is not running, so the request died with it. The host resumes it on this click and sends the answer as the next
      // message (the request quoted). The card's own choices stay if that fails.
      const stopped = permission !== undefined && !permissionId.startsWith('host-ask:') && isChatStopped(st, sessionId);
      if (stopped) bumpSending(sessionId, 1);
      markAnsweredHere(permissionId);
      try {
        await client.call('session.answerPermission', { sessionId, permissionId, decision, ...extra });
        clearAnswerDraft(permissionId);
        clearQuestionDrafts(sessionId);
        clearTyped(typedId.why(permissionId));
        clearTyped(typedId.form(permissionId));
        if (stopped) toast({ title: STOPPED_ASK.copy.sent, description: STOPPED_ASK.copy.sentDetail, tone: 'success' });
        return true;
      } catch (e) {
        // Nothing was answered: no row may go on to say it was.
        useAnswered.getState().clear(sessionId);
        unmarkAnsweredHere(permissionId);
        if (stopped) toast({ title: STOPPED_ASK.copy.failed, description: `${e instanceof Error ? e.message : String(e)} ${STOPPED_ASK.copy.failedDetail}`, tone: 'error' });
        else fail("Answer wasn't delivered")(e);
        return false;
      } finally {
        if (stopped) bumpSending(sessionId, -1);
      }
    },
    async setModel(model) {
      const st = get();
      const sessionId = selectActiveSessionId(st);
      const projectId = st.activeProjectId;
      const profileId = (sessionId ? st.sessions[sessionId]?.profileId : null) ?? st.draft.profileId;
      const remember = () => { set((s) => ({ draft: { ...s.draft, model, switchNote: undefined } })); rememberModel(projectId, model, st.profiles.find((p) => p.id === profileId)?.provider); };
      if (!sessionId) { remember(); return true; }
      // ticket 166: a started chat's pick counts once the CLI took it (a refusal leaves the chat's model, with a toast saying so).
      const ok = await client.call('session.setModel', { sessionId, model }).then(() => true, (e: unknown) => { fail("Couldn't switch model")(e); return false; });
      if (ok) remember();
      return ok;
    },
    async setChatOptions(change) {
      const st = get();
      const sessionId = selectActiveSessionId(st);
      const projectId = st.activeProjectId;
      // Draft or chat, the project remembers the choice for its next new chat.
      const merged = (base: ChatOptions | undefined): ChatOptions => {
        const next: ChatOptions = { ...(base ?? {}) };
        if (change.effort !== undefined) { if (change.effort === null) delete next.effort; else next.effort = change.effort; }
        if (change.fastMode !== undefined) { if (change.fastMode === null || change.fastMode === false) delete next.fastMode; else next.fastMode = true; }
        if (change.outputStyle !== undefined) { if (change.outputStyle === null) delete next.outputStyle; else next.outputStyle = change.outputStyle; }
        return next;
      };
      const provider = sessionId ? st.sessions[sessionId]?.kind : st.profiles.find((p) => p.id === st.draft.profileId)?.provider;
      if (!sessionId) {
        const next = merged(st.draft.chatOptions);
        set((s) => ({ draft: { ...s.draft, chatOptions: Object.keys(next).length > 0 ? next : undefined } }));
        rememberChatOptions(projectId, next, provider);
        return;
      }
      const session = await client.call('session.setChatOptions', { sessionId, ...change }).catch((e: unknown) => { fail("Couldn't change that setting")(e); return null; });
      if (!session) return;
      set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
      rememberChatOptions(projectId, session.chatOptions ?? {}, provider);
    },
    async setSummarisePoint(sessionId, tokens) {
      const session = await client.call('session.setChatOptions', { sessionId, autoCompactWindow: tokens }).catch((e: unknown) => { fail("Couldn't change that setting")(e); return null; });
      if (session) set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
    },
    async setMode(mode) {
      // Always use Bypass: switching a running session is for that session only; the next new one still starts in Bypass.
      const sessionOnly = usePrefs.getState().alwaysBypass && selectActiveSessionId(get()) !== null;
      if (!sessionOnly) set((s) => ({ draft: { ...s.draft, mode, switchNote: undefined } }));
      const projectId = get().activeProjectId;
      // ticket 734: an Antigravity pick is that chat's own; it never becomes Gemini's remembered mode.
      const target = get().sessions[selectActiveSessionId(get()) ?? ''];
      const agyPick = isAntigravityAgent(get().profiles.find((p) => p.id === (target?.profileId ?? get().draft.profileId)));
      if (!agyPick) pickMode(projectId, mode, agentOf(target?.kind ?? get().profiles.find((p) => p.id === get().draft.profileId)?.provider));
      await withSession((sessionId) => client.call('session.setMode', { sessionId, mode }).catch(fail("Couldn't switch mode")))();
    },
    setDraftProfile: (profileId, opts) => {
      setDraftStartFailure(null); // ticket 531: another CLI is another start
      const st = get();
      const prev = st.profiles.find((p) => p.id === st.draft.profileId);
      const next = st.profiles.find((p) => p.id === profileId);
      const projectId = st.activeProjectId;
      const consent = st.draft.consentFor && st.draft.consentFor !== profileId ? { consentFor: null } : {};
      if (prev && next) {
        // Ticket 1126: another CLI loads what that CLI was last used with (this project, else anywhere, else its default).
        // Same CLI (another account) and Antigravity keep the draft (Antigravity is a pass-through).
        const from = isAntigravity(prev) ? st.draft.modelAgent ?? 'gemini' : isAntigravityAgent(prev) ? 'antigravity' : agentChoiceOf(prev);
        const to = agentChoiceOf(next);
        if (to !== 'antigravity' && from !== to) {
          const agent = agentOf(next.provider);
          const resolved = resolveMode(projectId, agent);
          const settled = modelStillListed(preferredModel(projectId, next.provider), listFor(st, profileId));
          const quiet = resolved.source === 'project' || resolved.source === 'last' ? LAST_USED.fromLastTime : undefined;
          const gone = settled.dropped ? LAST_USED.goneModel(preferredModel(projectId, next.provider) ?? 'That model', next.label) : undefined;
          set((s) => ({
            draft: {
              ...s.draft, profileId, ...consent, mode: resolved.mode, model: settled.model, modelAgent: to,
              chatOptions: chatOptionsForProject(projectId, next.provider),
              switchNote: [quiet, gone].filter(Boolean).join(' ') || undefined,
            },
          }));
        } else {
          const kept = carryOnSwitch({ from, to, mode: st.draft.mode, model: st.draft.model, targetModel: preferredModel(projectId, next.provider) });
          const options = prev.provider !== next.provider ? { chatOptions: chatOptionsForProject(projectId, next.provider) } : {};
          set((s) => ({ draft: { ...s.draft, profileId, ...consent, ...options, mode: kept.mode, model: kept.model, modelAgent: to === 'antigravity' ? from : to, switchNote: kept.note ?? undefined } }));
        }
      } else {
        // No account to compare with: a model alias belongs to one CLI (no `--model opus` for gemini), so another provider starts clean.
        const provider = (p: Profile | undefined) => p?.provider;
        set((s) => ({ draft: { ...s.draft, profileId, ...consent, switchNote: undefined, ...(provider(prev) !== provider(next) ? { model: null, mode: modeForProject(projectId, agentOf(provider(next))) } : {}) } }));
      }
      if (opts?.remember !== false && next) rememberProfile(projectId, profileId, agentChoiceOf(next));
    },
    async refreshProfiles() {
      const list = await client.call('profile.list', {}).catch(fail("Accounts didn't load"));
      if (list) set((s) => profilesPatch(s, list)); // Ticket 1387: after an agent is switched off, a new chat in front moves off it
    },
    async refreshProfile(accountId) {
      const list = await client.call('profile.list', {}).catch(() => null);
      const p = list?.find((x) => x.id === accountId);
      if (p) set((s) => ({ profiles: sortProfiles(s.profiles.map((x) => (x.id === p.id ? p : x))) }));
    },
    async saveCustomModels(accountId, ids) {
      const p = await client.call('account.update', { id: accountId, config: { models: ids.length > 0 ? ids.join(', ') : null } }).catch(fail("The model id wasn't saved"));
      if (!p) return false;
      set((s) => ({ profiles: sortProfiles(s.profiles.map((x) => (x.id === p.id ? p : x))) }));
      return true;
    },
    async confirmMetered(profileId) {
      const projectId = get().activeProjectId;
      if (!projectId) { set((s) => ({ draft: { ...s.draft, consentFor: profileId } })); return true; }
      const p = await client.call('account.consent', { id: profileId, projectId }).catch(fail("Couldn't confirm the account"));
      if (!p) return false;
      set((s) => ({ profiles: sortProfiles(s.profiles.map((x) => (x.id === p.id ? p : x))) }));
      return true;
    },
    async setSessionAccount(sessionId, profileId, meteredConsent) {
      try {
        const session = await client.call('session.setAccount', { sessionId, profileId, ...(meteredConsent ? { meteredConsent: true } : {}) });
        set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
        const moved = get().profiles.find((p) => p.id === session.profileId);
        if (moved) rememberProfile(session.projectId, session.profileId, agentChoiceOf(moved)); // ticket 1720
        if (meteredConsent) await api.refreshProfiles();
      } catch (e) {
        fail("Couldn't switch the account")(e);
      }
    },
    // ticket 274: one sign-in tab per account: pressing Sign in again brings that tab back instead of adding "Sign in 2".
    signInAccount: async (accountId) => {
      for (const [pid, tabs] of Object.entries(get().terminals)) {
        const tab = tabs.find((t) => t.launch?.type === 'account-login' && t.launch.accountId === accountId && t.launch.logout !== true);
        if (tab && pid === get().activeProjectId) { set({ rightPanel: { open: true, tab: 'terminal' } }); takeTerminalKeys(terminalInput(tab.id)); return tab.id; }
      }
      return openLaunchTab({ type: 'account-login', accountId });
    },
    signOutAccount: (accountId) => openLaunchTab({ type: 'account-login', accountId, logout: true }),
    openPanel: (tab, view) => { if (tab === 'browser') void preloadBrowserView(); set({ rightPanel: panelOn(tab, view) }); if (tab === 'terminal') takePanelTerminalKeys(); },
    openUrlInPanel(projectId, url, forChat) {
      void preloadBrowserView();
      notePageAsked(projectId);
      if (forChat) void openPageForChat(projectId, forChat, url).catch(() => undefined);
      else preload().browser.newTab(projectId, url);
      // ticket 1331: a local HTML file is a report and shows in the Reports tab; asking for the Browser tab left the pane on an empty New tab beside it.
      set({ rightPanel: panelOn(isReportUrl(url) ? 'reports' : 'browser') });
    },
    openFileInPanel: (projectId, path, line) => set((st) => ({
      rightPanel: panelOn('files', 'files'), fileTarget: { projectId, path, nonce: (st.fileTarget?.nonce ?? 0) + 1, ...(line !== undefined ? { line } : {}) },
    })),
    showFolderInPanel: (projectId, path) => set((st) => ({
      rightPanel: panelOn('files', 'files'), fileTarget: { projectId, path, dir: true, nonce: (st.fileTarget?.nonce ?? 0) + 1 },
    })),
    // ticket 1178: opening the panel lands on what has something to show: Diff when this chat's turn changed files, else the tab used last
    // (Diff with nothing to diff would only fold into the rail, so that falls back to Files).
    togglePanel: () => {
      const opens = !selectPanelOpen(get());
      set((s) => (selectPanelOpen(s)
        ? { rightPanel: { ...s.rightPanel, open: false }, panelMaximized: false }
        : { rightPanel: { open: true, tab: openingTab(s) } }));
      if (opens && get().rightPanel.tab === 'terminal') takePanelTerminalKeys();
    },
    closePanel: () => set((s) => ({ rightPanel: { ...s.rightPanel, open: false }, panelMaximized: false })),
    toggleMaximizePanel: () => set((s) => (selectPanelOpen(s)
      ? { panelMaximized: !s.panelMaximized }
      : { rightPanel: { open: true, tab: openingTab(s) }, panelMaximized: true })),
    toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
    resize: (part, px) => set((s) => (s.sizes[part] === px ? {} : { sizes: { ...s.sizes, [part]: px } })),
    setResizing: (resizing) => set({ resizing }),
    openDiff: (target) => set({ diffTarget: target, rightPanel: panelOn('diff') }),
    openSettings(section, opts) {
      const r = resolveSettingsTarget(section ?? get().settingsSection);
      if (r.view === 'activity') { api.openActivity(r.region); return; }
      if (r.view === 'chats') { if (r.filter === 'archived') api.openArchive(); else api.openAllChats(null, r.filter); return; }
      const reveal = opts?.reveal ?? r.reveal;
      if (reveal) useSettingReveal.getState().showRoute(r.section, reveal);
      set((s) => ({
        view: 'settings', settingsSection: r.section, settingsSub: r.sub ?? null,
        // Remember where Settings was opened from, once: moving between entries must not overwrite it.
        settingsReturn: s.view === 'settings' ? s.settingsReturn : s.view,
      }));
    },
    closeSettings: () => set((s) => ({ view: s.settingsReturn && s.settingsReturn !== 'settings' ? s.settingsReturn : 'chat', settingsReturn: null })),
    openActivity: (region) => set((s) => ({ view: 'activity', activityRegion: region ?? null, paletteOpen: false, settingsReturn: s.view === 'settings' ? s.settingsReturn : s.settingsReturn })),
    openMemory: (scope, projectId) => set((s) => ({ view: 'memory', memoryScope: scope ?? s.memoryScope, memoryProject: projectId ?? null, paletteOpen: false })),
    openRemember: (remember) => set({ remember }),
    closeRemember: () => set({ remember: null }),
    touchMemory: () => set((s) => ({ memoryTick: s.memoryTick + 1, remember: null })),
    openRunning: () => set((s) => ({ view: 'running', paletteOpen: false, settingsReturn: s.view === 'settings' ? s.settingsReturn : s.settingsReturn })),
    openScheduled: () => set((s) => ({ view: 'scheduled', paletteOpen: false, settingsReturn: s.view === 'settings' ? s.settingsReturn : s.settingsReturn })),
    archivedCount: (projectId) => get().archiveByProject[projectId] ?? 0,
    openArchive(projectId) {
      // A chat still inside its Undo window is archived on the host now, so the page lists it.
      for (const id of [...pendingArchives.keys()]) void flushArchive(id);
      set({ paletteOpen: false });
      api.openAllChats(projectId ?? null, 'archived');
    },
    openArchivedProjects() { set({ view: 'projects', archivedProjectsOpen: true, projectsLegacyTab: 'archived', paletteOpen: false }); },
    closeArchivedChat() { set({ archivedRead: null }); },
    setPaletteOpen: (paletteOpen, scope = 'all') => set({ paletteOpen, paletteScope: paletteOpen ? scope : 'all' }),
    async newSandbox(opts) {
      // ticket 1837: a default name from the next free number, its row opens in rename; the draft and the caret land as for any added folder.
      const taken = new Set(Object.values(get().projects).map((x) => SANDBOX_NAMING.numberOf(x.name)));
      let n = 1;
      while (taken.has(n)) n++;
      const p = await client.call('project.createSandbox', { name: SANDBOX_NAMING.defaultName(n), asProject: true, ...(opts?.gitInit === false ? { gitInit: false } : {}) }).catch(fail("Couldn't create the scratch folder"));
      if (!p) return;
      await openAdded(p);
      if (get().activeProjectId === p.id) set({ renamingProjectId: p.id });
    },
    async addFolder() {
      if (useHostUi.getState().remote) {
        useHostUi.getState().setCloneOpen(true);
        return;
      }
      const path = await preload().pickFolder();
      if (!path) return;
      const p = await client.call('project.create', { path }).catch(fail("Couldn't add the folder"));
      if (p) await openAdded(p);
    },
    async cloneUrl(url, parent, name) {
      const p = await client.call('project.clone', { url, ...(parent ? { parent } : {}), ...(name ? { name } : {}) }).catch(fail(REMOTE_HOST.copy.cloneFailed));
      if (!p) return false;
      await openAdded(p);
      return true;
    },
    async addFolders(paths) {
      if (useHostUi.getState().remote) {
        toast({ title: REMOTE_HOST.copy.dropRefused, tone: 'warning' });
        return;
      }
      const added: Project[] = [];
      const refused: { name: string; message: string }[] = [];
      for (const path of paths) {
        // The host refuses anything that is not a folder ("Not a folder: …"); an existing project is just reopened.
        const name = path.split('/').filter(Boolean).pop() ?? path;
        try {
          const created = await client.call('project.create', { path });
          if (created) added.push(created);
          else refused.push({ name, message: 'Not a folder' });
        } catch (e) {
          refused.push({ name, message: e instanceof Error ? e.message : String(e) });
        }
      }
      if (refused.length > 0) {
        const folders = refused.every((r) => r.message.startsWith('Not a folder'));
        toast({ title: refused.length === 1 ? `Couldn't add ${refused[0]!.name}` : `Couldn't add ${plural(refused.length, 'item')}`,
          description: folders ? 'Only folders can be added as projects. Drop a file on the chat to attach it.' : refused.map((r) => r.message).join('\n'),
          tone: 'warning' });
      }
      if (added.length === 0) return;
      set((s) => ({ projects: { ...s.projects, ...Object.fromEntries(added.map((p) => [p.id, p])) } }));
      if (added.length > 1) toast({ title: `Added ${plural(added.length, 'project')}`, tone: 'success' });
      else if (refused.length === 0) toast({ title: FOLDER_DROP.openedTitle(added[0]!.name), tone: 'success', durationMs: FOLDER_DROP.hintMs });
      await openAdded(added[added.length - 1]!);
    },
    async openTerminal(handoffSessionId, opts) {
      const projectId = get().activeProjectId;
      if (!projectId) return null;
      const tab: TerminalTab = {
        id: uid('term'),
        ...(handoffSessionId ? { launch: { type: 'claude-handoff', sessionId: handoffSessionId, remoteControl: opts?.remoteControl === true } } : {}),
      };
      set((s) => ({
        terminals: { ...s.terminals, [projectId]: [...(s.terminals[projectId] ?? []), tab] },
        rightPanel: { open: true, tab: 'terminal' },
      }));
      if (opts?.keys !== false) takeTerminalKeys(terminalInput(tab.id));
      return tab.id;
    },
    async retrySession() {
      set({ claudeNotice: null });
      const sessionId = selectActiveSessionId(get());
      if (!sessionId) return;
      try {
        const session = await client.call('session.resume', { sessionId });
        set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
      } catch (e) {
        failSend("Couldn't restart the chat")(e);
      }
    },
    signInToClaude: (claudePath) => runInTerminal(claudePath, CLAUDE_CLI.loginArgs),
    signInToGemini: (geminiPath) => runInTerminal(geminiPath, GEMINI_CLI.signInArgs),
    showTerminal(projectId, terminalId) {
      const s = get();
      if (s.activeProjectId !== projectId) return;
      if (s.drawerTerminals[projectId] === terminalId) { if (!s.drawer.open) api.toggleDrawer(); return; }
      set((st) => ({ rightPanel: { open: true, tab: 'terminal' }, terminalSelect: { id: terminalId, nonce: (st.terminalSelect?.nonce ?? 0) + 1 } }));
      takeTerminalKeys(terminalInput(terminalId));
    },
    closeTerminal(projectId, terminalId) {
      set((s) => ({ terminals: { ...s.terminals, [projectId]: (s.terminals[projectId] ?? []).filter((t) => t.id !== terminalId) } }));
    },
    jumpToNextAttention() {
      openWaiting(nextWaiting(get(), selectActiveSessionId(get())));
    },
    jumpToPrevAttention() {
      openWaiting(prevWaiting(get(), selectActiveSessionId(get())));
    },
    reviewOpen(projectId, sessionId) {
      const r = useReview.getState();
      useReview.setState({ going: sessionId, walking: true, pass: r.held && r.held.sessionId !== sessionId ? r.pass + 1 : r.pass, later: r.later.filter((x) => x !== sessionId) });
      landOn(sessionId);
      void api.openChat(projectId, sessionId);
    },
    reviewNext(opts) {
      const { held, later, unsent } = useReview.getState();
      // ticket 1960: with words still in the box, moving on never marks the result reviewed: it stays in To review.
      const keep = opts?.later === true || (opts?.sent !== true && held !== null && unsent.includes(held.sessionId));
      const to = nextReview(reviewRows(get(), held), held);
      if (held) {
        if (keep) void api.markUnread(held.sessionId);
        else if (get().attention.some((a) => a.sessionId === held.sessionId && a.kind === 'done')) void api.dismissAttention(held.sessionId);
      }
      if (to) {
        // Only results put off are left: they are gone through again, counted from one.
        if (later.includes(to.session.id)) useReview.setState((r) => ({ pass: later.length > 1 ? -1 : r.pass, later: [] }));
        if (held && keep) useReview.setState((r) => ({ later: [...r.later, held.sessionId] }));
        api.reviewOpen(to.projectId, to.session.id);
        return;
      }
      if (!held) toast({ title: WORK_COLUMN.copy.nothing });
      useReview.setState({ held: null, pass: 0, later: [], going: null, walking: false });
    },
    async markUnread(sessionId) {
      try {
        await client.call('attention.markUnread', { sessionId });
      } catch (e) {
        fail(CHAT_ACTIONS.reasons.markUnreadFailed)(e);
      }
    },
    async seeAttention(sessionId) {
      set({ attention: get().attention.map((a) => (a.sessionId === sessionId && a.kind === 'done' ? { ...a, seen: true, marked: false } : a)) });
      // Not told (the Mac's engine is away): the next list puts the mark back, which is the truth.
      try { await callAfterReconnect('attention.seen', { sessionId }); } catch { /* the mark comes back */ }
    },
    async dismissAttention(sessionId) {
      const before = get().attention;
      const item = before.find((a) => a.sessionId === sessionId);
      // ticket 1753: a failed chat's card folds to a quiet line once its red mark is cleared (the chat and the text stay).
      const failed = get().sessions[sessionId];
      const foldCard = item?.kind === 'error' && failed?.status === 'error';
      if (foldCard) useDismissedErrors.getState().mark(sessionId, failed?.lastError ?? '');
      set({ attention: before.filter((a) => a.sessionId !== sessionId) });
      try {
        await callAfterReconnect('attention.dismiss', { sessionId });
      } catch (e) {
        if (foldCard) useDismissedErrors.getState().clear(sessionId);
        if (item) set((s) => (s.attention.some((a) => a.sessionId === sessionId) ? {} : { attention: [...s.attention, item] }));
        fail("Couldn't dismiss")(e);
      }
    },
    reading(front) {
      const all = api as unknown as Record<string, (...a: unknown[]) => unknown>;
      const open = (): Promise<void> => api.openChat(front.projectId, front.sessionId);
      const own: Record<string, (...a: unknown[]) => unknown> = {};
      for (const k of ON_THE_CHAT) own[k] = (...a) => { aim = front; try { return all[k]!(...a); } finally { aim = null; } };
      for (const k of BESIDE_THE_CHAT) own[k] = (...a) => open().then(() => all[k]!(...a));
      return {
        ...api, ...(own as unknown as Partial<Actions>),
        // Send and go on to a new chat leaves the Inbox, so it is said from the chat itself.
        send: (msg) => (msg.moveOn ? open().then(() => api.send(msg)) : (own['send'] as Actions['send'])(msg)),
        focusComposer: () => set((s) => ({ composerFocus: s.composerFocus + 1 })),
      };
    },
    dispose() {
      for (const w of bootWaits) {
        if (w.settled) continue;
        w.settled = true;
        if (w.timer) clearTimeout(w.timer);
        w.off();
        w.resolve(false);
      }
      bootWaits.clear();
      for (const [id, t] of pendingArchives) {
        clearTimeout(t);
        void commitArchive(id);
      }
      unsubLayout();
      unsubColumns();
      unsubViews();
      unsubHistory();
      unsubCameFrom();
      unsubRevealedFrom();
    },
  };
  return api;
}

/** They act on the chat in front, which they ask for as they start. */
const ON_THE_CHAT = ['send', 'setModel', 'setChatOptions', 'setMode', 'retrySession', 'confirmMetered', 'popOutChat'] as const satisfies readonly (keyof Actions)[];
/** They show something beside a chat, or need its page: the chat opens first. */
const BESIDE_THE_CHAT = ['openPanel', 'openDiff', 'openUrlInPanel', 'openFileInPanel', 'showFolderInPanel', 'togglePanel', 'toggleMaximizePanel', 'openTerminal', 'openTerminalIn', 'showTerminal', 'openChatTerminal',
  'toggleDrawer', 'startClaudeTerminal', 'startChatOver', 'attachToComposer', 'mentionInComposer', 'openInColumn', 'newSession'] as const satisfies readonly (keyof Actions)[];
