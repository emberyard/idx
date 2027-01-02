import type { VoiceEngine } from '@idx/protocol/config-voice';
import type { IncidentRow } from '@idx/protocol/schemas';
import type { ModelPicks } from '@idx/protocol/model-picks';
import type { IncidentKind } from '@idx/protocol/config-incidents';
import type { RestartCutOff, MethodParams, MethodResult, WorkCounts, WorkCountsRow, WorkRow, WorkUpdate, WorkUpdates } from '@idx/protocol/schemas';
/**
 * The renderer's view of the host. One of exactly two files that know the protocol's shapes
 * (the other is `client.ts`, which translates between this map and the wire).
 * Entity types come straight from the protocol's zod schemas.
 */
import type { ScheduleListResult, ScheduleDraft, ScheduleItem, ScheduleRun, SchedulesSnapshot, AgentUpdatesState, AgentUpdateRow, AcpAgentRow, AcpCatalogRow, AgentInventoryRow } from '@idx/protocol/schemas';
export type { ScheduleListResult, AgentUpdatesState, AgentUpdateRow };
import type { ActivityExportParams, ActivityQuery, ActivityResult, MacActivityStatus, DiagnosticsInfo, MetricsWeek, SmokeStatus, UsageCostBar, UsageDailyRow, UsageEaters, UsageHelperRow, UsageStatus } from '@idx/protocol/observability';
export type { UsageCostBar };
import type { TimeInsights, TimeSessionTotals, TimeStatus, TimeSummary } from '@idx/protocol/time-ledger';
export type { TimeInsights, TimeSessionTotals, TimeStatus, TimeSummary };
import type { SupervisorFlag, SupervisorStuck, SupervisorList } from '@idx/protocol/supervisor';
import type { RunFlag, RunList, RunItem, RunResources } from '@idx/protocol/run-watch';
export type { SupervisorFlag, SupervisorList };
export type { RunFlag, RunList, RunItem, RunResources };
import type { UsageTimeline } from '@idx/protocol/usage-timeline';
import type { SignalFeature } from '@idx/protocol/config-signals';
import type { SignalsDoc } from '@idx/protocol/signals';
export type { UsageTimeline };
import type { SharedCliRow, SharedPreview, SharedScopeView, ChatMeasured, DbBackupStatus, HideStoredState, IntelPreview, IntelRemoveResult, PhoneAlertKinds, PhoneAlerts, PhonePairing, PhoneRemoteStatus } from '@idx/protocol/schemas';
import type { TimingName } from '#config';
import type { BgAgentsResult, BgPeekResult, CompareCleanupResult, CompareListResult, CompareRun, CompareStartParams, FoundConfigSchema, FoundListResult, ProjectCardsResult, SyncCheckResult } from '@idx/protocol/schemas';
export type { CompareLane, CompareRun } from '@idx/protocol/schemas';
import type { ChatTicket, JiraIssue, JiraStatus, VoiceConfig, VoiceStatus, VoiceTestResult, VoiceTranscribeParams, VoiceTranscribeResult, PrInfo } from '@idx/protocol/schemas';
export type { ChatTicket, JiraIssue, JiraStatus, PrInfo } from '@idx/protocol/schemas';
// ticket 1166 (wave 5): review and ship from the chat. The shapes are the protocol's own (`schemas/review.ts`); the words are `REVIEW` in `@idx/protocol/config-review`.
import type { ChangesBase, ChangesScope, CommitPlan, CommitPlanFile, FileStatus, GitCommitParams, GitStatus, PrCheck, PrChecksResult, PrCreateParams, PrEvent, PrPlan, ReviewComment, ReviewCommentParams, ReviewGetResult, ReviewMark, SecretFinding, SessionChangesParams, SessionChangesResult } from '@idx/protocol/schemas';
export type { ChangesBase, ChangesScope, CommitPlan, CommitPlanFile, FileStatus, GitCommitParams, GitStatus, PrCheck, PrChecksResult, PrCreateParams, PrEvent, PrPlan, ReviewComment, ReviewCommentParams, ReviewGetResult, ReviewMark, SecretFinding, SessionChangesParams, SessionChangesResult };
import type { ChatAgentProc } from '@idx/protocol/schemas';
import type { UsageLedgerActivity, UsageLedgerActivityParams, UsageLedgerHealth, UsageResetRow, UsageResetsParams, UsageTotals, UsageTotalsParams } from '@idx/protocol/schemas';
export type { ChatAgentProc };
export type { BgAgent, BgAgentsResult, BgPeekResult, FoundFolder, FoundListResult, ProjectCard, ProjectCardsResult, SyncCheckResult } from '@idx/protocol/schemas';
import type { CliBridgeState, LabsSetParams, LabsSnapshot, RollbackLosses } from '@idx/protocol/schemas';
export type { WorkRow, WorkCounts, WorkCountsRow, WorkUpdate, WorkUpdates };
import type { AskRow, AsksList, DecisionRow } from '@idx/protocol/schemas';
export type { AskRow, AsksList, DecisionRow };
import type { ChatRecap, ChatResult, ChatResultParams, ChatResultsParams, ChatSuggestion, MergedChat, SuggestParams } from '@idx/protocol/schemas';
import type { ContextAppendParams, ContextChanged, ContextEntry, ContextLayers, ContextReadParams, ContextRecord, ContextUpdateParams, ForkLinks, ForkPack } from '@idx/protocol/schemas';
export type { ContextEntry, ContextLayers, ContextRecord, ForkLinks, ForkPack };
import type { ChatTimeline, HealthNotice, HealthSummary } from '@idx/protocol/schemas';
export type { ChatTimeline, HealthNotice, HealthSummary };
import type { Annotation, Lesson, LessonAddParams, LessonCheckParams, LessonConflict, LessonContextParams, LessonContextResult, LessonEvidence, LessonSearchParams, OrchBoard, OrchBringIn, OrchLinks, OrchDelegateParams, OrchDelegateResult, OrchRow, OrchWaiting, SafetyPrefsLegacy, SafetyPrefsPatch, SafetyPrefsSnapshot, Snooze, LimitResume } from '@idx/protocol/schemas';
export type { Annotation, Lesson, LessonConflict, LessonEvidence, OrchBoard, OrchDelegateResult, OrchRow, Snooze, LimitResume };
import type { AnnotationKind, AnnotationTarget, GitFileState } from '@idx/protocol/config';
import type { PanelLayout as WirePanelLayout, AppWindow as ProtocolWindow, ApprovalEntry, BypassNoticeLogEntry, RewindMode, RewindPlan, RewindResult, SnapshotPlan, SnapshotRestoreResult, SnapshotFileDiff, LineWhy } from '@idx/protocol/schemas';
export type { RewindMode, RewindPlan, RewindResult, SnapshotPlan, SnapshotRestoreResult, SnapshotFileDiff, LineWhy };
export type { ChatMeasured };
export type { ApprovalEntry };
import type { OtherFileAsk, OtherFileChange, ToolboxPreview, ToolboxStatus } from '@idx/protocol/schemas';
export type { OtherFileAsk, OtherFileChange };
import type { OutsideChat, OutsideCli, OutsideList, OutsidePreview } from '@idx/protocol/schemas';
export type { OutsideChat, OutsideCli, OutsideList, OutsidePreview };
import type { AppMemoryFileRow, AppMemoryGiven, AppMemoryImportRow, AppMemoryItem, AppMemoryPage, AppMemorySuggestion } from '@idx/protocol/schemas';
export type { AppMemoryFileRow, AppMemoryGiven, AppMemoryImportRow, AppMemoryItem, AppMemoryPage, AppMemorySuggestion };

export type {
  Activity, Attention, Bounds, FileChange, FileDiff, LiveUsage, Message, ModelInfo, Part, Permission, PermissionDecision, PermissionMode,
  HostSettings, Profile, Project, Session, SessionStatus, SlashCommand,
} from '@idx/protocol/schemas';
import type { View } from '@idx/protocol/schemas';
export type { View };
export type { ElicitationRequest, ElicitationAnswer, ChatOptions, EffortId, ChatLabels } from '@idx/protocol/schemas';
import type { ChatOptions, EffortId } from '@idx/protocol/schemas';
import type { ElicitationAnswer as WireElicitationAnswer } from '@idx/protocol/schemas';
import type { AccountInfo, FolderValidation, ClaudeSignInCandidate, AccountSharing, AccountFolderState, RetiredFolder, AccountConfig, AccountDetails, AccountDiagnosis, AccountKind, AccountStatus, AccountUsage, UsageSample, UsageRecheckRow, Activity, Attention, ClaudeCheck, LiveUsage, ClaudeDefaults, ConnectionsOverview, ContextMap, ContextChangesView, ContextReviewParams, ContextReviewResult, CliLoaded, FileDiff, HostSettings, McpServer, Message, ModelInfo, OutputFile, OutputPreview, Permission, PermissionDecision, PermissionMode, PhoneState, Profile, Project, SecretsStatus, Session, SessionSearchHit, SearchIndexStatus, RecallCounts, RecallFolder, RecallFoldersParams, RecallHit, RecallRead, RecallReadParams, RecallRecentParams, RecallSearchParams, RecallStatus, ShellEnvStatus, SlashCommand, TerminalChat, GeminiCheck, GrokCheck, CursorCheck, DshCheck, YantraProject, RunningProcesses, RunningProcess, ReleaseResult, RunningVersion, WorkingRulesState, LayeredDefaultsState, ChatRules } from '@idx/protocol/schemas';
export type { AccountInfo, FolderValidation, ClaudeSignInCandidate, AccountSharing, AccountFolderState, RetiredFolder, RunningProcesses, RunningProcess, ReleaseResult, RunningVersion, AccountConfig, AccountDetails, AccountDiagnosis, AccountKind, AccountStatus, AccountUsage, ClaudeCheck, ClaudeDefaults, ContextMap, ContextChangesView, ContextReviewResult, CliLoaded, McpServer, OutputFile, OutputPreview, PhoneState, SecretsStatus, SessionSearchHit, SearchIndexStatus, RecallCounts, RecallFolder, RecallHit, RecallRead, RecallStatus, ShellEnvStatus, TerminalChat, GeminiCheck, GrokCheck, CursorCheck, DshCheck, YantraProject };

/** Wire layout (A's loose object) plus the renderer's remembered panel tab. */
export type PanelLayout = WirePanelLayout & {
  rightPanelTab?: PanelTab; pinnedChats?: string[]; drawerOpen?: boolean; drawerHeight?: number;
  /** ticket 69: terminal tabs per project (right panel) and the drawer's terminal per project; the host keeps their output. */
  terminalTabs?: Record<string, Array<{ id: string; launch?: TerminalLaunch }>>; drawerTerminals?: Record<string, string>;
};
export type WireWindow = Omit<ProtocolWindow, 'layout'> & { layout: PanelLayout };

// ---------- Renderer-facing shapes ----------
export type PanelTab = 'files' | 'browser' | 'diff' | 'terminal' | 'details' | 'reports' | 'info' | 'agents' | 'work';
export type ConnectionStatus = 'connecting' | 'open' | 'closed';
/** `other` = socket, FIFO or device: listed, never readable. */
export interface FileNode { name: string; path: string; kind: 'file' | 'dir' | 'other'; size?: number; /** Ticket 1789: last change (ms), for Sort by Modified. */ mtimeMs?: number; children?: FileNode[]; /** Ticket 1779: a symbolic link: where it leads, and whether that is outside the project or missing. */ link?: { target: string; outside: boolean; broken: boolean }; /** Ticket 1782: ignored by git (shown dimmed). */ ignored?: boolean }
/** A folder listing. `truncated` (ticket 512) says why it stopped short: the host's entry cap, or its time box on a very large folder. */
export type FileList = FileNode[] & { truncated?: 'entries' | 'time' };
/** What the host can keep live for a project. `fallback` = too big to watch fully: folders refresh on open and on window focus. */
export interface FilesWatchState { fallback: 'budget' | 'emfile' | null }
export type FileContent =
  /** `partial` (ticket 1781): only the first `shown` of `total` bytes were read. */
  | { kind: 'text'; text: string; partial?: { shown: number; total: number } }
  | { kind: 'binary'; mime: string; size: number }
  | { kind: 'too_large'; size: number };
/** One watched-filesystem change, path relative to the watched root. */
export interface FsChange { type: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir'; path: string; ignored?: boolean }
export interface AttachmentRef { path: string; kind: 'image' | 'file' }
/** `sizes` (px) are optional so callers that only toggle panels need not know them; the wire omits absent sizes. */
export interface RendererLayout {
  sidebarOpen: boolean;
  rightPanel: { open: boolean; tab: PanelTab };
  /** The panel covers the chat (Expand). Absent = beside the chat. */
  panelExpanded?: boolean;
  /** `panel: null` = never dragged (the panel takes its window-scaled default). */
  sizes?: { sidebar: number; panel: number | null; composer: number };
  /** Decision D1: sandboxes pinned to the strip. Absent = a window saved before D1 (migrated on hydrate). */
  /** Legacy (v0.1.4–v0.1.15 strip-pinned quick chats): read once on hydrate, pinned as projects, never written again. */
  pinnedChats?: string[];
  /** Decision D5: the terminal drawer under the chat. Absent = closed at the default height. */
  drawer?: { open: boolean; height: number };
  /** Polish A: the chat in front of each tab; restored on relaunch, and read by the host to resume those first. */
  activeSessionByProject?: Record<string, string>;
  /** ticket 217: a project's chat columns (slots, focus, weights, place), by project id. */
  chatColumns?: Record<string, { slots: (string | null)[]; focus: number; weights?: number[]; place?: unknown }>;
  /** ticket 69: each project's terminal tabs and its drawer terminal, so a relaunch brings them back (host restores output). */
  terminals?: Record<string, Array<{ id: string; launch?: TerminalLaunch; inChat?: true }>>;
  drawerTerminals?: Record<string, string>;
  /** Polish A: the window has no tabs (it is on Home) but is open: restore it after ⌘Q. */
  emptyHome?: true;
  /** ticket 1921: something other than the chat is in front (Settings, Home…): no chat is being looked at. */
  otherView?: true;
  /** ticket 66: sidebar expansion, Quick chats section, projects home sort and filter. */
  nav?: { expanded: string[]; quickOpen: boolean; quickAll: boolean; homeSort: 'recent' | 'name' | 'status'; homeFilter: string };
  /** ticket 697: the places this window opened, for Back / Forward. */
  chatHistory?: { places: Array<{ projectId: string; sessionId: string | null }>; index: number };
  /** ticket 76: this window was made for one project (its own window); the sidebar then shows only that project. */
  dedicatedProjectId?: string;
  /** Ticket 719: main or detached. Absent on a window saved before that. */
  windowRole?: 'main' | 'detached';
  /** The saved layout was empty: a window main just created (e.g. a tab moved to a new window), never saved by a renderer. */
  fresh?: true;
}
/** Window as the renderer sees it (layout translated by client.ts). */
export type Window = Omit<WireWindow, 'layout'> & { layout: RendererLayout };
/** Attention carries an optional one-line `summary` for the rail. */
export type AttentionItem = Attention;
/** ticket 199: Send (folds in at the agent's next step) / Send now (cuts the reply being written) / Redirect (stops everything, then sends). */
export type SendDelivery = 'queue' | 'now' | 'redirect';
/** ticket 199: a message that never reached the agent, handed back to the message box. */
/**
 * Subsystem E's terminal launch spec (claude handoff for terminal-only commands). Terminal RPC
 * itself is E's: it goes through `src/terminal` (E's transport), never through this map, so the
 * renderer has exactly one place that can resize a PTY (E's source-level invariant test).
 */
export type TerminalLaunch =
  | { type: 'claude-handoff'; sessionId: string; remoteControl: boolean }
  /** ticket 47: Home's "Sign in" runs `<claude> auth login` in the built-in terminal. */
  | { type: 'command'; file: string; args: string[] }
  /** ticket 68: an account's "Sign in": the host runs that CLI's own login with the account's env. */
  | { type: 'account-login'; accountId: string; logout?: boolean };
type Empty = Record<string, never>;

export interface RpcMap {
  /** ticket 53: the command running in a terminal tab's foreground (null at the prompt): ⌘W / × ask before stopping it. */
  'terminal.foreground': { params: { terminalId: string }; result: { command: string | null } };
  /** `includeArchived`: Settings ▸ Archive; every other caller lists live projects only. */
  'project.list': { params: { includeArchived?: boolean }; result: Project[] };
  /** Settings ▸ Archive ▸ Restore: un-archive without opening (no tab, no lastOpenedAt bump). */
  'project.unarchive': { params: { projectId: string }; result: Project };
  /** ticket 174: the one-time "N idle sandboxes archived" notice (the first window to ask gets the count, then 0). */
  'archive.takeNotice': { params: Empty; result: { idleSandboxes: number; emptyChats: number } };
  'project.create': { params: { path: string }; result: Project };
  'project.clone': { params: { url: string; parent?: string; name?: string }; result: Project };
  'host.previewPorts': { params: Empty; result: { ports: Array<{ port: number; pid: number; address: string }> } };
  /** ticket 109: `asProject` = New sandbox (listed under Projects); omitted = a quick chat's sandbox. `gitInit` defaults on. */
  'project.createSandbox': { params: { name?: string; asProject?: boolean; gitInit?: boolean }; result: Project };
  /** ticket 108: an archived project, deleted for good (a sandbox's folder too; a repo's folder never). */
  'project.delete': { params: { projectId: string }; result: void };
  'project.open': { params: { projectId: string }; result: Project };
  'project.rename': { params: { projectId: string; name: string }; result: Project };
  /** ticket 76: pin to the end of Pinned, or unpin. */
  'project.setPinned': { params: { projectId: string; pinned: boolean }; result: Project };
  /** ticket 76: Pinned's manual order, top first. */
  'project.reorderPinned': { params: { ids: string[] }; result: Project[] };
  /** Hides a project (strip, lists); the folder is never touched. `project.open` un-archives. */
  'project.archive': { params: { projectId: string }; result: Project };
  /** ticket 108 Keep as project: moves a sandbox into `destDir` (a folder the user picked); its chats come with it. */
  'project.promote': { params: { projectId: string; destDir: string }; result: Project };
  /** A project-less chat: new sandbox + Claude session, in one host call. */
  'session.quickStart': {
    params: { clientId?: string; profileId?: string; permissionMode: PermissionMode; model?: string; chatOptions?: ChatOptions; firstPrompt?: string; meteredConsent?: boolean; asPicked?: boolean };
    result: { project: Project; session: Session };
  };
  'settings.get': { params: Empty; result: HostSettings };
  /** ticket 547: the working rules as resolved for all projects, or for one project. */
  'rules.get': { params: { projectId?: string }; result: WorkingRulesState };
  /** ticket 509: layered defaults per scope, set or reset one item, and the resolved texts for consumers. */
  'defaults.get': { params: { projectId?: string }; result: LayeredDefaultsState };
  'defaults.set': { params: { projectId?: string; id: string; text: string | null }; result: LayeredDefaultsState };
  'defaults.texts': { params: { projectId?: string }; result: Record<string, string> };
  /** ticket 547: what a chat got (or will get) and by which channel. */
  'rules.forChat': { params: { sessionId: string }; result: ChatRules };
  /** ticket 487: preview, write and take back the context pointer files. */
  'intel.preview': { params: { projectId: string }; result: IntelPreview };
  'intel.apply': { params: { projectId: string }; result: IntelPreview };
  'intel.remove': { params: { projectId?: string }; result: IntelRemoveResult };
  'settings.set': { params: Partial<HostSettings>; result: HostSettings };
  /** ticket 932: back to the default (the stored row goes). */
  'settings.reset': { params: { keys: Array<keyof HostSettings> }; result: HostSettings };
  /** ticket 47 pre-flight (Home, Settings ▸ Claude Code). `ignoreSetting` = Detect. */
  'claude.check': { params: { ignoreSetting?: boolean }; result: ClaudeCheck };
  'gemini.check': { params: { ignoreSetting?: boolean; profileId?: string }; result: GeminiCheck };
  /** ticket 458: Grok pre-flight (installed, version, a saved login or key; the login file is never opened). */
  'grok.check': { params: { ignoreSetting?: boolean }; result: GrokCheck };
  /** ticket 475: Cursor pre-flight (`--version` + `status`, never a login). */
  'cursor.check': { params: { ignoreSetting?: boolean; profileId?: string }; result: CursorCheck };
  'kimi.check': { params: { ignoreSetting?: boolean; profileId?: string }; result: CursorCheck };
  /** The host method only; the Codex card comes with its own lane. */
  'codex.check': { params: { ignoreSetting?: boolean; profileId?: string }; result: CursorCheck & { tooOld?: boolean } };
  'opencode.check': { params: { ignoreSetting?: boolean; profileId?: string }; result: CursorCheck };
  'opencode.providers': { params: Record<string, never>; result: { path: string; providers: Array<{ id: string; name: string; baseUrl: string; key: string; models: Array<{ id: string; name: string; context?: number }> }> } };
  'opencode.saveProvider': { params: { id: string; name: string; baseUrl: string; modelId: string; modelName?: string; context?: number; keyEnv?: string }; result: { ok: boolean; path?: string; error?: string } };
  'dsh.check': { params: { ignoreSetting?: boolean }; result: DshCheck };
  /** The PATH (and its source) every child of the host gets; null before the host resolved it. */
  'shellEnv.status': { params: Empty; result: ShellEnvStatus | null };
  /** Re-runs the login shell (Settings ▸ Claude Code ▸ Refresh). */
  'shellEnv.refresh': { params: Empty; result: ShellEnvStatus };
  /** Without `projectId`: every project's sessions (Home's recents). Archived ones are left out either way. */
  'session.list': { params: { projectId?: string; includeArchived?: boolean }; result: Session[] };
  /** One history page, oldest first; the cursor is the oldest loaded message (`beforeTs` + `beforeId`). */
  'session.messages': { params: { sessionId: string; beforeTs?: number; beforeId?: string; limit?: number }; result: { messages: Message[]; pendingPermissions: Permission[] } };
  'session.create': {
    params: { clientId?: string; projectId: string; profileId: string; kind: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'acp'; permissionMode: PermissionMode; model?: string; chatOptions?: ChatOptions; meteredConsent?: boolean; deferStart?: boolean; asPicked?: boolean; ownCopy?: boolean; rememberCopy?: boolean; copyFromSessionId?: string; continueFrom?: string };
    result: Session;
  };
  'session.send': {
    params: { sessionId: string; text: string; attachments: AttachmentRef[]; delivery?: SendDelivery; /** ticket 1874: the sender's id for this message. */ clientId?: string; /** ticket 1878: send the paused message with that id. */ resume?: boolean };
    result: void;
  };
  'session.interrupt': { params: { sessionId: string; redirect?: boolean }; result: void };
  /** ticket 358: Ctrl+G: the draft as a file in the app's data folder (named by `id`, never a path). */
  'draft.editCreate': { params: { text: string }; result: { id: string; path: string; mtimeMs: number } };
  'draft.editRead': { params: { id: string }; result: { text: string; mtimeMs: number } | null };
  'draft.editDiscard': { params: { id: string }; result: void };
  /** ticket 357: run a command typed after `!` (this Mac, the project folder). Only the user's Enter in shell mode calls it. */
  'session.runShell': { params: { sessionId: string; command: string }; result: { messageId: string } };
  'session.stopShell': { params: { sessionId: string; messageId: string }; result: void };
  /** ticket 77: end a terminal handoff (closes that tab, reads its turns back, restarts the chat's CLI). */
  'session.returnToChat': { params: { sessionId: string }; result: Session };
  /** ticket 422: Continue on a chat marked "Interrupted by restart": the restart note is sent once (typed into a terminal chat's CLI). */
  'session.continueAfterRestart': { params: { sessionId: string }; result: { sent: boolean; typed?: 'now' | 'later' | 'no' } };
  'session.dismissRestart': { params: { sessionId: string }; result: void };
  'session.terminalConversations': { params: { sessionId: string }; result: { offer: boolean; current?: string; items: Array<{ id: string; startedAt: number; words: string; bytes: number }> } };
  'session.useConversation': { params: { sessionId: string; providerSessionId?: string }; result: Session };
  /** ticket 1765: the main chats the last restart cut off and what happened to each; the dismiss removes one row (or all) from that list. */
  'restart.cutOff': { params: Record<string, never>; result: RestartCutOff };
  'restart.preview': { params: Record<string, never>; result: MethodResult<'restart.preview'> };
  'restart.cutOffDismiss': { params: { sessionId?: string }; result: void };
  /** Ticket 1382: the chats that carried on by themselves after this launch (null = none). */
  'session.restartCarriedOn': { params: Record<string, never>; result: { sessionIds: string[]; at: number } | null };
  /** ticket 304: the chat's turns read straight from the CLI's own saved transcript now (read-only); for "Copy session as Markdown". */
  'session.transcript': { params: { sessionId: string }; result: { available: boolean; messages: Message[] } };
  /** ticket 77: a terminal branched the chat; continue the chat's own branch in a new chat. */
  'session.keepChatBranch': { params: { sessionId: string; messageId: string }; result: Session };
  'session.startOver': { params: { sessionId: string }; result: Session };
  'session.continueOnSignIn': { params: { sessionId: string }; result: { session: Session; resent: boolean } };
  /** The chat's own copy could not be made: start it in the project folder instead (this chat only). */
  'session.startInFolder': { params: { sessionId: string }; result: Session };
  /** ticket 63: withdraw a queued message (cancel, or take it back to edit). `cancelled: false` = it was already delivered. */
  'session.cancelQueued': { params: { sessionId: string; messageId: string }; result: { cancelled: boolean } };
  /** ticket 1878: Undo of Remove on a paused message. */
  'session.restorePaused': { params: { sessionId: string; messageId: string }; result: { restored: boolean } };
  'session.promoteQueued': { params: { sessionId: string; messageId: string }; result: { state: 'now' | 'read'; messageId: string } };
  /** ticket 665: take back every queued message; `redirect` sends them again at once, each as its own message (ticket 1626), `stop` stops the turn and pauses them in the chat. */
  'session.takeQueued': { params: { sessionId: string; then: 'redirect' | 'stop' }; result: { count: number } };
  'session.reorderQueued': { params: { sessionId: string; order: string[] }; result: { order: string[]; read: string[] } };
  /** ticket 63: phone access (Claude Code Remote Control) for one chat. */
  'session.setPhoneAccess': { params: { sessionId: string; enabled: boolean }; result: PhoneState };
  'session.phoneState': { params: { sessionId: string }; result: PhoneState };
  /** ticket 624: the phone remote (Settings ▸ Phone). */
  'phone.status': { params: Empty; result: PhoneRemoteStatus };
  'phone.configure': { params: { enabled?: boolean; lan?: boolean; port?: number; away?: string | null; relay?: string | null; bypassFromPhone?: boolean; plainHome?: boolean; unencryptedHome?: boolean; find?: boolean | null; findPair?: boolean }; result: PhoneRemoteStatus };
  'phone.startPairing': { params: { via: 'tailscale' | 'lan' | 'away' | 'relay' }; result: PhonePairing };
  'phone.revoke': { params: { deviceId: string }; result: PhoneRemoteStatus };
  'phone.unpairAll': { params: Empty; result: PhoneRemoteStatus };
  'phone.cancelPairing': { params: Empty; result: { ok: true } };
  'phone.find.answer': { params: { id: string; pick: string | null }; result: PhoneRemoteStatus };
  'phone.find.clear': { params: { id: string }; result: PhoneRemoteStatus };
  'phone.find.later': { params: { id: string }; result: PhoneRemoteStatus };
  /** ticket 624 S2: one phone's alerts (on/off, each kind, Reset) and a test alert. */
  'phone.alerts.set': { params: { deviceId: string; enabled?: boolean; kinds?: Partial<PhoneAlertKinds>; reset?: true }; result: PhoneAlerts };
  'phone.alerts.test': { params: { deviceId: string }; result: { sent: boolean; status: number } };
  'session.measured': { params: { sessionId: string }; result: ChatMeasured };
  /** ticket 1887: a side question about one chat; nothing is added to it. */
  'session.sideAsk': { params: { id: string; requestId: string; question: string; history: { question: string; response: string }[] }; result: { answer: string | null; synthetic: boolean; cancelled: boolean } };
  'session.sideCancel': { params: { id: string; requestId: string }; result: { ok: true } };
  /** ticket 705: recap facts, New chat suggestions, chats that merged their own PR. */
  'session.recap': { params: { id: string }; result: ChatRecap };
  'session.suggest': { params: SuggestParams; result: ChatSuggestion[] };
  /** ticket 1163: answers that finished since a time (the Inbox's Done today). */
  /** ticket 1903: one chat's last finished answer, with its checks and what it says is not done. */
  'session.result': { params: ChatResultParams; result: ChatResult | null };
  'session.results': { params: ChatResultsParams; result: ChatResult[] };
  'session.mergedPrs': { params: Empty; result: MergedChat[] };
  /** ticket 460: the chat memory record: read a chat or a project roll-up, add / edit / pin / delete a line, rebuild now. */
  'context.read': { params: ContextReadParams; result: ContextRecord };
  'context.append': { params: ContextAppendParams; result: ContextEntry };
  'context.update': { params: ContextUpdateParams; result: ContextEntry };
  'context.remove': { params: { entryId: string }; result: { ok: true } };
  'context.refresh': { params: { chatId: string }; result: ContextRecord };
  /** ticket 460 A3: Fork to another CLI: the hand-off pack, the link once the fork exists, and a chat's fork links. */
  'context.pack': { params: { chatId: string; before?: string; toProfileId?: string }; result: ForkPack };
  /** Continue this chat in another agent. Resumes that agent's own session when it can, and returns the pack and pictures for the next message. */
  'session.handover': {
    params: { fromChatId: string; profileId: string; kind: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'acp'; model?: string; permissionMode?: PermissionMode; chatOptions?: ChatOptions; asPicked?: boolean; replaces?: boolean };
    result: { session: Session; pack: ForkPack; images: string[]; resumed: boolean; fallback: string | null };
  };
  'context.linkFork': { params: { parentId: string; childId: string }; result: { ok: true } };
  'context.forks': { params: { chatId: string }; result: ForkLinks };
  /** Ticket 757 slice 3: Details ▸ Layers for the open project. */
  'context.layers': { params: { projectId: string; chatId?: string }; result: ContextLayers };
  /** ticket 63: Claude Code conversations (usually started in a terminal) the app could open; newest first. */
  'session.terminalChats': { params: { projectId?: string; limit?: number; recentOnly?: boolean }; result: TerminalChat[] };
  /** ticket 716: chats each CLI saved for this folder outside the app (cached by the host; `refresh` reads the stores again). */
  'outside.list': { params: { projectId: string; refresh?: boolean; includeHidden?: boolean }; result: OutsideList };
  'outside.preview': { params: { projectId: string; cli: OutsideCli; nativeId: string }; result: OutsidePreview };
  /** ticket 716: adopt one: the next send resumes it by the CLI's own id in the same folder. */
  'outside.open': { params: { projectId: string; cli: OutsideCli; nativeId: string; permissionMode?: PermissionMode }; result: Session };
  'outside.hide': { params: { projectId: string; cli: OutsideCli; nativeId: string; hidden: boolean }; result: OutsideChat | null };
  /** ticket 920: Past chats: every CLI's saved chats on this Mac (read-only index). */
  'recall.search': { params: RecallSearchParams; result: RecallHit[] };
  'recall.folders': { params: RecallFoldersParams; result: RecallFolder[] };
  /** ticket 1165: the Past chats list, newest first, no query; paged by `before` + `beforeId`. */
  'recall.recent': { params: RecallRecentParams; result: RecallHit[] };
  'recall.read': { params: RecallReadParams; result: RecallRead };
  'recall.counts': { params: Record<string, never>; result: RecallCounts };
  'recall.status': { params: Record<string, never>; result: RecallStatus };
  'recall.rebuild': { params: Record<string, never>; result: RecallStatus };
  /** ticket 63: open a terminal chat here (history read from its transcript). */
  'session.importTerminal': { params: { projectId: string; providerSessionId: string; permissionMode?: PermissionMode }; result: Session };
  /** ticket 63: what a new chat inherits from ~/.claude/settings.json. */
  'claude.defaults': { params: Empty; result: ClaudeDefaults };
  /** ticket 67: host health and versions (Settings ▸ Diagnostics). */
  'diagnostics.info': { params: Empty; result: DiagnosticsInfo };
  /** Ticket 521: warnings and errors in the last hour or day, grouped by message. */
  'health.summary': { params: { window: 'hour' | 'day' }; result: HealthSummary };
  'session.timeline': { params: { id: string }; result: ChatTimeline };
  /** ticket 549: backups of idx.db (Settings > Data). */
  'db.status': { params: Empty; result: DbBackupStatus };
  'db.backupNow': { params: Empty; result: { backup: DbBackupStatus['backups'][number] } };
  /** ticket 1909: hide passwords in stored chats (Settings > Data). */
  'hideStored.status': { params: Empty; result: HideStoredState };
  'hideStored.count': { params: Empty; result: HideStoredState };
  'hideStored.apply': { params: Empty; result: HideStoredState };
  'hideStored.stop': { params: Empty; result: HideStoredState };
  'db.setBackupKeep': { params: { keep: number | null; shortenDays?: number | null }; result: { keep: number; shortenDays: number } };
  /** ticket 157: the CLI processes running now (Diagnostics ▸ Running now). */
  'processes.list': { params: Empty; result: RunningProcesses };
  /** ticket 157: stop one chat's CLI now; the next message resumes the same conversation. */
  'processes.stop': { params: { sessionId: string }; result: ReleaseResult };
  /** ticket 232: the chats whose CLI runs now; the rest are stopped (in the list, resumed by the next message). */
  'session.liveIds': { params: Empty; result: string[] };
  /** ticket 299: a project tab closed: its chats' CLIs stop quietly (never a busy chat); the threads stay. */
  'project.releaseIdle': { params: { projectIds: string[] }; result: { stopped: number } };
  /** ticket 157: a chat was closed (⌘W): its CLI stops unless busy. */
  'session.release': { params: { sessionId: string }; result: ReleaseResult };
  'session.runningVersion': { params: { sessionId: string }; result: RunningVersion };
  /** ticket 67: per-day aggregate usage counters and timing stats. */
  'metrics.week': { params: { days?: number }; result: MetricsWeek };
  /** ticket 67: an in-app timing (startup, chat switch). */
  'metrics.record': { params: { timing: TimingName; ms: number }; result: { ok: true } };
  /** ticket 412: the safety prefs the host holds (Trust levels, Bypass, confirmations): read, change key by key, one-time import. */
  /** ticket 2057: favourite models and uncensored marks, owned by the host. */
  'modelPicks.get': { params: Empty; result: ModelPicks };
  'modelPicks.setStar': { params: MethodParams<'modelPicks.setStar'>; result: ModelPicks };
  'modelPicks.setMark': { params: MethodParams<'modelPicks.setMark'>; result: ModelPicks };
  'modelPicks.import': { params: MethodParams<'modelPicks.import'>; result: ModelPicks };
  'safety.get': { params: Empty; result: SafetyPrefsSnapshot };
  'safety.set': { params: SafetyPrefsPatch; result: SafetyPrefsSnapshot };
  'safety.import': { params: SafetyPrefsLegacy; result: SafetyPrefsSnapshot };
  /** ticket 706: the "what is this" cards of the listed projects (cache first, stale ones read in the background). */
  'instructions.status': { params: { scope: 'user' | 'project'; projectId?: string }; result: SharedScopeView };
  'instructions.preview': { params: { scope: 'user' | 'project'; projectId?: string; cli: SharedCliRow['cli'] }; result: SharedPreview };
  'instructions.apply': { params: { scope: 'user' | 'project'; projectId?: string; cli: SharedCliRow['cli'] }; result: SharedScopeView };
  'syncCheck.run': { params: { projectId?: string; refresh?: boolean }; result: SyncCheckResult };
  'project.cards': { params: { ids?: string[]; refresh?: boolean }; result: ProjectCardsResult };
  /** ticket 539: frecency (Labs ▸ Frecency): note an open, read the decayed scores of one kind, forget everything. */
  'frecency.record': { params: { kind: 'project' | 'chat' | 'file' | 'url'; key: string; projectId?: string }; result: { ok: true } };
  'frecency.scores': { params: { kind: 'project' | 'chat' | 'file' | 'url'; limit?: number }; result: { scores: Array<{ key: string; score: number }>; total: number } };
  'frecency.forget': { params: Empty; result: { removed: number } };
  'compare.canCopy': { params: { projectId: string }; result: { copies: boolean } };
  'compare.list': { params: { projectId?: string; includeArchived?: boolean }; result: CompareListResult };
  'compare.start': { params: CompareStartParams; result: CompareRun };
  'compare.get': { params: { id: string }; result: CompareRun };
  'compare.runTests': { params: { id: string; n: number }; result: CompareRun };
  'compare.keep': { params: { id: string; n: number }; result: CompareRun };
  'compare.discard': { params: { id: string; n: number }; result: CompareRun };
  'compare.steer': { params: { id: string; n: number; text: string }; result: CompareRun };
  'compare.stop': { params: { id: string; n: number }; result: CompareRun };
  'compare.note': { params: { id: string; text: string }; result: CompareRun };
  'compare.pick': { params: { id: string; n: number }; result: CompareRun };
  'compare.archive': { params: { id: string }; result: CompareRun };
  'compare.keepRun': { params: { id: string }; result: CompareRun };
  'compare.cleanup': { params: Empty; result: CompareCleanupResult };
  /** ticket 726 / 627: read-only Jira and the chat's PR (Labs `integrations.jira-pr`). The token is never returned. */
  'jira.status': { params: Empty; result: JiraStatus };
  'jira.save': { params: { site: string; email: string; token?: string }; result: JiraStatus };
  'jira.clear': { params: Empty; result: JiraStatus };
  'jira.issue': { params: { key: string; projectId?: string | null }; result: JiraIssue };
  'jira.tag': { params: { sessionId: string; key: string }; result: ChatTicket };
  'jira.chat': { params: { sessionId: string }; result: ChatTicket | null };
  /** ticket 1247: Settings ▸ Phone ▸ Voice notes (the key goes in, only its masked hint comes back). */
  'voice.config': { params: Empty; result: VoiceConfig };
  'voice.save': { params: { engine?: VoiceEngine; key?: string; modelPath?: string | null }; result: VoiceConfig };
  'voice.clearKey': { params: Empty; result: VoiceConfig };
  'voice.test': { params: Empty; result: VoiceTestResult };
  /** ticket 1268: dictation in the message box uses the same Mac service as phone voice notes. */
  'voice.status': { params: Empty; result: VoiceStatus };
  'voice.transcribe': { params: VoiceTranscribeParams; result: VoiceTranscribeResult };
  'pr.status': { params: { sessionId: string }; result: PrInfo | null };
  'bgAgents.list': { params: Record<string, never>; result: BgAgentsResult };
  'bgAgents.stop': { params: { id: string }; result: BgAgentsResult };
  'bgAgents.peek': { params: { id: string }; result: BgPeekResult };
  'found.list': { params: { kick?: boolean }; result: FoundListResult };
  'found.scan': { params: Record<string, never>; result: FoundListResult };
  'found.ignore': { params: { path: string; scope?: 'folder' | 'parent' }; result: FoundListResult };
  'found.restore': { params: Record<string, never>; result: FoundListResult };
  'found.config': { params: Record<string, never>; result: FoundConfigSchema };
  'found.setConfig': { params: { roots?: string[]; excludes?: string[]; depth?: number; reset?: boolean }; result: FoundConfigSchema };
  /** ticket 708: Settings ▸ Chats ▸ Beta features and the rollback kit. */
  'labs.get': { params: Empty; result: LabsSnapshot };
  'labs.set': { params: LabsSetParams; result: LabsSnapshot };
  /** ticket 831: Settings ▸ Connections ▸ CLI access (the state, and Undo for a change a CLI made). */
  'mcp.state': { params: Empty; result: CliBridgeState };
  'mcp.undo': { params: { id: string }; result: CliBridgeState };
  /** ticket 1271: keep or dismiss a memory an agent suggested. */
  'mcp.memory.decide': { params: { id: string; decision: 'keep' | 'dismiss' }; result: CliBridgeState };
  'rollback.losses': { params: { since: number }; result: RollbackLosses };
  /** ticket 496: usage ledger state, daily rollup, feature event, reset and JSON export. */
  'usage.status': { params: Empty; result: UsageStatus };
  'smoke.last': { params: Empty; result: SmokeStatus };
  'usage.daily': { params: { days?: number }; result: UsageDailyRow[] };
  'usage.spend': { params: { sessionId?: string }; result: { dayUsd: number; monthUsd: number; chatUsd: number | null } };
  /** ticket 626: this chat and today from the ledger. A null dollar is not reported. */
  'usage.costBar': { params: { sessionId: string }; result: UsageCostBar };
  'signals.feature': { params: { id: SignalFeature }; result: { ok: true } };
  'signals.pending': { params: Record<string, never>; result: { on: boolean; doc: SignalsDoc | null } };
  /** ticket 1846: the incident record (what went wrong). A code is a short checked id, never text. */
  'incidents.list': { params: { projectId?: string; kind?: IncidentKind; since?: number; limit?: number }; result: { on: boolean; total: number; incidents: IncidentRow[] } };
  'incidents.record': { params: { kind: IncidentKind; code: string; sessionId?: string; projectId?: string }; result: { ok: true } };
  'usage.event': { params: { kind: 'open' | 'switch' | 'terminal' | 'search'; featureId: string; projectId?: string; sessionId?: string }; result: { ok: true } };
  /** ticket 747: read plan usage again now (one account or all), the stored readings, and chats' use of accounts. */
  'usage.recheck': { params: { accountId?: string; reason?: 'details' }; result: UsageRecheckRow[] };
  'usage.samples': { params: { accountId?: string; sinceMs?: number; limit?: number }; result: UsageSample[] };
  'usage.helpers': { params: { chatId: string }; result: UsageHelperRow[] };
  'usage.eaters': { params: { sinceMs: number; accountId?: string }; result: UsageEaters };
  'usage.reset': { params: Empty; result: { deleted: number } };
  'usage.export': { params: Empty; result: { path: string; rows: number; messagesPath?: string; messageRows?: number } };
  /** ticket 1595: the lasting per-reply record: totals, limit-reset history, health. */
  'usage.messages.totals': { params: UsageTotalsParams; result: UsageTotals };
  'usage.messages.activity': { params: UsageLedgerActivityParams; result: UsageLedgerActivity };
  'usage.resets': { params: UsageResetsParams; result: UsageResetRow[] };
  'usage.ledgerHealth': { params: Empty; result: UsageLedgerHealth };
  'usage.activity': { params: ActivityQuery; result: ActivityResult };
  'usage.macStatus': { params: Empty; result: MacActivityStatus };
  'schedule.list': { params: { sessionId?: string }; result: ScheduleListResult };
  'schedules.list': { params: Record<string, never>; result: SchedulesSnapshot };
  'schedules.save': { params: ScheduleDraft; result: ScheduleItem };
  'schedules.remove': { params: { id: string }; result: { ok: true } };
  'schedules.setPaused': { params: { id: string; paused: boolean }; result: ScheduleItem };
  'schedules.runNow': { params: { id: string }; result: { run: ScheduleRun } };
  'usage.activityExport': { params: ActivityExportParams; result: { path: string; rows: number } };
  /** ticket 732: the time ledger (same switch as the usage ledger): state, a range's summary, one chat's totals, reset and export. */
  'time.status': { params: Empty; result: TimeStatus };
  'time.summary': { params: { from: number; to: number }; result: TimeSummary };
  'time.insights': { params: { from: number; to: number }; result: TimeInsights };
  /** ticket 506 */
  'supervisor.wait': { params: { sessionId: string }; result: unknown };
  'supervisor.list': { params: Record<string, never>; result: SupervisorList };
  /** ticket 1604 */
  'running.list': { params: Record<string, never>; result: RunList };
  'running.resources': { params: Record<string, never>; result: RunResources };
  'running.stop': { params: { id: string }; result: { stopped: boolean } };
  'running.clear': { params: { id: string }; result: { cleared: boolean } };
  'usage.timeline': { params: { from: number; to: number }; result: UsageTimeline };
  'time.session': { params: { sessionId: string }; result: TimeSessionTotals };
  'time.reset': { params: Empty; result: { deleted: number } };
  'time.export': { params: { format: 'json' | 'csv' }; result: { path: string; rows: number } };
  /** ticket 62: stop one running task (subagent, background shell, monitor). */
  /** ticket 200: send a running foreground task (or every one) to the background. */
  'session.moveToBackground': { params: { sessionId: string; toolUseId?: string }; result: { moved: boolean } };
  'session.stopTask': { params: { sessionId: string; taskId: string }; result: void };
  /** ticket 399: the last lines of a running background job's output (the host finds and reads the file). */
  'session.jobTail': { params: { sessionId: string; taskId: string; full?: boolean }; result: { lines: string[]; reason?: 'no_file' | 'refused' | 'unreadable'; truncated?: boolean; cpu?: { pct: number; quietMs: number } } };
  'session.answerPermission': {
    params: { sessionId: string; permissionId: string; decision: PermissionDecision } & PermissionAnswerExtra;
    result: void;
  };
  'session.setModel': { params: { sessionId: string; model: string }; result: void };
  /** ticket 202: effort / fast mode / output style of a Claude chat; `null` clears one back to the CLI default. */
  'session.setChatOptions': { params: { sessionId: string; effort?: EffortId | null; fastMode?: boolean | null; outputStyle?: string | null; autoCompactWindow?: number | null }; result: Session };
  'session.chatOptionsInfo': { params: { sessionId: string }; result: { outputStyle?: string; availableOutputStyles: string[]; fastModeState?: 'off' | 'cooldown' | 'on'; fastModeDisabledReason?: string; summariseWaits?: 'phone' | 'task' | 'scheduled' } };
  'session.setMode': { params: { sessionId: string; mode: PermissionMode }; result: void };
  'session.rename': { params: { sessionId: string; title: string }; result: Session };
  /** Summarise one chat now. The host does not throw when the engine is off or fails. */
  'session.smartModels': { params: Record<string, never>; result: { reachable: boolean; models: Array<{ name: string; size?: number }> } };
  'session.smartSummarise': { params: { id: string }; result: { status: 'ok' | 'off' | 'failed' | 'capped' | 'busy' | 'empty'; session?: Session } };
  /** Stops the driver and hides the session (history is kept). */
  'session.archive': { params: { sessionId: string }; result: Session };
  /** Brings a stopped session back (ticket 46: "Try again" after Claude Code was installed or its path set). */
  'session.resume': { params: { sessionId: string }; result: Session };
  /** Settings ▸ Archive ▸ Restore: back in the sidebar (not live); its archived project comes back too. */
  'session.unarchive': { params: { sessionId: string }; result: Session };
  /** A new session that continues from this one's provider history. */
  'session.fork': { params: { sessionId: string }; result: Session };
  /** ticket 227: what Rewind to this prompt can do (dry run of the file restore); changes nothing. */
  'session.rewindPlan': { params: { sessionId: string; messageId: string }; result: RewindPlan };
  /** ticket 227: rewind to this prompt: files, conversation (a new chat forked there), or both. */
  'session.rewind': { params: { sessionId: string; messageId: string; mode: RewindMode }; result: RewindResult };
  /** ticket 625: what "Restore files to before this turn" would change (turn snapshots, any CLI). */
  'session.snapshotPlan': { params: { sessionId: string; messageId: string }; result: SnapshotPlan };
  'session.snapshotRestore': { params: { sessionId: string; messageId: string; paths: string[] }; result: SnapshotRestoreResult };
  'session.snapshotFileDiff': { params: { sessionId: string; messageId: string; path: string }; result: SnapshotFileDiff };
  'session.lineWhy': { params: { sessionId: string; messageId: string; path: string; side: 'new' | 'old'; line: number }; result: LineWhy };
  'session.snapshotUndo': { params: { sessionId: string; messageId: string; undoId: string }; result: SnapshotRestoreResult };
  'session.setPinned': { params: { sessionId: string; pinned: boolean }; result: Session };
  'session.commands': { params: { projectId?: string; sessionId?: string; kind?: Session['kind'] }; result: SlashCommand[] };
  'session.models': { params: { profileId?: string; sessionId?: string }; result: ModelInfo[] };
  'session.diff': { params: { sessionId: string; messageId: string }; result: FileDiff[] };
  /** Revert one file of a turn (or one hunk of it, by index) to its pre-turn content. */
  'session.revert': { params: { sessionId: string; messageId: string; path: string; hunk?: number; scope?: 'turn' | 'commit'; hunkHash?: string; nowHash?: string }; result: { path: string; reverted: 'file' | 'hunk'; undoToken?: string } };
  /** ticket 1166: put back what a revert replaced (only while the file still equals what the revert wrote). */
  'session.revertUndo': { params: { sessionId: string; undoToken: string }; result: { path: string } };
  /** ticket 1166: the files of one scope of the Changes view (`unavailable` says why a scope cannot be shown). */
  'session.changes': { params: SessionChangesParams; result: SessionChangesResult };
  'review.get': { params: { sessionId: string }; result: ReviewGetResult };
  'review.accept': { params: { sessionId: string; path: string; hunkHash?: string; on: boolean }; result: Record<string, never> };
  'review.comment': { params: ReviewCommentParams; result: ReviewComment };
  'review.sendComments': { params: { sessionId: string; ids: string[]; delivery?: 'queue' | 'now' }; result: { messageId: string } };
  'git.status': { params: { sessionId: string }; result: GitStatus };
  'git.commitPlan': { params: { sessionId: string }; result: CommitPlan };
  'git.commit': { params: GitCommitParams; result: { sha: string; branch: string } };
  'git.undoCommit': { params: { sessionId: string; sha: string }; result: Record<string, never> };
  'git.renameBranch': { params: { sessionId: string; name: string }; result: { branch: string } };
  'pr.plan': { params: { sessionId: string }; result: PrPlan };
  'pr.create': { params: PrCreateParams; result: PrInfo };
  'pr.checks': { params: { sessionId: string }; result: PrChecksResult | null };
  'pr.failureReport': { params: { sessionId: string }; result: { text: string; failing: number } };
  'pr.sendFailure': { params: { sessionId: string; confirmThird?: boolean }; result: { messageId: string } };
  'pr.rerunFailed': { params: { sessionId: string }; result: Record<string, never> };
  'pr.shipHold': { params: { sessionId: string; on: boolean }; result: Record<string, never> };
  /** MCP servers of a running Claude session (this one if it runs); sessionId null = none runs. */
  'mcp.status': { params: { sessionId?: string }; result: { sessionId: string | null; servers: McpServer[] } };
  /** ticket 1265: chats kept awake on purpose; with sessionId and on, turns one on or off first. */
  'power.chatAwake': { params: { sessionId?: string; on?: boolean }; result: { ids: string[] } };
  /** ticket 201: SDK reconnectMcpServer / toggleMcpServer on a running chat; the fresh list comes back. */
  'mcp.reconnect': { params: { sessionId: string; name: string }; result: { sessionId: string; servers: McpServer[] } };
  'mcp.toggle': { params: { sessionId: string; name: string; enabled: boolean }; result: { sessionId: string; servers: McpServer[] } };
  /** Ticket 203: read-only Connections page. */
  'connections.overview': { params: Record<string, never>; result: ConnectionsOverview };
  /** ticket 537: what fills a chat's context window (Claude: read from the running CLI; others say what they report). */
  'session.contextMap': { params: { sessionId: string }; result: ContextMap };
  /** Ticket 757: since the previous turn. Null when the Labs switch does not allow this chat. */
  'session.contextChanges': { params: { sessionId: string }; result: ContextChangesView | null };
  /** Ticket 757 slice 2: rule flags. Empty when the switch is off. */
  'session.contextReview': { params: ContextReviewParams; result: ContextReviewResult };
  /** ticket 239: what the CLI loaded for a chat (memory files, hooks, skills, agents, commands). */
  'session.cliLoaded': { params: { sessionId: string }; result: CliLoaded };
  /** Full-text search over message text in listed sessions (⌘K). */
  'prompt.history': { params: { projectId: string; limit?: number }; result: string[] };
  'session.search': { params: { query: string; limit?: number; sessionId?: string; projectId?: string; agent?: string; accountId?: string; since?: number; until?: number; hasFiles?: boolean; needsYou?: boolean; perChat?: boolean; projectIds?: string[] }; result: SessionSearchHit[] };
  /** ticket 2004: occurrences per stored message of one chat, oldest first (⌘F). */
  'session.find': { params: { sessionId: string; query: string }; result: Array<{ messageId: string; ts: number; n: number }> };
  'output.list': { params: { projectId?: string; query?: string }; result: OutputFile[] };
  'output.preview': { params: { id: string }; result: OutputPreview };
  'output.reveal': { params: { id: string }; result: { ok: boolean; path?: string } };
  'output.open': { params: { id: string }; result: { ok: boolean } };
  'output.continue': { params: { id: string }; result: { projectId: string; text: string; name: string } };
  'search.status': { params: Record<string, never>; result: SearchIndexStatus };
  'search.setEnabled': { params: { enabled: boolean }; result: SearchIndexStatus };
  'search.rebuild': { params: Record<string, never>; result: SearchIndexStatus };
  /** One directory level (`dir` relative to the project root, '' = root). */
  /** `root` is the project's path (from project.list); `dir` is relative to it. One level. */
  /** `depth` > 1 (the Files filter) returns every entry that deep as one flat list, paths relative to the root. */
  'files.tree': { params: { root: string; dir?: string; depth?: number }; result: FileList };
  /** The Files filter's one-shot listing (wire: files.tree at `depth`); `truncated` = the host hit its entry cap. */
  /** Ticket 1783: `git status` per file; `known: false` = not a repository or unreadable (show nothing). */
  'files.gitStatus': { params: { root: string }; result: { known: boolean; files: Record<string, GitFileState>; truncated?: boolean } };
  /** Ticket 1788: a HEIC / TIFF picture as a PNG (the host's `sips`); one plain reason when it cannot. */
  'files.convertImage': { params: { root: string; path: string }; result: { ok: true; dataUrl: string } | { ok: false; reason: 'unsupported' | 'unavailable' | 'too-large' | 'timeout' | 'failed' | 'not-found' } };
  'files.scan': { params: { root: string; depth: number }; result: { entries: FileNode[]; truncated: boolean; limit?: 'entries' | 'time' } };
  'files.read': { params: { root: string; path: string; maxBytes?: number }; result: FileContent };
  /** Refcounted per root on the host: `on: false` releases this view's hold. */
  'files.watch': { params: { root: string; on: boolean; owner?: string }; result: FilesWatchState | void };
  /** ticket 512: the folders this view has open (project-relative); the host watches the root level plus these, under a budget. */
  'files.watchDirs': { params: { root: string; owner: string; dirs: string[] }; result: FilesWatchState };
  'attention.list': { params: Empty; result: AttentionItem[] };
  /** ticket 522: the lessons ledger (Labs ▸ Lessons). */
  'lesson.search': { params: LessonSearchParams; result: Lesson[] };
  'lesson.add': { params: LessonAddParams; result: Lesson };
  'lesson.update': { params: { id: string; title?: string; symptom?: string; fix?: string; evidence?: LessonEvidence[]; tags?: string[] }; result: Lesson };
  'lesson.setStatus': { params: { id: string; status: Lesson['status']; byId?: string }; result: Lesson };
  'lesson.check': { params: LessonCheckParams; result: LessonConflict[] };
  'lesson.context': { params: LessonContextParams; result: LessonContextResult };
  /** ticket 698: snoozed chats (a time, or until the chat replies), kept by the host. */
  /** ticket 729 */
  'orchestration.board': { params: { mainId: string }; result: OrchBoard };
  'orchestration.delegate': { params: OrchDelegateParams; result: OrchDelegateResult };
  'orchestration.stop': { params: { childId: string }; result: { ok: true } };
  'orchestration.collect': { params: { childId: string }; result: OrchRow };
  'orchestration.bringIn': { params: { childId: string; asUncommitted?: boolean }; result: OrchBringIn };
  'orchestration.note': { params: { childId: string; text: string }; result: { ok: true } };
  'orchestration.stopAll': { params: { mainId: string }; result: { ok: true } };
  'orchestration.rerun': { params: { childId: string; confirmQuota?: boolean; allowMetered?: boolean }; result: OrchDelegateResult };
  'orchestration.setLead': { params: { mainId: string; on: boolean }; result: { on: boolean } };
  'orchestration.waiting': { params: Empty; result: OrchWaiting };
  /** ticket 1587: the work list (Labs `master.chat`). The shapes are the protocol's own. */
  'work.list': { params: MethodParams<'work.list'>; result: WorkRow[] };
  'work.counts': { params: MethodParams<'work.counts'>; result: WorkCounts };
  'work.countsByProject': { params: Empty; result: WorkCountsRow[] };
  'work.create': { params: MethodParams<'work.create'>; result: WorkRow };
  'work.update': { params: MethodParams<'work.update'>; result: WorkRow };
  'work.updates': { params: MethodParams<'work.updates'>; result: WorkUpdates };
  /** Tickets 1591 and 1608: the asks list, the decisions note and the fresh start of a coordinator chat. */
  'asks.list': { params: MethodParams<'asks.list'>; result: AsksList };
  'asks.update': { params: MethodParams<'asks.update'>; result: { row: AskRow; before: AskRow } };
  'decisions.list': { params: MethodParams<'decisions.list'>; result: { project: DecisionRow[]; all: DecisionRow[]; projectName: string | null } };
  'decisions.remove': { params: MethodParams<'decisions.remove'>; result: { removed: DecisionRow | null } };
  'master.fresh': { params: MethodParams<'master.fresh'>; result: { started: boolean; reason?: 'share' | 'idle' | 'manual'; why?: 'off' | 'agent' | 'turn' | 'question' | 'below' } };
  'orchestration.links': { params: Empty; result: OrchLinks };
  /** Ticket 800: one Continue at the reset. Not saved. */
  'limitResume.list': { params: Empty; result: LimitResume[] };
  'limitResume.arm': { params: { sessionId: string; at: number }; result: LimitResume };
  'limitResume.clear': { params: { sessionId: string }; result: { ok: true } };
  'passingRetry.list': { params: Empty; result: Array<{ sessionId: string; at: number }> };
  'passingRetry.cancel': { params: { sessionId: string }; result: { ok: true } };
  /** Ticket 1113: the update centre's agent rows. */
  'agentUpdates.get': { params: { fresh?: boolean }; result: AgentUpdatesState };
  'agentUpdates.run': { params: { ids?: string[] }; result: AgentUpdatesState };
  'agentUpdates.undo': { params: { id: string }; result: AgentUpdatesState };
  'agentUpdates.inventory': { params: Empty; result: AgentInventoryRow[] };
  'acpAgents.list': { params: Empty; result: AcpAgentRow[] };
  'acpAgents.catalog': { params: Empty; result: AcpCatalogRow[] };
  'acpAgents.add': { params: { catalogId?: string; name?: string; command?: string; args?: string; env?: string; homeEnv?: string }; result: AcpAgentRow };
  'acpAgents.remove': { params: { id: string }; result: { ok: true } };
  'snooze.list': { params: Empty; result: Snooze[] };
  /** ticket 1587 slice 2: the project's master chat. `get` never creates; `ensure` is the first send. */
  'master.get': { params: { projectId: string | null }; result: { sessionId: string | null } };
  'master.rename': { params: { sessionId: string; name: string | null }; result: Session };
  'master.list': { params: Empty; result: Array<{ projectId: string | null; sessionId: string }> };
  'master.ensure': { params: { projectId: string | null; kind?: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'acp'; profileId?: string; model?: string; permissionMode?: PermissionMode; chatOptions?: ChatOptions; meteredConsent?: boolean; asPicked?: boolean }; result: { sessionId: string; created: boolean; session: Session; project?: Project } };
  /** ticket 1399: programs the chats started on their own. */
  'chatAgents.list': { params: Empty; result: ChatAgentProc[] };
  'chatAgents.stop': { params: { sessionId: string; pid: number }; result: { stopped: boolean } };
  'chatAgents.readLog': { params: { sessionId: string; pid: number }; result: { found: boolean; text: string; bytes: number; cut: boolean } };
  'snooze.set': { params: { sessionId: string; wakeAt: number | null }; result: Snooze[] };
  'snooze.wake': { params: { sessionId: string; quiet?: boolean }; result: { ok: true } };
  /** ticket 516: comments on Browser pages (Labs Annotate), kept per page address by the host. */
  'annotate.list': { params: { projectId: string; pageKey?: string }; result: Annotation[] };
  'annotate.add': { params: { projectId: string; url: string; title: string; kind: AnnotationKind; note: string; target: AnnotationTarget }; result: Annotation };
  'annotate.resolve': { params: { id: string; resolved: boolean }; result: Annotation };
  'annotate.remove': { params: { id: string }; result: { ok: true } };
  'attention.dismiss': { params: { sessionId: string }; result: void };
  'attention.seen': { params: { sessionId: string }; result: void };
  'attention.markUnread': { params: { sessionId: string }; result: void };
  'window.list': { params: Empty; result: Window[] };
  /** ticket 7: popped-out views (none = every view is at home in its project window). */
  'view.list': { params: Empty; result: View[] };
  'profile.list': { params: Empty; result: Profile[] };
  /** Sets (null clears) one env var; returns the profile with every value masked. */
  'profile.setEnv': { params: { profileId: string; name: string; value: string | null }; result: Profile };
  /** Ticket 770: copy GEMINI_API_KEY from the login shell. The value is never returned. */
  'gemini.adoptShellKey': { params: { id: string }; result: { saved: boolean } };
  /** ticket 68 Accounts (a profile with a kind). Secret config fields come back masked. */
  'account.create': { params: { kind: AccountKind; label: string; config?: Partial<AccountConfig>; sharing?: 'share' | 'clean' | 'selected' }; result: Profile };
  /** `config`: a value sets a field, null clears it, absent keeps it. */
  'account.update': { params: { id: string; label?: string; config?: Record<string, string | null> }; result: Profile };
  'account.delete': { params: { id: string }; result: void };
  'account.status': { params: { id: string; patient?: boolean }; result: AccountStatus };
  /** ticket 274: the persisted last check of every account. */
  'terminal.close': { params: { terminalId: string }; result: void };
  'account.lastStatus': { params: Empty; result: AccountStatus[] };
  /** ticket 274: Diagnose (no secrets). */
  'account.diagnose': { params: { id: string }; result: AccountDiagnosis };
  /** ticket 289: one Repair from a Diagnose finding; asks nothing itself (the window asks first). */
  'account.repair': { params: { id: string; repair: string }; result: AccountDiagnosis };
  'account.info': { params: { id: string }; result: AccountInfo };
  'account.setNote': { params: { id: string; note: string }; result: { ok: true } };
  'account.validateFolder': { params: { provider: 'claude' | 'gemini'; path: string; selfId?: string }; result: FolderValidation };
  /** ticket 1340: Claude sign-ins already on this Mac (names only) and the checks for a typed Keychain slot folder. */
  'account.claudeSignIns': { params: Record<string, never>; result: ClaudeSignInCandidate[] };
  'account.validateSlot': { params: { path: string; selfId?: string }; result: FolderValidation };
  'account.sharing': { params: { id: string }; result: AccountSharing };
  'account.setSharing': { params: { id: string; mode: 'share' | 'clean' | 'selected'; selected?: string[] }; result: AccountSharing };
  'account.relinkShare': { params: { id: string; item: string; replace?: boolean }; result: AccountSharing };
  'account.revealFolder': { params: { id: string }; result: { ok: true } };
  'account.folderState': { params: { id: string }; result: AccountFolderState };
  'account.retiredFolders': { params: Record<string, never>; result: RetiredFolder[] };
  'account.revealRetired': { params: { path: string }; result: { ok: true } };
  'account.deleteFolder': { params: { path: string; confirmName: string; iMadeIt?: boolean }; result: { ok: true } };
  'account.dismissFolder': { params: { path: string }; result: { ok: true } };
  'account.consent': { params: { id: string; projectId: string }; result: Profile };
  'account.usage': { params: Record<string, never>; result: AccountUsage[] };
  'account.details': { params: Record<string, never>; result: Array<{ accountId: string; details: AccountDetails }> };
  'account.models': { params: { id: string; refresh?: boolean }; result: { models: ModelInfo[]; source: 'cli' | 'configured' | 'acp' | 'cache' | 'none'; detail?: string; modes?: string[]; at?: number; stale?: boolean; refreshing?: boolean } };
  /** ticket 1371: a loopback Ollama's installed chat models, offered while no Ollama account exists (empty when off or nothing answers). */
  'account.localOffer': { params: Record<string, never>; result: { models: ModelInfo[]; baseUrl?: string } };
  'account.checkEndpoint': {
    params: { id?: string; baseUrl?: string; authToken?: string; authHeader?: string };
    result: { ok: boolean; url: string; status?: number; models: string[]; detail: string };
  };
  'account.checkGateway': { params: { url: string }; result: { ok: boolean; url: string; status?: number; detail: string } };
  /** "Continue with another account…": the chat moves to this account (user choice only). */
  'session.setAccount': { params: { sessionId: string; profileId: string; meteredConsent?: boolean }; result: Session };
  'host.version': { params: Empty; result: { version: string } };
  /** Where saved keys live: `keychain` on macOS once the app has unlocked the host. */
  'secrets.status': { params: Empty; result: SecretsStatus };
  /** ticket 114 (temporary): Pick projects from Yantra; see yantra-import/. */
  /** ticket 623: what the app would change in another CLI's own file (nothing written), the user's answer, the list, Undo. */
  'otherFiles.ask': { params: { projectId: string }; result: { asks: OtherFileAsk[] } };
  'otherFiles.decide': { params: { projectId: string; cli: 'claude' | 'gemini'; choice: 'once' | 'always' | 'never'; kind?: 'trust' | 'claude-md-import' }; result: { outcome: 'trusted' | 'already' | 'skipped' | 'error' } };
  'otherFiles.list': { params: Empty; result: { entries: OtherFileChange[] } };
  'otherFiles.undo': { params: { id: string }; result: { entries: OtherFileChange[] } };
  'trust.rules': { params: Empty; result: { rules: Array<{ projectId: string; projectName: string; rule: string }> } };
  'trust.removeRule': { params: { projectId: string; rule: string }; result: { removed: boolean } };
  'approvals.focus': { params: { windowId: string; focused: boolean; sessionId: string | null }; result: { ok: true } };
  'approvals.log': { params: Empty; result: { entries: ApprovalEntry[]; alwaysAsk: string[] } };
  'approvals.alwaysAsk': { params: { ruleId: string; on: boolean }; result: { alwaysAsk: string[] } };
  /** ticket 739: the answer to "Stop asking for <kind> in this project?". */
  'approvals.bypassOffer': { params: { sessionId: string; messageId: string; accept: boolean }; result: { ok: boolean } };
  /** ticket 916: what Bypass ran without asking (Diagnostics ▸ What Bypass did). */
  'approvals.bypassLog': { params: Empty; result: { entries: BypassNoticeLogEntry[] } };
  'permissions.macos': { params: Empty; result: { platform: string; fullDisk: 'granted' | 'denied' | 'unknown' } };
  'permissions.openPane': { params: { pane: 'fullDisk' | 'files' | 'notifications' | 'privacy' }; result: { ok: true } };
  'yantra.detect': { params: Empty; result: { found: boolean } };
  'yantra.projects': { params: Empty; result: { found: boolean; projects: YantraProject[] } };
  'yantra.add': { params: { paths: string[] }; result: { added: Project[]; already: Project[]; skipped: Array<{ path: string; reason: string }> } };
  /** Ticket 625. */
  'branch.badges': { params: { ids: string[] }; result: { badges: Array<{ sessionId: string; branch: string; worktree: boolean; dirty: boolean; ahead: number | null; behind: number | null; copy: boolean; folder?: string }> } };
  'worktree.setupGet': { params: { projectId: string }; result: { command: string } };
  'worktree.setupSet': { params: { projectId: string; command: string }; result: { command: string } };
  'worktree.preview': { params: { id: string }; result: { sessionId: string; branch: string; path: string; dirtyLines: string[]; unpushed: string[]; unpushedNote: string; working: boolean } };
  'worktree.remove': { params: { id: string }; result: { undoId: string; branch: string } };
  'worktree.undo': { params: { undoId: string }; result: { restored: boolean } };
  'worktree.conflicts': { params: { id: string }; result: { files: { path: string; markers: number }[]; prompt: string } };
  'worktree.copies': { params: Empty; result: { keepDays?: number; copies: { sessionId: string; title: string; branch: string; idle: boolean; bytes: number; paths: string[]; totalBytes?: number; usedAt?: number; sizePartial?: boolean }[] } };
  'worktree.reclaim': { params: { id: string; paths: string[] }; result: { freed: number } };
  'worktree.includeGet': { params: { projectId: string }; result: { text: string; saved: boolean; patterns: string[] } };
  'worktree.includeSet': { params: { projectId: string; text: string }; result: { text: string; patterns: string[] } };
  'worktree.bringIn': { params: { id: string; asUncommitted?: boolean }; result: { ok: true; branch: string; files: string[]; alreadyIn: boolean; copyRemoved: boolean; message: string; uncommitted?: boolean } | { ok: false; reason: 'conflict' | 'dirty' | 'protected' | 'working' | 'nowork' | 'busy' | 'failed'; files: string[]; message: string; offerUncommitted?: boolean } };
  'worktree.choiceGet': { params: { projectId: string }; result: { mode: 'copy' | 'folder' } };
  'worktree.choiceSet': { params: { projectId: string; mode: 'copy' | 'folder' }; result: { mode: 'copy' | 'folder' } };
  'worktree.keepSet': { params: { days: number }; result: { days: number } };
  'toolbox.status': { params: { chatId?: string }; result: ToolboxStatus };
  'toolbox.scan': { params: Record<string, never>; result: ToolboxStatus };
  'toolbox.import': { params: { keys: string[] }; result: ToolboxStatus };
  'toolbox.add': { params: { kind: 'server' | 'skill' | 'command'; name: string; about?: string; scope: 'user' | 'project'; projectId?: string; command?: string; args?: string[]; env?: Record<string, string>; url?: string; body?: string; text?: string; store?: boolean }; result: ToolboxStatus };
  'toolbox.set': { params: { id: string; enabled?: boolean; agent?: string; on?: boolean; all?: boolean; chatId?: string; chatOff?: boolean }; result: ToolboxStatus };
  'toolbox.remove': { params: { id: string }; result: ToolboxStatus };
  'toolbox.probe': { params: { id: string }; result: ToolboxStatus };
  'toolbox.trust': { params: { id: string }; result: ToolboxStatus };
  'toolbox.trustImported': { params: Record<string, never>; result: ToolboxStatus };
  'toolbox.secretDecide': { params: { id: string; decision: 'chat' | 'always' | 'never' }; result: ToolboxStatus };
  'toolbox.preview': { params: { scope: 'user' | 'project'; projectId?: string; agent: string }; result: ToolboxPreview };
  'toolbox.apply': { params: { scope: 'user' | 'project'; projectId?: string; agent: string }; result: ToolboxStatus };
  'toolbox.bridge': { params: { caller?: string; callerToken?: string }; result: { control: boolean; tools: Array<{ name: string; title: string; description: string; readOnly: boolean; args: 'skill' | 'any' }> } };
  /** Notes the app keeps and gives to every agent. */
  'memory.page': { params: { scope: 'you' | 'project'; projectId?: string; query?: string }; result: AppMemoryPage };
  'memory.save': { params: { text: string; scope: 'you' | 'project'; projectId?: string; sessionId?: string; messageId?: string; title?: string; agent?: string; kind?: 'note' | 'decision'; origin?: 'remember' | 'suggestion' | 'import' | 'manual' }; result: AppMemoryItem };
  'memory.update': { params: { id: string; text?: string; agents?: AppMemoryItem['agents']; kind?: 'note' | 'decision' }; result: AppMemoryItem };
  'memory.remove': { params: { id: string }; result: { ok: true } };
  'memory.setEnabled': { params: { id: string; enabled: boolean }; result: AppMemoryItem };
  'memory.given': { params: { sessionId: string }; result: AppMemoryGiven | null };
  'memory.pending': { params: { sessionId: string }; result: { suggestions: AppMemorySuggestion[] } };
  'memory.decide': { params: { sessionId: string; accept: string[]; reject: string[]; scope?: 'you' | 'project' }; result: { suggestions: AppMemorySuggestion[] } };
  'memory.importCopy': { params: { id: string; scope: 'you' | 'project'; projectId?: string }; result: AppMemoryItem };
}

export type SessionEvent =
  | { sessionId: string; type: 'message'; message: Message }
  | { sessionId: string; type: 'delta'; messageId: string; kind: 'text' | 'thinking'; text: string }
  | { sessionId: string; type: 'permission'; permission: Permission }
  | { sessionId: string; type: 'status'; status: Session['status']; /** The stop reason when status is error (schemas events.ts). */ error?: string | undefined; /** Ticket 1750: a stop the driver named. */ stop?: Session['lastStop'] | undefined }
  | { sessionId: string; type: 'session'; session: Session }
  /** ticket 63: a queued message was withdrawn before Claude saw it. */
  | { sessionId: string; type: 'message_removed'; messageId: string }
  /** ticket 63: the chat's phone access (Remote Control) changed. */
  | { sessionId: string; type: 'phone'; phone: PhoneState }
  /** ticket 232: the chat's CLI process started (live) or ended; `why` names a stop the host chose (idle, over the cap, …). */
  | { sessionId: string; type: 'live'; live: boolean; why?: string | undefined }
  /** ticket 62: transient (retrying, compacting); `none` clears it. */
  | { sessionId: string; type: 'activity'; activity: Activity }
  /** ticket 1886: the CLI says the turn is still going (a long tool's heartbeat); nothing to draw. */
  | { sessionId: string; type: 'alive' }
  /** ticket 404: tokens the CLI has reported so far for the running turn (absent key = not reported). */
  | { sessionId: string; type: 'turn_usage'; usage: LiveUsage }
  /** ticket 401: the CLI's predicted next messages (Labs: Next-step chips); empty clears. */
  | { sessionId: string; type: 'next_steps'; suggestions: string[] };

export interface EventMap {
  'session.event': SessionEvent;
  'chats.rewritten': Record<string, never>;
  'terminal.data': { terminalId: string; offset: number; data: string };
  'terminal.exit': { terminalId: string; exitCode: number | null; signal?: number; closed?: true };
  'terminal.resized': { terminalId: string; cols: number; rows: number };
  'terminal.claudeSession': { terminalId: string; providerSessionId: string };
  'attention.changed': { items: AttentionItem[] };
  'snooze.changed': { items: Snooze[] };
  'work.changed': { itemIds: string[]; at: number };
  'chatAgents.changed': { items: ChatAgentProc[] };
  'limitResume.changed': { items: LimitResume[] };
  'passingRetry.changed': { items: Array<{ sessionId: string; at: number }> };
  /** Ticket 1382: after a launch, the chats that carried on by themselves. */
  'restart.carriedOn': { sessionIds: string[]; at: number };
  /** ticket 1765: the list of chats the restart cut off changed; read `restart.cutOff` again. */
  'restart.cutOffChanged': { at: number };
  'agentUpdates.changed': { state: AgentUpdatesState };
  /** ticket 1166: a chat's pull request or its checks changed; read this, never poll. */
  pr: PrEvent;
  /** Ticket 521: a warning kept repeating. */
  'health.notice': HealthNotice;
  'disk.low': { level: 'low' | 'very-low'; freeBytes: number; appBytes: number | null; parts: Array<{ label: string; bytes: number }> };
  /** ticket 1933 */
  'usage.archiveFull': { line: string; capBytes: number };
  /** ticket 1446: memory is critical and another agent is starting. */
  'memory.low': { agents: number; maxLive: number };
  /** ticket 729 */
  'orchestration.changed': { mainId: string };
  'lessons.changed': { lesson: Lesson };
  'project.changed': { project: Project };
  'project.removed': { id: string };
  /** No projectId on the wire: match `root` against the project's path. `error` comes with empty `changes`. */
  'files.changed': { root: string; changes: FsChange[]; error?: string; fallback?: 'budget' | 'emfile' };
  'window.changed': { window: Window };
  /** ticket 7: a view popped out (`removed: false`) or docked back (`removed: true`). */
  'view.changed': { view: View; removed: boolean };
  'secrets.changed': SecretsStatus;
  'account.usage': AccountUsage;
  'safety.changed': SafetyPrefsSnapshot;
  'modelPicks.changed': ModelPicks;
  'labs.changed': LabsSnapshot;
  /** ticket 1747: host settings changed; `by` = a chat made the change (the window shows a line with Undo). */
  'settings.changed': { keys: string[]; settings: HostSettings; by?: { chatId: string; changeId: string } };
  'profiles.changed': { profiles: Profile[] };
  'supervisor.flag': SupervisorFlag;
  'supervisor.stuck': SupervisorStuck;
  'ui.chatAttach': { projectId: string; sessionId: string; paths: string[] };
  /** Ticket 1791: a chat asked to fold or unfold the sidebar's project rows (all, or the named ones). */
  'ui.sidebarProjectsFold': { open: boolean; projectIds?: string[] };
  'outputs.changed': { at: number };
  'running.changed': { at: number };
  'running.flag': { id: string; name: string; sessionId: string | null; projectId: string | null; flag: RunFlag };
  'context.changed': ContextChanged;
  /** ticket 624: a phone paired, connected, left or was removed; Settings ▸ Phone changed. */
  'phone.changed': PhoneRemoteStatus;
}

export interface CallOptions { timeoutMs?: number }

export interface HostClient {
  /** `options.timeoutMs` overrides the default wait (a long dictation takes a while to turn into text). */
  call<M extends keyof RpcMap>(method: M, params: RpcMap[M]['params'], options?: CallOptions): Promise<RpcMap[M]['result']>;
  on<E extends keyof EventMap>(event: E, handler: (payload: EventMap[E]) => void): () => void;
  onStatus(handler: (s: ConnectionStatus) => void): () => void;
  close(): void;
}

/** ticket 64: a deny's reason, AskUserQuestion answers (keyed by question text), or a plan approval's mode switch. */
export interface PermissionAnswerExtra {
  message?: string | undefined;
  answers?: Record<string, string | string[]> | undefined;
  mode?: PermissionMode | undefined;
  /** ticket 234: the reply to an MCP elicitation (accept with fields / decline / cancel). */
  elicitation?: WireElicitationAnswer | undefined;
  /** ticket 1757: answered from the sidebar's action line (the approvals log says "from sidebar"). */
  via?: 'sidebar' | undefined;
}
