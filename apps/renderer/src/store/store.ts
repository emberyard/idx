import type { AllChatsFilter } from '#config';
import type { Activity, ChatOptions, LiveUsage, Message, ModelInfo, Permission, Profile, Project, ProjectCard, Session, Snooze, ChatAgentProc, LimitResume, View as PoppedView, OutsideCli } from '../host/rpc';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { noteFocusRequest } from '../ui/focusPolicy';
import type { AttachmentRef, AttentionItem, ConnectionStatus, PanelTab, PermissionMode, PhoneState, TerminalLaunch } from '../host/rpc';
import { LAYOUT, type AgentChoice } from '#config';
import { errorMessage } from '../lib/useAsync';
import { DEFAULT_SIZES, type LayoutSizes } from '../shell/layout';
import { DEFAULT_NAV, type NavState } from './nav';
import type { ColumnsState } from './columns';
import type { OutgoingMap } from './outgoing';
import { EMPTY_CHAT_HISTORY, type ChatHistory } from './chatHistory';

/** Paged transcript history (bottom-first): whether older pages exist and whether one is loading. */
/**
 * ticket 1266: a conversation carried from another agent's chat (the hand-off pack). It rides hidden on the next message of the chat that
 * took over, before what the person typed; the chat shows one hand-over line instead. Nothing is sent until the person sends.
 */
export interface CarriedChat { text: string; chars: number; turns: number; omitted: number; title: string; cli: string; model: string | null; images?: string[] }

export interface History {
  hasMore: boolean; loadingOlder: boolean;
  /** ticket 1917: where the next older page starts: the oldest stored row of the pages read. Only page reads set it, never a live event. */
  cursor?: { ts: number; id: string } | undefined;
}
export const NO_HISTORY: History = Object.freeze({ hasMore: false, loadingOlder: false });

export interface Load { status: 'idle' | 'loading' | 'ready' | 'error'; error: string | null; /** ticket 1350: the raw message, only for a Details toggle (never in a sentence). */ detail?: string }
export const IDLE: Load = { status: 'idle', error: null };
export const LOADING: Load = { status: 'loading', error: null };
export const READY: Load = { status: 'ready', error: null };
export const failed = (e: unknown): Load => ({ status: 'error', error: errorMessage(e), detail: e instanceof Error ? e.message : String(e) });

/** ticket 112: 'chats' = the in-window All chats page of a project (or of quick chats); non-modal, ⌘W / Esc go back. */
/** ticket 456: 'projects' is the Projects page (the launch page); 'chat' with no project is the New chat page. */
/** ticket 727: 'home' is Home, where a main window lands with nothing in front (Projects stays one click / ⌘0 away). */
/** ticket 1165: 'activity' is the Activity place (limits, cost, scheduled work, time). */
export type View = 'chat' | 'settings' | 'chats' | 'activity' | 'projects' | 'home' | 'tiles' | 'outputs' | 'memory' | 'scheduled' | 'running';
/** A note the person is about to save. The dialog stays closed while this is null. */
export interface RememberDraft {
  text: string;
  sessionId: string;
  messageId: string | null;
  projectId: string | null;
  agent: string | null;
  title: string | null;
  /** The level the page was on when Add a note was used. A message leaves this unset. */
  scope?: 'you' | 'project';
}
/** ticket 1946: the archived chat being read (no `sessionId` = a chat with no project archived as a whole: its newest chat); `messageId` = the search hit to show. */
export interface ArchivedRead { projectId: string; sessionId?: string; messageId?: string; ts?: number }
export { DEFAULT_NAV, navFromSaved, type HomeSort, type ManualOrder, type NavState } from './nav';

/** ticket 1165: the 10 entries and the 3 of Advanced (`SETTINGS_NAV`). Older ids (chats, instructions, context, usage, time, archive, notices) are aliases: see `SETTINGS_ROUTES`. */
export type SettingsSection = 'general' | 'notifications' | 'appearance' | 'shortcuts' | 'profiles' | 'connections' | 'phone' | 'rules' | 'permissions' | 'data' | 'mac' | 'labs' | 'diagnostics' | 'about';
export interface QueuedPrompt { id: string; text: string; attachments: AttachmentRef[] }
/** `path` (project-relative) scrolls Diff to that file; set by a changed-files row. */
/** ticket 1166: `scope` opens the view on that scope (default This turn), `messageId` picks the turn (default the latest), `line` scrolls to a new-side line of `path`. */
export interface DiffTarget { sessionId: string; messageId?: string; path?: string; scope?: 'turn' | 'commit' | 'chat'; line?: number }
/** A terminal tab. The id is renderer-generated; subsystem E's registry owns the PTY behind it. */
export interface TerminalTab {
  id: string; launch?: TerminalLaunch;
  /** ticket 69: came back from a relaunch (not persisted): its launch is offered (Run again / Resume), never run. */
  restored?: true;
  /** ticket 115: the chat's own terminal: shown in the chat column in place of the transcript, not in the right panel. */
  inChat?: true;
}
export interface Draft {
  model: string | null; mode: PermissionMode; profileId: string | null;
  /** ticket 202: effort / fast mode / output style the next new Claude chat starts with (the project's last choice). */
  chatOptions?: ChatOptions | undefined;
  /** ticket 68: a metered account the user just confirmed with no project open yet (Home); sent with the quick chat. */
  consentFor?: string | null;
  /** ticket 423: 'terminal' = the blank view is the Claude terminal's Start card (no session until Start); anything else is the chat composer. */
  surface?: 'terminal' | undefined;
  /** ticket 471: the CLI the draft's model and mode belong to once a switch has happened (an Antigravity draft passes them through untouched); unset = the draft account's CLI. */
  modelAgent?: AgentChoice | undefined;
  /** ticket 471: the one line under the pickers after a CLI switch changed the mode or model; cleared by the next pick. */
  switchNote?: string | undefined;
}
/**
 * Polish A: something closed in this window that ⌘⇧T brings back. A tab remembers its slot, whether it was a
 * the chat that was in front; a view remembers what was popped out.
 */
export type ClosedEntry =
  | { kind: 'tab'; projectId: string; index: number; sessionId: string | null }
  | { kind: 'view'; spec: { kind: PoppedView['kind']; projectId: string; ref: PoppedView['ref'] } }
  // ticket 53: what ⌘W closed inside a project (⌘⇧T brings it back; a terminal comes back as a fresh shell in the project).
  | { kind: 'chat'; projectId: string; sessionId: string }
  | { kind: 'panel'; projectId: string | null; tab: PanelTab }
  | { kind: 'drawer'; projectId: string }
  | { kind: 'browser'; projectId: string; url: string }
  | { kind: 'terminal'; projectId: string };

export const EMPTY_MESSAGES: readonly Message[] = Object.freeze([]);
export const EMPTY_QUEUE: readonly QueuedPrompt[] = Object.freeze([]);
export const EMPTY_TERMINALS: readonly TerminalTab[] = Object.freeze([]);
export const EMPTY_PERMISSIONS: readonly Permission[] = Object.freeze([]);

export interface IdxState {
  windowId: string;
  /** ticket 7: a view window shows one popped-out view; it never persists a strip or layout. */
  windowKind: 'project' | 'view';
  /** ticket 7: every popped-out view, by id (host `view.list` + `view.changed`). A view here is NOT shown at home. */
  views: Record<string, PoppedView>;
  /** ticket 7: a file view docked back: Files selects it once (`nonce` makes a repeat count). */
  fileTarget: { projectId: string; path: string; nonce: number; /** ticket 317: a terminal path:line link scrolls the preview to this line. */ line?: number | undefined; /** ticket 1331: `path` is a folder: the tree opens down to it and shows it (no preview). */ dir?: boolean | undefined } | null;
  connection: ConnectionStatus;
  boot: Load;
  windowProjectIds: string[];
  /** ticket 1183: the New chat page's "In:" choice. undefined = the default (the project last in front); null = No project; an id = that project. */
  homeIn: string | null | undefined;
  activeProjectId: string | null;
  /** ticket 697: the chats and projects this window opened, in order, for Back / Forward (⌘[ / ⌘]). Persisted with the layout. */
  chatHistory: ChatHistory;
  /** ticket 1889: the chat this window left to go to a waiting one; kept while it moves between waiting chats, cleared on any other chat. Not saved. */
  cameFrom: { projectId: string; sessionId: string } | null;
  /** Polish A: closed tabs and popped-out views, newest last (⌘⇧T). Per window, per run; never persisted. */
  closedTabs: ClosedEntry[];
  projects: Record<string, Project>;
  sessions: Record<string, Session>;
  sessionsLoad: Record<string, Load>;
  activeSessionByProject: Record<string, string | null>;
  /**
   * ticket 217: a project's chat columns (only projects with two or more; absent = one chat, as before). The slot at `focus`
   * is always `activeSessionByProject`; see store/columns.ts. Persisted per window with the layout.
   */
  columns: Record<string, ColumnsState>;
  /** ticket 217: how many chat columns the front project's area has room for now (1 = columns off or too narrow). Measured, never persisted. */
  columnFit: number;
  /** The chat area's size now, px (null = chats cannot stand together here). Measured, never persisted. */
  chatArea: { width: number; height: number } | null;
  messages: Record<string, Message[]>;
  messagesLoad: Record<string, Load>;
  history: Record<string, History>;
  permissions: Record<string, Permission[]>;
  /** ticket 62: what a working chat is doing that no message shows (retrying, compacting). Never persisted. */
  activity: Record<string, Activity>;
  /** ticket 404: tokens the CLI has reported so far for a working chat's turn. Never persisted; gone when the chat stops working. */
  liveUsage: Record<string, LiveUsage>;
  /** ticket 401: the CLI's predicted next messages for the chat's last turn (Labs: Next-step chips). Never persisted; gone when the chat works again. */
  nextSteps: Record<string, string[]>;
  attention: AttentionItem[];
  /** ticket 698: snoozed chats by chat id (the host's `chat_snoozes`, pushed by `snooze.changed`). */
  snoozes: Record<string, Snooze>;
  /** ticket 1399: programs each chat started on its own (detached agents and jobs carrying its id), by chat id, pushed by `chatAgents.changed`. */
  chatAgents: Record<string, ChatAgentProc[]>;
  /** ticket 1923: working chats the host's one stuck rule calls silent: chat id -> when it last said anything (`supervisor.stuck`). */
  quiet: Record<string, number>;
  /** Tickets 800 and 897: chats set to continue at a limit reset, by chat id (the host's `limit_resumes`, pushed by `limitResume.changed`). */
  resumeAt: Record<string, LimitResume>;
  /** ticket 1899: when the host will carry a chat on after a passing error, by chat id (`passingRetry.changed`). */
  retryAt: Record<string, number>;
  profiles: Profile[];
  /** Last model list the host served (live session or its cache); names models in the picker and sidebar. */
  models: ModelInfo[];
  /** ticket 98: the account `models` belongs to (null = the host's shared list), so a switch never shows the old agent's list. */
  modelsAccount: string | null;
  /** ticket 98: the agent's own session mode ids for that account (Gemini ACP availableModes); null = not reported. */
  agentModes: string[] | null;
  terminals: Record<string, TerminalTab[]>;
  draft: Draft;
  sidebarOpen: boolean;
  rightPanel: { open: boolean; tab: PanelTab };
  /** The right panel fills the main column (the chat stays mounted, hidden). Not persisted; closing the panel clears it. */
  panelMaximized: boolean;
  /** Decision D5: the terminal drawer under the chat (⌃`); open state and height persist per window with the layout. */
  drawer: { open: boolean; height: number };
  /** The drawer's terminal per project (renderer id; the PTY lives on the host). ⤢ moves it into the right panel's tabs. */
  drawerTerminals: Record<string, string>;
  /** ticket 541: "Show" on a Run / Paste note asks the terminal panel to select this tab (not persisted). */
  terminalSelect: { id: string; nonce: number } | null;
  /** Dragged sizes (px), persisted per window with the layout. */
  sizes: LayoutSizes;
  /** True while a resize handle is being dragged: the window record is written once, on release. */
  resizing: boolean;
  diffTarget: DiffTarget | null;
  view: View;
  /** ticket 1946: the fold of archived projects at the foot of Projects is open (not persisted). */
  archivedProjectsOpen: boolean;
  /** ticket 1946: the archived chat open read only, or null. */
  archivedRead: ArchivedRead | null;
  /** ticket 1165, until lane L4 replaces them: the two tabs that left the list (Chats with no project, Found folders) still show from here, so nothing is lost. Not persisted. */
  projectsLegacyTab: 'found' | 'archived' | null;
  /** ticket 706: the "what is this" card of each project, by project id (from the host's cache; not persisted). */
  projectCards: Record<string, ProjectCard>;
  /** Whether the card read has answered. `error` means the cell stays empty instead of "Reading…" forever. */
  projectCardsLoad: 'idle' | 'loading' | 'ready' | 'settled' | 'error';
  settingsSection: SettingsSection;
  /** ticket 1165: a sub-view of the page (About › Third-party notices). */
  settingsSub: 'notices' | null;
  /** ticket 1165: where Esc, ⌘W and Back go from Settings: the view it was opened from (null = the chat). */
  settingsReturn: View | null;
  /** ticket 1165: the part of Activity a link asked to scroll to. */
  activityRegion: 'time' | null;
  /** Which level of the memory page is showing. */
  memoryScope: 'you' | 'project';
  /** ticket 1950: the project whose memory was asked for (a project's page); null = the project in front. */
  memoryProject: string | null;
  /** The note dialog. Null while it is closed. */
  remember: RememberDraft | null;
  /** Bumped after a save so the memory page reads again. */
  memoryTick: number;
  paletteOpen: boolean;
  /** Bumped to ask the composer to take focus (e.g. after "New chat"). */
  composerFocus: number;
  /** ticket 2014: chats the person asked to stop whose turn has not ended yet (the Stop button shows it at once); `slow` after a while. */
  stopping: Readonly<Record<string, 'asked' | 'slow'>>;
  /** ticket 1837: the project whose sidebar row shows its name field (a new sandbox opens there); null = none. */
  renamingProjectId: string | null;
  /** ticket 47 / Gemini parity: bumped to make Home's Claude Code and Gemini CLI pre-flights check again (a send just found one missing). */
  claudeCheckNonce: number;
  /**
   * Unsent composer text per place (`projectId`, or '' for Home), saved when the composer unmounts (e.g. Settings ▸
   * Claude Code path from the not-found notice) and restored when it comes back, so a kept prompt survives the trip.
   */
  composerDrafts: Record<string, string>;
  /**
   * ticket 46: Claude Code was not found for the last send / new session in this place (`key` = projectId, '' = Home).
   * Lives in the store so it survives the composer unmounting mid-send; cleared by the next successful send.
   */
  claudeNotice: { key: string; detail?: string; /** Gemini parity: which CLI was missing (absent = Claude Code). */ cli?: 'claude' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' } | null;
  /**
   * ticket 63: text taken back into a chat's composer (a queued message withdrawn to edit). `key` = the composer's draft key
   * (the chat's id); it is placed before anything already typed. Consumed once.
   */
  composerPut: { key: string; text: string; nonce: number; /** Long pastes that go back as chips (not text). */ pasted?: string[]; /** ticket 1606: add after what is already typed (a blank line between), never dropped as a duplicate. Absent = the older rule: before it. */ after?: boolean } | null;
  /** ticket 460 A3: the next chat created from the draft in `projectId` is a fork of `parentId` (linked both ways once it exists). */
  /** ticket 1497: `via: 'handoff'` = Start fresh with notes (linked like a fork, but no fork pack review). */
  forkPending: { projectId: string; parentId: string; via?: 'handoff' } | null;
  /** ticket 1266: a chat that went on in another agent: the earlier conversation, sent hidden with its next message (by chat id). */
  carryBySession: Record<string, CarriedChat>;
  /** ticket 726: the next chat created from the draft in `projectId` is tagged with this Jira ticket key (set when New chat loaded the ticket into the box). */
  ticketPending: { projectId: string; key: string } | null;
  /** ticket 1587 slice 2: the draft open in `projectId` is the project's master chat; its first send is `master.ensure`, not `session.create`. */
  masterPending: { projectId: string } | null;
  /** ticket 63: phone access (Remote Control) per chat, from session.phoneState and 'phone' events. */
  phone: Record<string, PhoneState>;
  /** ticket 232: chats whose CLI process runs now (from session.liveIds and 'live' events). Any other chat is stopped: kept in the list, resumed by the next message. */
  live: Record<string, true>;
  /** ticket 371: `live` has been loaded from the host. Until then nobody is called "stopped" (a card keeps its normal buttons). */
  liveKnown: boolean;
  /** Text to append to the composer (e.g. Files ▸ Mention in chat); `nonce` makes a repeat count. */
  composerInsert: { text: string; command?: boolean; nonce: number } | null;
  /** Files to attach in the composer (e.g. Browser ▸ Attach page screenshot); consumed once. */
  /** `skipped`: dropped items with no file on disk (reported in the same toast as other refusals). */
  composerAttach: { paths: string[]; skipped?: number; nonce: number } | null;
  /** A message to bring into view and highlight (⌘K message hit); `nonce` makes a repeat count. */
  transcriptTarget: { sessionId: string; messageId: string; nonce: number; term?: string; /** ticket 1975: a prompt mark's jump: to the top edge, nothing marked. */ prompt?: true; /** ticket 2004: a ⌘F step: bring the row, find marks the match itself. */ find?: { hits: readonly { messageId: string; n: number }[]; nth: number } } | null;
  /** ticket 1933: the chat the person was in when a search result took them to another one. */
  revealedFrom: { from: string; to: string } | null;
  /** Dev-server URL last printed in each project's terminals (audit Later); `dismissed` until a different URL shows up. */
  /** Sessions archived in the UI whose host call waits out the Undo window; hidden from the sidebar. */
  pendingArchive: Record<string, true>;
  /** Prompts on their way to the host, per session: a chat with one in flight is no longer empty (the composer docks). */
  sending: Record<string, number>;
  /** ticket 663: the window's own copy of each message sent and not yet in the chat, keyed like the composer (chat id, else project id or ''). */
  outgoing: OutgoingMap;
  /** A New chat (session.quickStart) is in flight: Send waits, so a prompt never lands in the session still in front. */
  startingChat: boolean;
  /** ticket 1182: the draft key whose first send just became this chat (the composer keeps its text across that key change). */
  draftBecame: { from: string; to: string } | null;
  /** ticket 1879: a quote waiting for the message box of `key`. */
  composerQuote: { key: string; text: string; nonce: number } | null;
  /** Home's cross-project session list (session.list without a project). */
  recentLoad: Load;
  /** ⌘K over everything, or only projects and chats ("Open recent…" on Home). */
  paletteScope: PaletteScope;
  /** ticket 66: sidebar expansion, Quick chats section and the projects home's sort and filter (persisted per window). */
  nav: NavState;
  /**
   * ticket 76 window role: the project this window was made for ("Open in own window", a tab torn off). While the window
   * still holds it, the sidebar shows only that project; null = a main window (full Pinned / Active sidebar).
   */
  dedicatedProjectId: string | null;
  /** Ticket 719: this window is a detached project window (Re-attach puts its project back in the main window). */
  windowRole: 'main' | 'detached' | null;
  /** Ticket 719: which other windows are detached (the project menu's Re-attach). */
  windowDetached: Record<string, boolean>;
  /** ticket 76: the projects each window holds (host `window.list` + `window.changed`): "open in any window" for Active. */
  openByWindow: Record<string, string[]>;
  /** ticket 165: which windows are locked to their one project (from main; for the "Move to Window" lists). */
  windowLocks: Record<string, boolean>;
  /** ticket 165: a move or Bring Here targeted this locked window: the project to ask about ("Unlock this window to add it?"). */
  unlockFor: string | null;
  /** ticket 112 / ticket 1264: the All chats page's starting project filter (a project id, or null = every project) while `view` is 'chats'. */
  chatsFor: string | null;
  /** ticket 1580: the page opened from the Chats side of the sidebar lists only the chats with no project. */
  chatsNoProject: boolean;
  /** ticket 1264: bumped each time the All chats page is opened, so a new door starts with its own filter. */
  chatsOpened: number;
  /** ticket 1264: the filter the page starts on (a door can open straight on Settled, Pinned…); null = All. */
  chatsStartFilter: AllChatsFilter | null;
  /** ticket 1941: the words the All chats page opens with (⌘K's All results). */
  chatsStartQuery: string;
  /** The Outputs page's project, or null for every project. */
  outputsFor: string | null;
  /** The file to show when the page opens. */
  outputsFocus: string | null;
  /** Bumped each time the page is opened, so a new door reloads. */
  outputsOpened: number;
  /** ticket 63 / ticket 113: the project whose terminal chats the Import dialog lists (any place's menu opens it). */
  importFor: string | null;
  /** ticket 716: the chat started elsewhere to show expanded when the dialog opens (a ⌘K hit), else null. */
  importFocus: { cli: OutsideCli; nativeId: string } | null;
  /** ticket 716: bumped after an outside chat is opened or hidden, so the sidebar's "N started elsewhere" row reads again. */
  outsideRev: number;
  /** ticket 174: bumped whenever something is archived, restored or deleted: the Archive page, its sidebar count and ⌘K reload. */
  archiveRev: number;
  /** ticket 174: archived chats per project (kept fresh by the sidebar's Archived entry): the project menu's "Archived chats (N)". */
  archiveByProject: Record<string, number>;
}
/** ticket 415: `projects` = Go to project…: only projects, recent first (a typed query ranks them). */
export type PaletteScope = 'all' | 'recent' | 'switch' | 'projects' | 'chat';
export type BrowserSpec = { kind: 'projects' } | { kind: 'chats'; projectId: string | null };
export type IdxStore = StoreApi<IdxState>;

export function createIdxStore(windowId: string, init: Partial<IdxState> = {}): IdxStore {
  const store = createStore<IdxState>(() => ({
    windowId,
    windowKind: 'project',
    views: {},
    fileTarget: null,
    connection: 'connecting',
    boot: IDLE,
    windowProjectIds: [],
    homeIn: undefined,
    activeProjectId: null,
    chatHistory: EMPTY_CHAT_HISTORY,
    cameFrom: null,
    closedTabs: [],
    projects: {},
    sessions: {},
    sessionsLoad: {},
    activeSessionByProject: {},
    columns: {},
    columnFit: 1,
    chatArea: null,
    messages: {},
    messagesLoad: {},
    history: {},
    permissions: {},
    activity: {},
    liveUsage: {},
    nextSteps: {},
    attention: [],
    snoozes: {},
    chatAgents: {},
    quiet: {},
    resumeAt: {}, retryAt: {},
    profiles: [],
    models: [],
    modelsAccount: null,
    agentModes: null,
    terminals: {},
    draft: { model: null, mode: 'ask', profileId: null },
    sidebarOpen: true,
    rightPanel: { open: false, tab: 'files' },
    panelMaximized: false,
    drawer: { open: false, height: LAYOUT.drawer.default },
    drawerTerminals: {},
    terminalSelect: null,
    sizes: DEFAULT_SIZES,
    resizing: false,
    diffTarget: null,
    view: 'chat',
    archivedProjectsOpen: false,
    archivedRead: null,
    projectsLegacyTab: null,
    projectCards: {},
    projectCardsLoad: 'idle',
    settingsSection: 'general',
    settingsSub: null,
    settingsReturn: null,
    activityRegion: null,
    memoryScope: 'you',
    memoryProject: null,
    remember: null,
    memoryTick: 0,
    paletteOpen: false,
    composerFocus: 0,
    stopping: {},
    renamingProjectId: null,
    claudeCheckNonce: 0,
    composerDrafts: {},
    claudeNotice: null,
    composerInsert: null,
    composerPut: null,
    forkPending: null,
    carryBySession: {},
    ticketPending: null,
    masterPending: null,
    phone: {},
    live: {},
    liveKnown: false,
    composerAttach: null,
    transcriptTarget: null,
    revealedFrom: null,
    pendingArchive: {},
    sending: {},
    outgoing: {},
    startingChat: false,
    draftBecame: null,
    composerQuote: null,
    recentLoad: IDLE,
    paletteScope: 'all',
    nav: DEFAULT_NAV,
    dedicatedProjectId: null,
    windowRole: null,
    windowDetached: {},
    openByWindow: {},
    windowLocks: {},
    unlockFor: null,
    chatsFor: null,
    chatsNoProject: false,
    chatsOpened: 0,
    chatsStartFilter: null,
    chatsStartQuery: '',
    outputsFor: null,
    outputsFocus: null,
    outputsOpened: 0,
    importFor: null,
    importFocus: null,
    outsideRev: 0,
    archiveRev: 0,
    archiveByProject: {},
    ...init,
  }));
  // ticket 1882: every request for the message box is remembered, so a box that mounts later knows whether it still stands.
  store.subscribe((now, before) => { if (now.composerFocus !== before.composerFocus) noteFocusRequest(now.composerFocus); });
  return store;
}
