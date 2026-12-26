import { z } from 'zod';
import { SIDE_QUESTION } from '../config-side-question.js';
import { DRAFT_EDIT, OBSERVABILITY, SEND_LATENCY, PERMISSION_ANSWER, PROMPT_HISTORY, SEARCH, SHELL_MODE, TERMINAL, USAGE_LEDGER, USAGE_SAMPLES } from '../config.js';
import { OUTPUT_KINDS } from '../config-search.js';
import { ActivityExportParams, ActivityQuery, ActivityResult, MacActivityStatus, DiagnosticsInfo, MetricsWeek, SmokeStatus, UsageCostBar, UsageDailyRow, UsageEaters, UsageHelperRow, UsageStatus } from '../observability.js';
import { INCIDENTS } from '../config-incidents.js';
import { DB_SAFETY } from '../config-db-safety.js';
import { SupervisorList } from '../supervisor.js';
import { RunList, RunResources } from '../run-watch.js';
import { FRECENCY } from '../config-frecency.js';
import { UsageTimeline, UsageTimelineParams } from '../usage-timeline.js';
import { SIGNAL_FEATURES } from '../config-signals.js';
import { SIGNALS_DOC } from '../signals.js';
import { ReleaseEventKind, TimeInsights, TimeSessionTotals, TimeStatus, TimeSummary, TimeSummaryParams } from '../time-ledger.js';
import {
  RunningProcesses, ReleaseResult, RunningVersion, HostInfo,
  Attention, Bounds, ClaudeCheck, ClaudeDefaults, CursorCheck, CodexCheck, CodexSafety, KimiCheck, OpenCodeCheck, DshCheck, PhoneState, PhoneFolder, PhonePairing, PhoneRemoteStatus, PhoneAlerts, PhoneAlertKinds, PhoneFcmAlerts, PhoneFcmSubscription, PhoneUsage, PhonePushChannel, TerminalChat, McpServer, ConnectionsOverview, ContextMap, CliLoaded, HostSettings, WorkingRulesState, LayeredDefaultsState, ChatRules, FileDiff, FileEntry, ModelInfo, ChatOptions, EffortId, SlashCommand, Id, ProjectId, Message, PanelLayout, Permission, PermissionDecision, ElicitationAnswer, PermissionMode, GeminiCheck, GrokCheck,
  IntelPreview, IntelRemoveResult, Account, AccountConfig, AccountFolderState, AccountSharing, FolderValidation, ClaudeSignInCandidate, AccountInfo, RetiredFolder, AccountDetails, AccountDiagnosis, AccountKind, AccountLabel, AccountStatus, AccountUsage, UsageSample, UsageRecheckRow, Profile, Project, Role, SecretsStatus, Session, ShellEnvStatus, SessionKind, TerminalLaunch, Timestamp, UserInput, AppWindow, View, ViewSpec, WindowKind,
} from './entities.js';
import { yantraImportMethods } from './yantra-import.js';
import { trustMethods } from './trust.js';
import { voiceMethods } from './voice.js';
import { phoneAttachMethods } from './phone-attach.js';
import { phoneOutputMethods } from './phone-output.js';
import { toolboxMethods } from './toolbox.js';
import { memoryMethods } from './app-memory.js';
import { scheduleMethods } from './schedules.js';
import { workMethods } from './work.js';
import { masterMethods } from './master.js';
import { asksMethods } from './asks.js';
import { KeepAwakeWorkSchema } from './events.js';
import { ProjectCardsResult } from './project-card.js';
import { SyncCheckResult } from './sync-check.js';
import { SharedPreview, SharedScopeParams, SharedScopeView, SharedCliId } from './shared-instructions.js';
import { OrchBoard, OrchBringIn, OrchDelegateParams, OrchDelegateResult, OrchLinks, OrchRow, OrchWaiting } from './orchestration.js';
import { FoundConfigSchema, FoundListResult } from './found-folder.js';
import { BgAgentsResult, BgPeekResult } from './bg-agents.js';
import { CompareCleanupResult, CompareListResult, CompareRun, CompareStartParams } from './compare.js';
import { ChatTicket, JiraIssue, JiraStatus, PrInfo } from './jira-links.js';
import { CommitPlan, GitCommitParams, GitStatus, PrChecksResult, PrCreateParams, PrPlan, ReviewCommentParams, ReviewComment, ReviewGetResult, SessionChangesParams, SessionChangesResult } from './review.js';
import { ModelPicks, ModelPicksImport, ModelPicksSetMark, ModelPicksSetStar } from './model-picks.js';
import { SafetyPrefsLegacy, SafetyPrefsPatch, SafetyPrefsSnapshot } from './safety.js';
import { CliBridgeCallParams, CliBridgeCallResult, CliBridgeState, CliBridgeUndoParams, MemoryDecideParams } from './cli-bridge.js';
import { LabsSetParams, LabsSnapshot, RollbackLosses, RollbackLossesParams } from './labs.js';
import { Snooze, SnoozeSetParams } from './snooze.js';
import { ChatAgentProc } from './chat-agents.js';
import { LimitResume, LimitResumeArmParams } from './limit-resume.js';
import { AgentUpdatesGetParams, AgentUpdatesRunParams, AgentUpdatesState, AgentUpdatesUndoParams } from './agent-updates.js';
import { AcpAgentRow, AcpAgentsAddParams, AcpAgentsRemoveParams, AcpCatalogRow, AgentInventoryRow } from './acp-agents.js';
import { ChatTimeline, HealthSummary, HealthSummaryParams } from './health.js';
import { Annotation, AnnotateAddParams, AnnotateListParams, AnnotateRemoveParams, AnnotateResolveParams } from './annotation.js';
import { Lesson, LessonAddParams, LessonCheckParams, LessonConflict, LessonContextParams, LessonContextResult, LessonSearchParams, LessonSetStatusParams, LessonUpdateParams } from './lessons.js';
import { OutsideChat, OutsideCli, OutsideList, OutsidePreview, OutsideRef } from './outside.js';
import { RecallCounts, RecallFolder, RecallFoldersParams, RecallHit, RecallRead, RecallReadParams, RecallRecentParams, RecallSearchParams, RecallStatus } from './recall.js';
import { ChatRecap, ChatResult, ChatResultParams, ChatResultsParams, ChatSuggestion, MergedChat, SuggestParams } from './recap.js';
import { BrowserDriveResultParams } from '../browser-drive.js';
import { ContextAppendParams, ContextEntry, ContextReadParams, ContextRecord, ContextUpdateParams, ForkLinks, ForkPack } from './context.js';
import { ContextChangesView } from './context-changes.js';
import { ContextReviewParams, ContextReviewResult } from './context-review.js';
import { ContextLayers, ContextLayersParams } from './context-layers.js';
import { WORKTREE_TASK } from '../config-worktree.js';
import { UsageLedgerActivity, UsageLedgerActivityParams, UsageLedgerHealth, UsageResetRow, UsageResetsParams, UsageTotals, UsageTotalsParams } from './usage-ledger.js';

/** One `session.search` hit: a message whose text matched, with a one-line snippet around the first match. */
/** IDX-1846: one incident row (ids, times and a short code only). */
export const IncidentRow = z.object({
  id: z.number().int(), kind: z.enum(INCIDENTS.kinds), code: z.string(), count: z.number().int(),
  firstTs: z.number(), lastTs: z.number(), appVersion: z.string().nullable(),
  sessionId: z.string().nullable(), projectId: z.string().nullable(),
});
export type IncidentRow = z.infer<typeof IncidentRow>;

export const SessionSearchHit = z.object({
  sessionId: Id,
  projectId: ProjectId,
  messageId: Id,
  role: Role,
  ts: Timestamp,
  snippet: z.string(),
  /** Where the match sits inside `snippet` (for highlighting). */
  matchStart: z.number().int().nonnegative(),
  matchLength: z.number().int().positive(),
  /** IDX-700: every match inside `snippet` as [start, length] (the index highlights all of them). */
  matches: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().positive()])).default([]),
  /** IDX-700: the CLI of the chat (the ⌘K row shows its mark). */
  cli: z.enum(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'acp', 'shell', 'antigravity']).default('claude'),
  /** IDX-716: the hit is in a chat started elsewhere (not an IDX chat): `sessionId` / `messageId` are index keys, open it through `outside.*`. */
  outside: z.object({ cli: OutsideCli, nativeId: Id, title: z.string() }).optional(),
  /** The message before the match, one line. Absent when there is none. */
  before: z.string().optional(),
  /** The message after the match, one line. Absent when there is none. */
  after: z.string().optional(),
  /** Where the hit came from. Absent means a chat message. */
  source: z.enum(['chat', 'memory', 'output']).optional(),
  outputId: Id.optional(),
  memoryId: Id.optional(),
  /** ticket 1933: no message had every word; this one has most of them. */
  close: z.boolean().optional(),
  /** A title when the chat itself is not loaded (a past chat, a memory note, a file). */
  title: z.string().optional(),
  /** A past chat that is not held here. Open it read-only at `seq`. */
  past: z.object({ id: Id, seq: z.number().int().nonnegative(), /** ticket 1946: the chat's folder and when it was last used; only with `perChat`. */ folder: z.string().optional(), usedAt: Timestamp.optional() }).optional(),
});
export type SessionSearchHit = z.output<typeof SessionSearchHit>;

export const OutputKindSchema = z.enum(OUTPUT_KINDS);
export const OutputFile = z.object({
  id: Id,
  sessionId: Id,
  projectId: ProjectId,
  chatTitle: z.string(),
  name: z.string(),
  kind: OutputKindSchema,
  bytes: z.number().int().nonnegative(),
  createdAt: Timestamp,
  sourceGone: z.boolean(),
});
export type OutputFile = z.output<typeof OutputFile>;
export const OutputPreview = z.object({
  id: Id,
  kind: OutputKindSchema,
  name: z.string(),
  text: z.string().optional(),
  dataUrl: z.string().optional(),
  missing: z.boolean().optional(),
  sourceGone: z.boolean(),
  note: z.string().optional(),
  /** ticket 1918: only the start of the file is in `text`. */
  cut: z.boolean().optional(),
  /** ticket 1918: the message of the chat that made the file. */
  madeBy: z.object({ messageId: Id, ts: z.number() }).optional(),
});
export type OutputPreview = z.output<typeof OutputPreview>;

/** IDX-700: the search index: `off` (switch off), `building` (first fill, or a rebuild) or `ready`. */
export const SearchIndexStatus = z.object({
  enabled: z.boolean(),
  state: z.enum(['off', 'building', 'ready']),
  /** Messages in the index / messages to index in all (a progress ratio while building). */
  indexed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type SearchIndexStatus = z.output<typeof SearchIndexStatus>;

const TurnMeasured = z.object({ ms: z.number().nonnegative(), steps: z.number().int().nonnegative(), outTokens: z.number().nonnegative().optional(), costUsd: z.number().nonnegative().optional(), cliMs: z.number().nonnegative().optional() });
/** IDX-662: a chat's measured totals (`@idx/protocol/measured` ChatMeasure). Absent = not reported by the CLI, never 0. */
export const ChatMeasured = TurnMeasured.extend({ turns: z.number().int().nonnegative(), unmeasuredTurns: z.number().int().positive().optional(), last: TurnMeasured.optional() });
export type ChatMeasured = z.output<typeof ChatMeasured>;

/** IDX-227: Rewind. `both` = files + a new chat forked at the prompt; `conversation` = the fork only; `code` = files only. */
export const RewindMode = z.enum(['both', 'conversation', 'code']);
export type RewindMode = z.output<typeof RewindMode>;
export const RewindPlan = z.object({
  messageId: Id,
  /** The prompt's text (goes back into the message box after a conversation rewind). */
  prompt: z.string(),
  promptAt: Timestamp,
  provider: z.enum(['claude', 'gemini', 'grok']),
  /** Files: what a restore would change (a dry run). `reason` is plain words, present when unavailable. */
  code: z.object({
    available: z.boolean(), reason: z.string().optional(),
    filesChanged: z.array(z.string()), insertions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative(),
  }),
  conversation: z.object({ available: z.boolean(), reason: z.string().optional() }),
  /** Gemini chat view cannot rewind: offer "Continue in terminal" (`/restore` there). */
  terminalFallback: z.boolean(),
  retentionDays: z.number().int().positive(),
});
export type RewindPlan = z.output<typeof RewindPlan>;
/** IDX-625 / IDX-684: "Undo this turn" from the turn snapshots (any CLI). Paths are relative to the chat's folder. */
export const SnapshotChangedBy = z.object({
  /** `turn` = a later turn changed the file again; `hand` = nothing recorded did (by hand, or another tool). */
  kind: z.enum(['turn', 'hand']),
  sessionId: Id.optional(),
  messageId: Id.optional(),
  /** The later turn's number in its chat, and the start of its prompt. */
  turn: z.number().int().positive().optional(),
  prompt: z.string().optional(),
  /** Set when the later turn is in another chat: that chat's name. */
  chat: z.string().optional(),
});
export type SnapshotChangedBy = z.output<typeof SnapshotChangedBy>;
export const SnapshotPlan = z.object({
  messageId: Id,
  available: z.boolean(),
  /** Plain words, present when unavailable. */
  reason: z.string().optional(),
  /** When the snapshot it would put back was stored. */
  snapshotAt: Timestamp.nullable(),
  /**
   * `restore` = the file comes back, `revert` = it goes back to its old content, `remove` = it did not exist then.
   * `changed` = changed again since the turn: refused (never put back); `changedBy` says by what.
   */
  files: z.array(z.object({
    path: z.string(), effect: z.enum(['restore', 'revert', 'remove']), add: z.number().int().nonnegative(), del: z.number().int().nonnegative(), binary: z.boolean(),
    status: z.enum(['ready', 'changed']), changedBy: SnapshotChangedBy.optional(),
    /** ticket 1918: not written by this chat's own edit tools in the turn (a command, another chat or you): left unticked. */
    unsure: z.boolean().optional(),
  })),
  /** On disk but not snapshotted (too big, ignored): left as they are. */
  skipped: z.array(z.string()),
  /** The last undo made to this turn, while it can still be undone. */
  undo: z.object({ undoId: z.string(), at: Timestamp, files: z.number().int().nonnegative() }).nullable(),
});
export type SnapshotPlan = z.output<typeof SnapshotPlan>;
export const SnapshotRestoreResult = z.object({
  messageId: Id,
  files: z.number().int().nonnegative(),
  written: z.array(z.string()),
  deleted: z.array(z.string()),
  skipped: z.array(z.string()),
  /** Chosen files that were changed again before the undo ran: left as they are. */
  refused: z.array(z.string()),
  /** The snapshot taken just before; `session.snapshotUndo` puts it back. */
  undoId: z.string(),
});
export type SnapshotRestoreResult = z.output<typeof SnapshotRestoreResult>;
/** What undoing a turn does to one file, as a unified diff (the turn's own change, turned around). */
export const SnapshotFileDiff = z.object({ patch: z.string(), binary: z.boolean(), truncated: z.boolean() });
export type SnapshotFileDiff = z.output<typeof SnapshotFileDiff>;
/** IDX-684: the answer to "Why did this line change". */
export const LineWhy = z.object({
  /** `turn` = a recorded turn; `outside` = changed between turns; `committed` = from the project's git; `none` = nothing explains it. */
  kind: z.enum(['turn', 'outside', 'committed', 'uncommitted', 'none', 'off']),
  at: Timestamp.nullable(),
  turn: z.object({
    sessionId: Id, projectId: Id, messageId: Id, ts: Timestamp, number: z.number().int().positive(),
    /** The person's message that began the turn (start of it). */
    prompt: z.string(), /** The agent's own first sentences of its last reply in the turn, when recorded. */ explanation: z.string().nullable(),
    /** Set when the turn is in another chat. */
    chat: z.string().nullable(),
  }).nullable(),
  commit: z.object({ id: z.string(), author: z.string(), date: Timestamp, summary: z.string() }).nullable(),
});
export type LineWhy = z.output<typeof LineWhy>;
export const RewindResult = z.object({
  mode: RewindMode,
  /** The chat to show: the new fork after a conversation rewind, else the same chat. */
  session: Session,
  previousSessionId: Id,
  prompt: z.string(),
  filesRestored: z.number().int().nonnegative(),
});
export type RewindResult = z.output<typeof RewindResult>;

export interface MethodSpec {
  readonly params: z.ZodType;
  readonly result: z.ZodType;
}

const Empty = z.object({});
/** IDX-1765: one row of the list of chats a restart cut off. `outcome` is read from the chat now (carried = it carried on by itself and stays listed until dismissed). */
export const RestartCutOffItem = z.object({
  sessionId: Id, was: z.enum(['working', 'waiting']),
  outcome: z.enum(['carried', 'asking', 'pending', 'held']), held: z.string().optional(),
  /** Helpers and background jobs of that chat the restart cut off (names only; a job whose exit is unknown reads Ended, never Done). */
  tasks: z.array(z.object({ name: z.string(), kind: z.enum(['helper', 'job']) })).optional(),
});
export const RestartCutOff = z.object({ at: z.number().nullable(), items: z.array(RestartCutOffItem) });
export type RestartCutOff = z.infer<typeof RestartCutOff>;

/** IDX-549: one backup of idx.db (a file in the backups folder). */
/** Ticket 1909: one pass of Hide passwords in stored chats. `found` = places holding something; `hidden` = places changed so far. Counts only, never a text. */
export const HideStoredState = z.object({
  state: z.enum(['idle', 'counting', 'counted', 'hiding', 'done', 'stopped', 'failed']),
  looked: z.number().int().nonnegative(), total: z.number().int().nonnegative(), found: z.number().int().nonnegative(), hidden: z.number().int().nonnegative(),
});
export type HideStoredState = z.infer<typeof HideStoredState>;
export const BackupInfoSchema = z.object({
  name: z.string(), bytes: z.number().int().nonnegative(), createdAt: z.number(),
  reason: z.enum(['pre-migration', 'daily', 'manual', 'before-restore', 'maintenance', 'unknown']),
  schema: z.number().int().nullable(), usable: z.boolean(),
});
export const DbBackupStatus = z.object({
  dir: z.string(), keep: z.number().int(), keepDefault: z.number().int(), keepMin: z.number().int(), keepMax: z.number().int(),
  shortenDays: z.number().int(), shortenDefault: z.number().int(), shortenMin: z.number().int(), shortenMax: z.number().int(),
  backups: z.array(BackupInfoSchema), asides: z.number().int().nonnegative(), dbBytes: z.number().int().nonnegative(),
  /** IDX-1443: every byte in the backups folder (named copies, the spare maintenance copy). Older hosts leave it out. */
  totalBytes: z.number().int().nonnegative().optional(),
  appSchema: z.number().int().nonnegative().optional(),
  maintenance: z.object({ at: z.number(), messages: z.number().int().nonnegative(), permissions: z.number().int().nonnegative(), compact: z.boolean() }).nullable().optional(),
  /** ticket 1867: the last daily backup failed (cleared by the next good one). */
  dailyFailed: z.object({ at: z.number(), message: z.string() }).nullable().optional(),
});
export type DbBackupStatus = z.output<typeof DbBackupStatus>;
const ById = z.object({ id: Id });
const ByProjectId = z.object({ id: ProjectId });
export const Ok = z.object({ ok: z.literal(true) });
const Cols = z.number().int().min(1).max(2000);
const Rows = z.number().int().min(1).max(1000);

export const TerminalOpenParams = z.object({
  /** Reopening a live id reattaches (replay) instead of spawning: PTYs outlive windows. */
  terminalId: Id.optional(),
  projectId: ProjectId,
  cwd: Id,
  cols: Cols,
  rows: Rows,
  profileId: Id.optional(),
  launch: TerminalLaunch.optional(),
  /**
   * IDX-69: this tab existed before a relaunch (or is a popped-out view): its `launch` is offered (Run again / Resume),
   * never run, even when no saved record is left (expired, deleted, corrupt). A live id still just reattaches.
   */
  restore: z.boolean().optional(),
  /** IDX-316: lines of scrollback to keep for this tab's replay (Settings ▸ General ▸ Terminal history); absent = the default. */
  scrollbackLines: z.number().int().min(TERMINAL.scrollbackMin).max(TERMINAL.scrollbackMax).optional(),
});
export const TerminalOpenResult = z.object({
  terminalId: Id,
  /** Raw scrollback (ANSI kept) for a reattach; `replayEnd` is its absolute stream offset. */
  replay: z.string(),
  replayEnd: z.number().int().nonnegative(),
  /** The PTY's size as the host knows it. */
  cols: Cols,
  rows: Rows,
  reattached: z.boolean(),
  /** ticket 1862: names the output stream `replayEnd` counts in; the same value after a reconnect = same stream, continue from there. */
  streamId: z.string().optional(),
  /**
   * IDX-69: this terminal was restored after a relaunch: its saved output (dimmed, then a divider) is in `replay` and a
   * fresh shell runs in the saved folder. `launch` is what the tab ran before; it is never re-run automatically
   * (the tab offers Run again / Resume → `terminal.rerun`).
   */
  restored: z.object({ savedAt: Timestamp, launch: TerminalLaunch.optional() }).optional(),
});
export const FilesTreeParams = z.object({
  root: Id, dir: z.string().default(''), depth: z.number().int().min(1).max(8).default(1),
});
/** `limit` says why a listing stopped short (IDX-512): the entry cap, or the time box on a huge folder. */
export const FilesTreeResult = z.object({ root: z.string(), dir: z.string(), entries: z.array(FileEntry), truncated: z.boolean(), limit: z.enum(['entries', 'time']).optional() });
/** `maxBytes` (ticket 1781): how much of a text file to return from its start (Load more asks for more); absent = the whole file up to the read cap, else the first part. */
export const FilesReadParams = z.object({ root: Id, path: Id, as: z.enum(['text', 'base64']).default('text'), maxBytes: z.number().int().positive().optional() });
export const FilesReadResult = z.object({
  path: z.string(),
  size: z.number().int().nonnegative(),
  kind: z.enum(['text', 'binary', 'too_large']),
  encoding: z.enum(['utf8', 'base64']).optional(),
  content: z.string().optional(),
  /** Ticket 1781: how the text was stored (content is always a string); and, when only the start was read, how many bytes of `size` it covers. */
  charset: z.enum(['utf8', 'utf16le', 'utf16be', 'latin1']).optional(),
  shownBytes: z.number().int().nonnegative().optional(),
});
/**
 * Ticket 1788: a picture Chromium cannot draw (HEIC, HEIF, TIFF, JPEG 2000) as a PNG made by the Mac's `sips` in the host. The answer is a data URL
 * (the scratch file is gone by then) or one plain reason; it never throws for a file that cannot be converted.
 */
export const FILES_CONVERT_FAILURES = ['unsupported', 'unavailable', 'too-large', 'timeout', 'failed', 'not-found'] as const;
export const FilesConvertImageParams = z.object({ root: Id, path: Id });
export const FilesConvertImageResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), dataUrl: z.string() }),
  z.object({ ok: z.literal(false), reason: z.enum(FILES_CONVERT_FAILURES) }),
]);
export type FilesConvertImageResult = z.infer<typeof FilesConvertImageResult>;
/** `owner` = one Files view; its open folders (files.watchDirs) are dropped when it releases the root. */
export const FilesWatchParams = z.object({ root: Id, on: z.boolean(), owner: Id.optional() });
export const FilesWatchDirsParams = z.object({ root: Id, owner: Id, dirs: z.array(z.string().max(4096)).max(5000) });
/** IDX-512: what is live. `fallback` = the project is too big to watch fully (more open folders than the budget, or the OS ran out of file handles): folders refresh on open and on window focus. */
export const FilesWatchState = z.object({
  watching: z.boolean(),
  watched: z.number().int().nonnegative().optional(),
  budget: z.number().int().positive().optional(),
  fallback: z.enum(['budget', 'emfile']).nullable().optional(),
});
export type FilesWatchState = z.infer<typeof FilesWatchState>;
/** Ticket 1783: git state per file. `known: false` = not a repository, git missing, or it took too long: the tree shows nothing (never a guess). Paths are project-relative; a folder's dot is worked out by the window. */
export const GitState = z.enum(['conflict', 'deleted', 'modified', 'renamed', 'added', 'untracked']);
export const FilesGitStatusParams = z.object({ root: Id });
export const FilesGitStatusResult = z.object({ known: z.boolean(), files: z.record(z.string(), GitState), truncated: z.boolean().optional() });
export type FilesGitStatusResult = z.infer<typeof FilesGitStatusResult>;
export const FilesRevealParams = z.object({ path: Id, app: z.enum(['finder', 'cursor']) });

const ProtocolRange = z.object({ current: z.number().int(), min: z.number().int() });
const HostHelloParams = z.object({
  client: z.enum(['native', 'web']),
  appVersion: z.string().max(32).optional(),
  build: z.string().max(32).optional(),
  protocol: ProtocolRange,
  features: z.array(z.string().max(64)).max(200).default([]),
  /** IDX-1373: what the phone is (model, name, iOS, channel, build); the Mac cleans and shows it. An older Mac drops it. */
  device: z.record(z.string(), z.unknown()).optional(),
});
const HostHelloResult = z.object({
  hostVersion: z.string(),
  protocol: ProtocolRange,
  /** Feature ids this Mac has (`PHONE_COMPAT.features`); an id this build does not know is simply ignored. */
  features: z.array(z.string()),
  methods: z.array(z.string()),
  events: z.array(z.string()),
  /** Renamed or retired names still answered, with the release they go away after. */
  deprecated: z.array(z.object({ name: z.string(), removeAfter: z.string().optional() })).default([]),
  phoneMin: z.string().nullable().default(null),
  phoneLatest: z.string().nullable().default(null),
  /**
   * IDX-1344: this Mac's current addresses (home Wi-Fi, its `.local` name, Tailscale when Serve forwards, the away address), sent by
   * the phone gateway to a native phone on every connect. Optional: an older Mac omits it, an older phone ignores it.
   */
  addresses: z.array(z.string().max(512)).max(16).optional(),
});

/** ticket 1165: one waiting scheduled job and the chat that holds it (`scheduledJobs` in `scheduled.ts` works the list out). */
export const ScheduledJobWire = z.object({
  key: z.string(), kind: z.enum(['cron', 'wakeup']), jobId: z.string().nullable(), prompt: z.string(), recurring: z.boolean(), cron: z.string().nullable(), createdAt: z.number(), nextAt: z.number().nullable(),
});
export const ScheduleListResult = z.object({ items: z.array(z.object({ sessionId: z.string(), projectId: z.string(), job: ScheduledJobWire })) });
export type ScheduleListResult = z.infer<typeof ScheduleListResult>;

export const methods = {
  'host.ping': { params: Empty, result: z.object({ pong: z.literal(true), ts: Timestamp }) },
  'host.version': { params: Empty, result: z.object({ version: z.string(), protocol: z.number().int() }) },
  /**
   * IDX-746: the version and capability handshake, both ways. The client says who it is (`client`, `appVersion`, `protocol`, `features`);
   * the Mac answers with what it is and what a phone may use. Every field the Mac adds later is optional here, so an older client keeps
   * parsing the answer. A Mac before 0.1.60 refuses this call (not in its phone list): the phone then falls back to `host.version`.
   */
  'host.hello': { params: HostHelloParams, result: HostHelloResult },
  /** IDX-701: this host's stable id, platform and listen address (a client keys paths by `{ host, path }`). */
  'host.info': { params: Empty, result: HostInfo },
  /** Listening TCP ports of process groups this host started. Empty when none, or when the lookup tool is missing. */
  'host.previewPorts': { params: Empty, result: z.object({ ports: z.array(z.object({ port: z.number().int(), pid: z.number().int(), address: z.string() })) }) },
  'profile.list': { params: Empty, result: z.array(Profile) },
  /** IDX addition: set (or clear with null) one env var on a profile, e.g. GEMINI_API_KEY. Returns the masked profile. */
  /** Ticket 770: copy GEMINI_API_KEY from the login shell into this account. The value is never returned. */
  'gemini.adoptShellKey': {
    params: z.object({ id: Id }),
    result: z.object({ saved: z.boolean() }),
  },
  'profile.setEnv': {
    params: z.object({ id: Id, name: z.string().regex(/^[A-Z][A-Z0-9_]*$/), value: z.string().trim().min(1).nullable() }),
    result: Profile,
  },
  /** IDX-68 Accounts. `config` secret fields: a value sets it, null clears it, absent keeps it. */
  'account.create': {
    params: z.object({ kind: AccountKind, label: AccountLabel, config: AccountConfig.partial().optional(), /** Ticket 279: default share. */ sharing: z.enum(['share', 'clean', 'selected']).optional() }),
    result: Account,
  },
  'account.update': {
    params: z.object({
      id: Id, label: AccountLabel.optional(),
      config: z.record(z.string(), z.string().trim().max(4096).nullable()).optional(),
    }),
    result: Account,
  },
  /**
   * Removes an added account (never a default one); its chats move to the provider's default account. IDX-277: the folder and
   * the Mac's saved sign-in are never touched; the folder moves to the "Folders IDX no longer uses" list.
   */
  'account.delete': { params: ById, result: Ok },
  /** Ticket 282: the host's part of the information panel (CLI version, used by, models listed, the user's note). */
  'account.info': { params: ById, result: AccountInfo },
  'account.setNote': { params: z.object({ id: Id, note: z.string().max(200) }), result: Ok },
  /** Ticket 281: the checks for a folder the user already has, before it is used for an account (`selfId`: editing that account). */
  /** IDX-1340: Claude sign-ins already on this Mac (`~/.claude-*` Keychain slots and folders), by folder and entry names only. Asked only on a click. */
  'account.claudeSignIns': { params: z.object({}), result: z.array(ClaudeSignInCandidate) },
  /** IDX-1340: the checks for a Keychain slot folder typed by hand, before a "Claude sign-in on this Mac" account uses it. */
  'account.validateSlot': { params: z.object({ path: z.string().max(4096), selfId: Id.optional() }), result: FolderValidation },
  'account.validateFolder': { params: z.object({ provider: z.enum(['claude', 'gemini', 'cursor']), path: z.string().max(4096), selfId: Id.optional() }), result: FolderValidation },
  /** Ticket 279 Share my setup: what the account inherits; pick the mode; put one link back (`replace` keeps a backup of a file in the way). */
  'account.sharing': { params: ById, result: AccountSharing },
  'account.setSharing': { params: z.object({ id: Id, mode: z.enum(['share', 'clean', 'selected']), selected: z.array(z.string()).optional() }), result: AccountSharing },
  /** IDX-289: one Repair from a Diagnose finding (`make-folder`, `relink:<item>`, `share-sync` IDX-1418). Refused unless the fresh diagnosis still offers it; returns the new diagnosis. */
  'account.repair': { params: z.object({ id: Id, repair: z.string().max(80) }), result: AccountDiagnosis },
  'account.relinkShare': { params: z.object({ id: Id, item: z.string(), replace: z.boolean().optional() }), result: AccountSharing },
  /** IDX-277: Reveal in Finder for the folder tied to an account. */
  'account.revealFolder': { params: ById, result: Ok },
  /** IDX-277: does the folder exist, may a CLI be using it, and the plain-words warnings (same sign-in twice…). */
  'account.folderState': { params: ById, result: AccountFolderState },
  /** IDX-277: folders left behind by removed accounts (name, size, last used). */
  'account.retiredFolders': { params: Empty, result: z.array(RetiredFolder) },
  /**
   * IDX-277: "Also delete files", separate from Remove. Needs the removed account's name typed (`confirmName`), refuses a folder a
   * CLI may be using, and refuses an adopted folder unless `iMadeIt` is true. Never deletes the Mac's saved sign-in.
   */
  'account.deleteFolder': { params: z.object({ path: Id, confirmName: z.string(), iMadeIt: z.boolean().optional() }), result: Ok },
  /** IDX-277: Reveal in Finder for a folder on the leftover list. */
  'account.revealRetired': { params: z.object({ path: Id }), result: Ok },
  /** IDX-277: forget a leftover-folder entry without touching the folder. */
  'account.dismissFolder': { params: z.object({ path: Id }), result: Ok },
  /** Safe status check (never reads a token file). */
  'account.status': { params: z.object({ id: Id, /** IDX-274: Retry after a timeout waits longer (CLAUDE_CLI.authRetryTimeoutMs). */ patient: z.boolean().optional() }), result: AccountStatus },
  /** IDX-274: the last check of each account (persisted), so the row says when it was last checked after a reload. */
  'account.lastStatus': { params: Empty, result: z.array(AccountStatus) },
  /** IDX-274: Settings ▸ Accounts ▸ Diagnose: folder, CLI version, status exit code and stderr tail, where the login lives. */
  'account.diagnose': { params: ById, result: AccountDiagnosis },
  /** IDX-78: the last usage each Claude account reported (from its own rate_limit_events; never polled). */
  'account.usage': { params: Empty, result: z.array(AccountUsage) },
  /** IDX-78: the last known plan / email / org per account (from its CLI), for labels before a check runs. */
  'account.details': { params: Empty, result: z.array(z.object({ accountId: Id, details: AccountDetails })) },
  /**
   * IDX-78 host API for the composer's model picker: the models one account offers. Claude subscription / API key: the
   * SDK's supportedModels() under that account's env; Bedrock / Vertex / custom endpoint: the ids saved on the account
   * (no cloud call); Gemini: its CLI's ACP list (last seen). `source` says which.
   */
  /**
   * IDX-1371: the zero-setup local offer. When the setting is on, no Ollama account exists and Ollama answers on its default loopback
   * address, its installed chat models (with facts); otherwise an empty list. One quick GET, cached briefly; nothing is pulled.
   */
  'account.localOffer': {
    params: z.object({}).strict(),
    result: z.object({ models: z.array(ModelInfo), baseUrl: z.string().optional() }),
  },
  'account.models': {
    /** Ticket 1389: `refresh` asks the agent for its list now (an explicit Refresh); without it the remembered list answers and nothing is started. */
    params: ById.extend({ refresh: z.boolean().optional() }),
    result: z.object({
      models: z.array(ModelInfo), source: z.enum(['cli', 'configured', 'acp', 'cache', 'none']), detail: z.string().optional(),
      /** IDX-98: the agent's own session mode ids as its CLI reported them (Gemini ACP `availableModes`); absent = not known. */
      modes: z.array(z.string().min(1).max(64)).max(32).optional(),
      /** IDX-532 (Grok, Cursor): when the remembered list was taken (epoch ms); the list is older than its time-to-live or the CLI changed version. */
      at: z.number().optional(),
      stale: z.boolean().optional(),
      /** A background refresh of the remembered list is running now; ask again shortly. */
      refreshing: z.boolean().optional(),
    }),
  },
  /**
   * IDX-78 "Check" for a custom endpoint: GETs only the given (or saved) base URL's model list / health path. Never an
   * Anthropic host. `id` = use the saved account's URL and token; the other fields override (unsaved form values).
   */
  'account.checkEndpoint': {
    params: z.object({ id: Id.optional(), baseUrl: z.string().max(2048).optional(), authToken: z.string().max(4096).optional(), authHeader: z.string().max(20).optional() }),
    result: z.object({ ok: z.boolean(), url: z.string(), status: z.number().int().optional(), models: z.array(z.string()), detail: z.string() }),
  },
  /** IDX-1688 "Check" for a gateway address: one GET with nothing sent along; any HTTP answer is Reachable. */
  'account.checkGateway': {
    params: z.object({ url: z.string().max(2048) }),
    result: z.object({ ok: z.boolean(), url: z.string(), status: z.number().int().optional(), detail: z.string() }),
  },
  /** One-time confirm of a metered account for a project. */
  'account.consent': { params: z.object({ id: Id, projectId: ProjectId }), result: Account },
  /** IDX-68 "Continue with another account…": the chat's next turn runs on this account (never automatic). */
  'session.setAccount': { params: z.object({ id: Id, profileId: Id, meteredConsent: z.boolean().optional() }), result: Session },
  /** IDX-34: where profile secrets are stored (Settings ▸ Profiles shows it under the key field). */
  'secrets.status': { params: Empty, result: SecretsStatus },
  /**
   * IDX-34, desktop main only (`providerToken` = the one-time token it gave the host on stdin at spawn): hands the
   * host the data key unwrapped from the OS keychain (base64; `fresh` = just generated), or says why there is none.
   * The host never sends the key back; a key that does not open the stored secrets is refused.
   */
  'secrets.provide': {
    params: z.union([
      z.object({ providerToken: z.string().min(1), key: z.base64(), fresh: z.boolean().optional() }),
      z.object({ providerToken: z.string().min(1), unavailable: z.string().min(1) }),
    ]),
    result: SecretsStatus,
  },
  /** IDX-34, desktop main only: deletes every saved secret, the key check and every profile env ref (Settings ▸ Reset saved keys…). */
  'secrets.reset': { params: z.object({ providerToken: z.string().min(1) }), result: SecretsStatus },

  /**
   * IDX-706: the "what is this" cards. Answers at once from the cache; anything stale is read again in the background (a few projects per
   * tick, never at startup) and `refreshing` says how many are still pending. `ids` = those projects only (default: every listed one);
   * `refresh` = read them again even if the cache is young (still not more often than PROJECT_CARDS.forceMinMs). Reads files and git; writes only the card cache.
   */
  'project.cards': { params: z.object({ ids: z.array(ProjectId).max(500).optional(), refresh: z.boolean().optional() }), result: ProjectCardsResult },
  /** IDX-736 Shared instructions: what each other CLI loads of the person's own CLAUDE.md (user or one project), nothing written. */
  'instructions.status': { params: SharedScopeParams, result: SharedScopeView },
  /** IDX-736: the exact lines Apply would write for one CLI, nothing written. */
  'instructions.preview': { params: SharedScopeParams.extend({ cli: SharedCliId }), result: SharedPreview },
  /** IDX-736: writes it (backed up, listed in Files IDX changed, with Undo). Only for the CLI the person pressed Apply on. */
  'instructions.apply': { params: SharedScopeParams.extend({ cli: SharedCliId }), result: SharedScopeView },
  /**
   * IDX-520 (Labs `diagnostics.sync-check`): the Sync check list in Settings ▸ Diagnostics. Reads each allowed project's git history of
   * the last SYNC_CHECK.windowDays days and the chats' stored rows, and (only if Jira is connected) the status of the ticket keys in merged
   * work. Read-only: it writes nothing anywhere (no git, no Jira, no file); the answer is kept in memory for SYNC_CHECK.cacheMs. `refresh`
   * asks for a new run (not more often than SYNC_CHECK.minRerunMs); `projectId` limits it to one project. Off answers `enabled: false`.
   */
  'syncCheck.run': { params: z.object({ projectId: ProjectId.optional(), refresh: z.boolean().optional() }), result: SyncCheckResult },
  /**
   * IDX-725 (IDX-706 phase 2): Found folders, behind Settings ▸ Chats ▸ Beta features. `found.list` answers at once from IDX's own cache (and, only when `kick` is true and the
   * last pass is old, starts one); `found.scan` starts a pass now. A pass reads folders and the CLIs' history, capped per tick, and writes only IDX's own rows.
   * `found.ignore` hides a folder (or, with scope `parent`, every folder directly inside its parent); `found.restore` brings ignored ones back.
   * `found.config` / `found.setConfig` are the roots, excludes and depth. Nothing here adds a project or touches a folder on disk.
   */
  'found.list': { params: z.object({ kick: z.boolean().optional() }), result: FoundListResult },
  /**
   * IDX-236: Background agents, behind Settings ▸ Chats ▸ Beta features. `bgAgents.list` runs the Claude CLI's own list command and answers what it reports, each agent matched to a project
   * by its folder; Off answers `enabled: false` and runs nothing. `bgAgents.stop` re-reads the list, stops the agent only if the CLI still lists it as running, and answers the new list.
   * Nothing here starts an agent or writes a file.
   */
  'bgAgents.list': { params: z.object({}), result: BgAgentsResult },
  'bgAgents.stop': { params: z.object({ id: z.string().min(1).max(128) }), result: BgAgentsResult },
  /** Last lines of `claude logs <id>` for an id the CLI just listed. There is no reply method: the CLI has no send command. */
  'bgAgents.peek': { params: z.object({ id: z.string().min(1).max(128) }), result: BgPeekResult },
  // One task, several agents. `compare.list` answers `enabled: false` when the switch is Off; the others refuse.
  'compare.canCopy': { params: z.object({ projectId: z.string().min(1) }), result: z.object({ copies: z.boolean() }) },
  'compare.list': { params: z.object({ projectId: z.string().optional(), includeArchived: z.boolean().optional() }), result: CompareListResult },
  'compare.start': { params: CompareStartParams, result: CompareRun },
  'compare.get': { params: z.object({ id: z.string() }), result: CompareRun },
  'compare.runTests': { params: z.object({ id: z.string(), n: z.number().int().positive() }), result: CompareRun },
  'compare.keep': { params: z.object({ id: z.string(), n: z.number().int().positive(), asUncommitted: z.boolean().optional() }), result: CompareRun },
  'compare.discard': { params: z.object({ id: z.string(), n: z.number().int().positive() }), result: CompareRun },
  /** One lane, while it is still going. A queued lane keeps the note until it starts. */
  'compare.steer': { params: z.object({ id: z.string(), n: z.number().int().positive(), text: z.string().min(1) }), result: CompareRun },
  /** Stop one lane. A queued lane never starts. */
  'compare.stop': { params: z.object({ id: z.string(), n: z.number().int().positive() }), result: CompareRun },
  /** The same note to every lane that is still in the try. A working lane is queued so the turn is not cut. */
  'compare.note': { params: z.object({ id: z.string(), text: z.string().min(1) }), result: CompareRun },
  /** Bring this lane into the person's folder (the same path as a worker) and remove the other copies. */
  'compare.pick': { params: z.object({ id: z.string(), n: z.number().int().positive() }), result: CompareRun },
  'compare.archive': { params: z.object({ id: z.string() }), result: CompareRun },
  'compare.keepRun': { params: z.object({ id: z.string() }), result: CompareRun },
  'compare.cleanup': { params: Empty, result: CompareCleanupResult },
  'found.scan': { params: Empty, result: FoundListResult },
  'found.ignore': { params: z.object({ path: z.string().min(1).max(4096), scope: z.enum(['folder', 'parent']).optional() }), result: FoundListResult },
  'found.restore': { params: Empty, result: FoundListResult },
  'found.config': { params: Empty, result: FoundConfigSchema },
  'found.setConfig': { params: z.object({ roots: z.array(z.string().min(1).max(512)).max(12).optional(), excludes: z.array(z.string().min(1).max(512)).max(200).optional(), depth: z.number().int().min(1).max(6).optional(), reset: z.boolean().optional() }), result: FoundConfigSchema },
  /**
   * IDX-726 / IDX-627 (Labs `integrations.jira-pr`): read-only Jira and PR beside the chat. `jira.save` seals the token in the secret store
   * (the answer never carries it); `jira.issue` is one GET of `/rest/api/3/issue/{key}`; `jira.tag` / `jira.chat` keep and read a chat's ticket key;
   * `pr.status` runs the person's own `gh pr view` in the chat's folder and answers null when there is nothing to show (no gh, not signed in, no PR).
   */
  'jira.status': { params: Empty, result: JiraStatus },
  'jira.save': { params: z.object({ site: z.string().min(1).max(200), email: z.string().min(1).max(254), token: z.string().max(512).optional() }), result: JiraStatus },
  'jira.clear': { params: Empty, result: JiraStatus },
  'jira.issue': { params: z.object({ key: z.string().min(1).max(32), projectId: z.string().min(1).nullable().optional() }), result: JiraIssue },
  'jira.tag': { params: z.object({ sessionId: Id, key: z.string().min(1).max(32) }), result: ChatTicket },
  'jira.chat': { params: z.object({ sessionId: Id }), result: ChatTicket.nullable() },
  'pr.status': { params: z.object({ sessionId: Id }), result: PrInfo.nullable() },
  'project.list': { params: z.object({ includeArchived: z.boolean().optional() }), result: z.array(Project) },
  'project.create': { params: z.object({ path: z.string().min(1), name: z.string().min(1).optional() }), result: Project },
  /** Clone a git URL into a folder on this host, then open it as a project. The folder is on this machine. */
  'project.clone': { params: z.object({ url: z.string().min(1).max(2000), parent: z.string().min(1).optional(), name: z.string().min(1).max(80).optional() }), result: Project },
  /**
   * IDX-109: `asProject` = "New sandbox" (an empty sandbox project, listed under Projects); omitted = a quick chat's
   * sandbox. `gitInit` (default true) runs `git init` so Diff works.
   */
  'project.createSandbox': { params: z.object({ name: z.string().optional(), asProject: z.boolean().optional(), gitInit: z.boolean().optional() }), result: Project },
  /**
   * IDX-108 Keep as project: moves a sandbox's folder into `destDir` (a folder the user picked) and makes it a regular
   * project. Every chat keeps working: the CLIs' own session stores (keyed by the folder path) are moved with it.
   */
  'project.promote': { params: z.object({ id: ProjectId, destDir: z.string().min(1) }), result: Project },
  /**
   * IDX-108: deletes an ARCHIVED project for good (Settings ▸ Archive ▸ Delete…, after a confirm): its chats leave IDX; a
   * sandbox's folder (IDX's own) is deleted too, a repo's folder is never touched.
   */
  'project.delete': { params: ByProjectId, result: Ok },
  'project.archive': { params: ByProjectId, result: Project },
  /** IDX addition: rename a project (display name only; the folder is not moved). */
  'project.rename': { params: z.object({ id: ProjectId, name: z.string().trim().min(1) }), result: Project },
  'project.open': { params: ByProjectId, result: Project },
  /** IDX addition (Settings ▸ Archive): un-archive only; unlike project.open it does not count as opening. */
  'project.unarchive': { params: ByProjectId, result: Project },
  /** IDX-174: how many idle sandboxes the startup sweep archived, once (the first caller gets it, then 0): the one-time notice. */
  'archive.takeNotice': { params: Empty, result: z.object({ idleSandboxes: z.number().int().nonnegative(), emptyChats: z.number().int().nonnegative() }) },
  /** IDX-110: a quick chat shows as a Sandbox under Projects from now on (folder untouched). Idempotent. */
  'project.saveAsProject': { params: ByProjectId, result: Project },
  /** IDX-76: pin (to the end of the Pinned order) or unpin a project. */
  'project.setPinned': { params: z.object({ id: ProjectId, pinned: z.boolean() }), result: Project },
  /** IDX-76: the Pinned section's manual order, top first; ids not pinned are ignored. */
  'project.reorderPinned': { params: z.object({ ids: z.array(ProjectId) }), result: z.array(Project) },

  'session.list': {
    params: z.object({ projectId: ProjectId.optional(), includeArchived: z.boolean().optional() }),
    result: z.array(Session),
  },
  'session.create': {
    params: z.object({
      projectId: ProjectId,
      /** ticket 1925: the first message's `clientId`: asked again with it, the chat made for it is returned. */
      clientId: z.string().uuid().optional(),
      kind: SessionKind,
      profileId: Id.optional(),
      title: z.string().optional(),
      model: z.string().min(1).optional(),
      permissionMode: PermissionMode.optional(),
      /** ticket 202: effort / fast mode / output style the chat starts with (Claude). */
      chatOptions: ChatOptions.optional(),
      /** IDX-68: the user just confirmed this metered account for the project (recorded once). */
      meteredConsent: z.boolean().optional(),
      /** IDX-115: record the chat but start no CLI: it opens in a terminal tab (`claude --session-id`). */
      deferStart: z.boolean().optional(),
      /** The window's pickers chose every value: an unset model or effort means the CLI's own default, never the CLI's last-used one. */
      asPicked: z.boolean().optional(),
      /** IDX-1113: set by the phone gateway from the paired device when a phone starts a chat in Run without asking, never trusted from the client. */
      phoneName: z.string().min(1).max(60).optional(),
      /** Own copy, or the project folder. Omitted keeps today's default for this project. */
      ownCopy: z.boolean().optional(),
      /** Remember `ownCopy` for the next chat in this project. */
      rememberCopy: z.boolean().optional(),
      /** Make the copy from this chat's folder (same project only). */
      copyFromSessionId: Id.optional(),
      /** Hand-over: this chat continues in that chat's folder. */
      continueFrom: Id.optional(),
    }),
    result: Session,
  },
  /**
   * Continue this chat in another agent, in the same folder. When that agent already took part and its provider
   * session can be resumed, resume it and quote only the turns it missed. Otherwise start a new session.
   * Pictures that still exist are returned for agents that accept them. Nothing on the earlier chat is deleted.
   */
  'session.handover': {
    params: z.object({
      fromChatId: Id,
      profileId: Id,
      kind: SessionKind,
      model: z.string().min(1).optional(),
      permissionMode: PermissionMode.optional(),
      chatOptions: ChatOptions.optional(),
      asPicked: z.boolean().optional(),
      replaces: z.boolean().optional(),
    }).strict(),
    result: z.object({
      session: Session,
      pack: ForkPack,
      images: z.array(z.string().min(1)).max(20),
      resumed: z.boolean(),
      fallback: z.string().nullable(),
    }).strict(),
  },
  /** IDX addition: a project-less chat = a fresh sandbox plus a Claude session in it, in one call. */
  'session.quickStart': {
    // IDX-61: `firstPrompt` names the quick chat's folder `<date>-<first words>-<id>` (the prompt itself is sent after). Only a naming hint: no length cap here, the window passes `nameHintOf` and the host cuts it again (a long hint never fails a start).
    params: z.object({ profileId: Id.optional(), clientId: z.string().uuid().optional(), kind: SessionKind.optional(), model: z.string().min(1).optional(), permissionMode: PermissionMode.optional(), chatOptions: ChatOptions.optional(), firstPrompt: z.string().optional(), meteredConsent: z.boolean().optional(), asPicked: z.boolean().optional(), phoneName: z.string().min(1).max(60).optional() }),
    result: z.object({ project: Project, session: Session }),
  },
  'session.resume': { params: ById, result: Session },
  'session.fork': { params: ById, result: Session },
  /** IDX-227: what Rewind to this prompt can do (a dry run of the file restore included); changes nothing. */
  'session.rewindPlan': { params: z.object({ id: Id, messageId: Id }), result: RewindPlan },
  /** IDX-227: rewind to this prompt: files, conversation (a new chat forked there), or both. */
  'session.rewind': { params: z.object({ id: Id, messageId: Id, mode: RewindMode }), result: RewindResult },
  /** IDX-625: what "Restore files to before this turn" would change (a snapshot of now is taken to compare). */
  'session.snapshotPlan': { params: z.object({ id: Id, messageId: Id }), result: SnapshotPlan },
  /** IDX-625 / IDX-684: put the chosen files this turn changed back to before it (files changed again since are refused); the current files are saved first (undo). */
  'session.snapshotRestore': { params: z.object({ id: Id, messageId: Id, paths: z.array(z.string().min(1)).min(1).max(5000) }), result: SnapshotRestoreResult },
  /** IDX-684: what undoing the turn does to one file (a unified diff; read-only). */
  'session.snapshotFileDiff': { params: z.object({ id: Id, messageId: Id, path: z.string().min(1) }), result: SnapshotFileDiff },
  /** IDX-684: which turn last changed a line of a turn's diff (`side` new = the turn's result, old = before it). Read-only. */
  'session.lineWhy': { params: z.object({ id: Id, messageId: Id, path: z.string().min(1), side: z.enum(['new', 'old']), line: z.number().int().positive() }), result: LineWhy },
  /** IDX-625: undo a snapshot restore (puts back the files saved just before it). */
  'session.snapshotUndo': { params: z.object({ id: Id, messageId: Id, undoId: z.string().regex(/^[0-9a-f]{40,64}$/) }), result: SnapshotRestoreResult },
  // FS-9: blank text (only spaces) with no picture is refused here, so a phone or tool caller cannot send what the window refuses.
  'session.send': { params: z.object({ id: Id, input: UserInput.refine((i) => i.text.trim() !== '' || (i.images?.length ?? 0) > 0 || i.resume === true, { message: SEND_LATENCY.copy.blank }) }), /* ticket 1867: `saved: false` = the agent has it, but its row could not be written */ result: z.object({ messageId: Id, saved: z.literal(false).optional() }) },
  /** IDX-357: run a command typed after `!` in the message box (this Mac, the project folder). Only ever called by the user's Enter in shell mode. */
  'session.runShell': { params: z.object({ id: Id, command: z.string().min(1).max(SHELL_MODE.commandMaxChars) }), result: z.object({ messageId: Id }) },
  /** IDX-358: Ctrl+G: write the draft to a file in the app's data folder to edit it elsewhere. `id` names it for the calls below (never a path). */
  'draft.editCreate': { params: z.object({ text: z.string().max(DRAFT_EDIT.maxChars) }), result: z.object({ id: z.string(), path: z.string(), mtimeMs: z.number() }) },
  /** IDX-358: the file's text and when it was last saved; null once it is gone. */
  'draft.editRead': { params: z.object({ id: z.string() }), result: z.object({ text: z.string(), mtimeMs: z.number() }).nullable() },
  'draft.editDiscard': { params: z.object({ id: z.string() }), result: Ok },
  /** IDX-357: stop a running `!` command (its whole process group). */
  'session.stopShell': { params: z.object({ id: Id, messageId: Id }), result: Ok },
  /** `everything` = background agents stop too (the phone, a coordinator); the Mac's own Stop leaves them, each with its own Stop. */
  'session.interrupt': { params: ById.extend({ redirect: z.boolean().optional(), everything: z.boolean().optional() }), result: Ok },
  /** IDX-63: withdraw a queued message (cancel, or take it back to edit). `cancelled: false` = already delivered. */
  /**
   * IDX-422: Continue on a chat marked "Interrupted by restart". Clears the mark first (so the note can only be sent once), then
   * sends RESTART_RESUME.note: as a message in a chat view, typed into the CLI in a terminal chat (`typed: 'later'` = the tab is
   * restored and resumes first; `typed: 'no'` = Antigravity, which IDX never types into). `sent: false` = nothing was marked.
   */
  'session.continueAfterRestart': { params: ById, result: z.object({ sent: z.boolean(), typed: z.enum(['now', 'later', 'no']).optional() }) },
  /** Ticket 1382: the chats that carried on by themselves after this launch (null = none, or the notice was already shown). */
  'session.restartCarriedOn': { params: Empty, result: z.object({ sessionIds: z.array(Id), at: z.number() }).nullable() },
  /** IDX-1765: the main chats the last restart cut off and what happened to each (read only). */
  'restart.cutOff': { params: Empty, result: RestartCutOff },
  /** ticket 1926: what a restart now would do: each working chat (`carries` by itself, `tab` when its terminal tab is shown, `stops`), and the terminal and `!` commands it ends. */
  'restart.preview': { params: Empty, result: z.object({ chats: z.array(z.object({ sessionId: Id, after: z.enum(['carries', 'tab', 'stops']) })), commands: z.array(z.object({ id: Id, command: z.string(), projectId: Id })) }) },
  /** IDX-1765: remove one row (or, with no id, the whole list) from that list. Stored; nothing is sent to any chat. */
  'restart.cutOffDismiss': { params: z.object({ sessionId: Id.optional() }), result: Ok },
  /** IDX-422: drop the "Interrupted by restart" mark without sending anything. */
  'session.dismissRestart': { params: ById, result: Ok },
  /** Ticket 1977: terminal conversations of the chat's folder that no chat holds; `offer` = the chat's own looks wrong. Read only. */
  'session.terminalConversations': { params: ById, result: z.object({ offer: z.boolean(), current: Id.optional(), items: z.array(z.object({ id: Id, startedAt: z.number(), words: z.string(), bytes: z.number() })) }) },
  /** Ticket 1977: the person's pick from that list: the chat continues it and shows its history. */
  'session.useConversation': { params: ById.extend({ providerSessionId: Id.optional() }), result: Session },
  /** IDX-422: write the run-state snapshot now (called before quit / restart-to-update): marks every working or waiting chat. Returns how many. */
  'runstate.snapshot': { params: Empty, result: z.object({ marked: z.number().int().nonnegative() }) },
  /** IDX-77: end a terminal handoff: close that terminal tab, read back its turns, restart the chat's CLI. */
  'session.returnToChat': { params: ById, result: Session },
  /**
   * IDX-304: the chat's turns read straight from the CLI's own saved transcript, right now (for "Copy session as Markdown").
   * Read-only: the store, markers, the chat's process and the terminal are untouched. `available: false` = nothing to read
   * (no CLI session yet, or a CLI whose history IDX cannot read); the caller then uses the stored turns.
   */
  'session.transcript': { params: ById, result: z.object({ available: z.boolean(), messages: z.array(Message) }) },
  /** IDX-77: a terminal branched the chat; keep the chat's branch instead (a new chat forked at the chat's last turn). */
  'session.keepChatBranch': { params: z.object({ id: Id, messageId: Id }), result: Session },
  /** IDX-375: the CLI has no conversation for this chat; give the same chat a fresh provider session id. */
  'session.startOver': { params: ById, result: Session },
  /** ticket 1865: the CLI refused this chat's sign-in and the person chose to continue: resume once with the permission, send the unsent message once. */
  'session.continueOnSignIn': { params: ById, result: z.object({ session: Session, resent: z.boolean() }) },
  /** FS-12: this chat's own copy could not be made; the person chose to start it in the project folder instead (this chat only). */
  'session.startInFolder': { params: ById, result: Session },
  /** ticket 1878: Undo of Remove on a paused message. `restored: false` = it was sent since, or this host no longer has it. */
  'session.restorePaused': { params: z.object({ id: Id, messageId: Id }), result: z.object({ restored: z.boolean() }) },
  'session.cancelQueued': { params: z.object({ id: Id, messageId: Id }), result: z.object({ cancelled: z.boolean() }) },
  /** IDX-689: Send now on one message already queued with Send. `now`: it goes as Send now (`messageId` = its id now); `read`: the agent took it meanwhile. */
  'session.promoteQueued': { params: z.object({ id: Id, messageId: Id }), result: z.object({ state: z.enum(['now', 'read']), messageId: Id }) },
  /**
   * IDX-665: take back every message still queued for the chat, in order. `redirect` (Esc): sent again at once as ONE message that replaces the
   * running turn (never labelled a stop). `stop` (Stop confirmed): the turn stops and the messages stay in the chat, paused (ticket 1878).
   */
  'session.takeQueued': {
    params: z.object({ id: Id, then: z.enum(['redirect', 'stop']) }),
    result: z.object({ count: z.number().int() }),
  },
  /** ticket 340: the user put the queued messages of a chat in a new order (`order` = the wanted order, ids as shown). `order` back = the queue as it is now (ids change for messages the agent holds); `read` = taken by the agent meanwhile. */
  'session.reorderQueued': { params: z.object({ id: Id, order: z.array(Id) }), result: z.object({ order: z.array(Id), read: z.array(Id) }) },
  /** IDX-63: turn phone access (Remote Control) on/off for one chat; remembered on the chat. */
  'session.setPhoneAccess': { params: z.object({ id: Id, enabled: z.boolean() }), result: PhoneState },
  'session.phoneState': { params: ById, result: PhoneState },
  /** IDX-624: the phone remote (Settings ▸ Phone). Desktop windows only: none of these is on PHONE_REMOTE.methods except `phone.folders`. */
  'phone.status': { params: Empty, result: PhoneRemoteStatus },
  'phone.configure': { params: z.object({ enabled: z.boolean().optional(), lan: z.boolean().optional(), port: z.number().int().min(1024).max(65535).optional(), away: z.string().max(300).nullable().optional(), relay: z.string().max(300).nullable().optional(), bypassFromPhone: z.boolean().optional(), plainHome: z.boolean().optional(), unencryptedHome: z.boolean().optional(), find: z.boolean().nullable().optional(), findPair: z.boolean().optional() }), result: PhoneRemoteStatus },
  /** A fresh one-time code (any earlier unused one stops working). `via` picks the address in the QR. */
  'phone.startPairing': { params: z.object({ via: z.enum(['tailscale', 'lan', 'away', 'relay']) }), result: PhonePairing },
  'phone.revoke': { params: z.object({ deviceId: Id }), result: PhoneRemoteStatus },
  /** Removes every phone and changes the relay room, so each phone has to pair again. */
  'phone.unpairAll': { params: Empty, result: PhoneRemoteStatus },
  /** Review D-4: the code on screen is no longer shown (sheet or page closed, window gone): the Mac drops it and its QR secret at once. */
  'phone.cancelPairing': { params: Empty, result: z.object({ ok: z.literal(true) }) },
  /**
   * IDX-1356: the owner's click on the find prompt: the number he picked (`pick`), or null for "None of these". Only the exchange's own
   * code pairs; a decoy or null ends the request and counts as a refusal (three ignore that phone). Desktop windows only.
   */
  'phone.find.answer': { params: z.object({ id: z.string().min(1).max(64), pick: z.string().regex(/^\d{6}$/).nullable() }), result: PhoneRemoteStatus },
  /** IDX-1356: a phone turned away is no longer ignored (Settings ▸ Phone ▸ Turned away ▸ Clear). Desktop windows only. */
  'phone.find.clear': { params: z.object({ id: z.string().min(1).max(64) }), result: PhoneRemoteStatus },
  /** IDX-1356 R4-10: Esc or "Not now" on the find prompt: the request ends, not counted as a refusal (desktop only). */
  'phone.find.later': { params: z.object({ id: z.string().min(1).max(64) }), result: PhoneRemoteStatus },
  /** Folders a phone may add as a project (subfolders of the folders that hold projects; never the whole disk). */
  'phone.folders': { params: Empty, result: z.array(PhoneFolder) },
  /**
   * IDX-624 S2: a phone's alerts. From a phone the gateway sets `deviceId` to the calling phone's own (PHONE_REMOTE.deviceScoped) and
   * `origin` to the page's checked Origin (the VAPID subject); Settings ▸ Phone calls get / set / test with the device it shows.
   */
  /** IDX-747 P6: the phone's Usage glance (read-only; `enabled: false` while Labs ▸ Phone usage is Off). */
  'phone.usage': { params: Empty, result: PhoneUsage },
  /**
   * IDX-1335 (finding 5): a step-up challenge for Run without asking from this phone, bound to the action and its target (chat, project,
   * permission, or `new` for a quick chat). `message` (base64) is what the phone's registered key signs after Face ID; the signature comes
   * back as `stepUp: { id, signature }` on that one call. Refused while the Mac's switch is off.
   */
  'phone.stepUp.start': {
    params: z.object({ deviceId: Id, action: z.enum(['setMode', 'create', 'quickStart', 'answer']), target: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) }),
    result: z.object({ id: z.string(), message: z.string(), actionText: z.string(), expiresAtSec: z.number().int(), macId: z.string() }),
  },
  /** Ticket 1819: the calling phone asks the Mac to remove its own device row (the guard sets `deviceId` to the caller). Answers before the socket is closed. */
  'phone.forgetSelf': { params: z.object({ deviceId: Id }), result: z.object({ ok: z.literal(true) }) },
  'phone.alerts.get': { params: z.object({ deviceId: Id }), result: PhoneAlerts },
  'phone.alerts.set': {
    params: z.object({ deviceId: Id, enabled: z.boolean().optional(), kinds: PhoneAlertKinds.partial().optional(), reset: z.literal(true).optional() }),
    result: PhoneAlerts,
  },
  /** `subscription` is the channel's own shape (webpush: `PushSubscription.toJSON()`, checked by the host's channel); default channel webpush. */
  'phone.alerts.subscribe': {
    params: z.object({ deviceId: Id, channel: PhonePushChannel.optional(), subscription: z.record(z.string(), z.unknown()), origin: z.string().max(512).optional() }),
    result: PhoneAlerts,
  },
  /** No `channel` = every channel of this phone. */
  'phone.alerts.unsubscribe': { params: z.object({ deviceId: Id, channel: PhonePushChannel.optional() }), result: PhoneAlerts },
  /** Sends one test alert to that phone now; `status` is the push service's answer (0 = not sent). */
  'phone.alerts.test': { params: z.object({ deviceId: Id }), result: z.object({ sent: z.boolean(), status: z.number().int() }) },
  /** IDX-1134: Android (FCM via an Expo push token). Refused unless the phone advertised `alerts-fcm`. */
  'phone.alerts.fcm.get': { params: z.object({ deviceId: Id }), result: PhoneFcmAlerts },
  'phone.alerts.fcm.subscribe': { params: z.object({ deviceId: Id, subscription: PhoneFcmSubscription }), result: PhoneFcmAlerts },
  'phone.alerts.fcm.unsubscribe': { params: z.object({ deviceId: Id }), result: PhoneFcmAlerts },
  /** ticket 1887: a side question about one Claude chat. Nothing is added to the chat. A new one for the same chat cancels the one before. */
  'session.sideAsk': {
    params: z.object({
      id: Id, requestId: Id, question: z.string().min(1).max(SIDE_QUESTION.maxQuestionChars),
      history: z.array(z.object({ question: z.string().max(SIDE_QUESTION.maxQuestionChars), response: z.string().max(SIDE_QUESTION.maxAnswerChars) })).max(SIDE_QUESTION.maxHistory),
    }),
    /** `cancelled` = stopped by `session.sideCancel` or a newer question. */
    result: z.object({ answer: z.string().nullable(), synthetic: z.boolean(), cancelled: z.boolean() }),
  },
  'session.sideCancel': { params: z.object({ id: Id, requestId: Id }), result: z.object({ ok: z.literal(true) }) },
  /** IDX-662: what IDX measured for the whole chat (every turn in the database, not just the loaded page). */
  'session.measured': { params: ById, result: ChatMeasured },
  /** IDX-705 O1: the recap card's quotes and counts for one chat (stored rows only, no model). */
  'session.recap': { params: ById, result: ChatRecap },
  /** IDX-674 P0: the chat's latest finished answer (spoken-length summary, files changed, diff id); null = no answer yet or a turn is running. */
  'session.result': { params: ChatResultParams, result: ChatResult.nullable() },
  /** IDX-674 P0: what finished while you were away: the latest answer of each live chat that finished since `since`, newest first. */
  'session.results': { params: ChatResultsParams, result: z.array(ChatResult) },
  /** IDX-705 O2: up to 3 recent chats that look like the same work as the New chat text (ticket, branch, then words). */
  'session.suggest': { params: SuggestParams, result: z.array(ChatSuggestion) },
  /** IDX-705 O4: chats that merged their own pull request (`gh pr merge` that did not fail). */
  'session.mergedPrs': { params: z.object({}), result: z.array(MergedChat) },
  /** IDX-460 A1: the chat memory record of one chat, or a project's roll-up (IDX-625 interface `context.read`). Read only. */
  'context.read': { params: ContextReadParams, result: ContextRecord },
  /** IDX-460: a line the person (or a later feature) adds to a chat's record (IDX-625 interface `context.append`). Marked `user`. */
  'context.append': { params: ContextAppendParams, result: ContextEntry },
  /** IDX-460 A2: edit a line's text (marked "edited by you", never overwritten by IDX again) or pin / unpin it. */
  'context.update': { params: ContextUpdateParams, result: ContextEntry },
  /** IDX-460 A2: delete a line. An observed line stays deleted: IDX does not bring it back from the chat. */
  'context.remove': { params: z.object({ entryId: Id }).strict(), result: z.object({ ok: z.literal(true) }) },
  /** IDX-460: rebuild a chat's record from its stored rows now (Labs switch permitting); returns the record. */
  'context.refresh': { params: z.object({ chatId: Id }).strict(), result: ContextRecord },
  /** IDX-460 A3: the hand-off pack of a chat (record lines with sources + last turns verbatim + transcript path), capped at `CHAT_FORK.budgetChars`. */
  // IDX-1269: `before` = only the turns before that message (the app's "start again from here" for agents that cannot rewind).
  'context.pack': { params: z.object({ chatId: Id, before: Id.optional(), toProfileId: Id.optional() }).strict(), result: ForkPack },
  /** IDX-460 A3: record that `childId` was forked from `parentId` (both records get a link line; `context.forks` lists them). */
  'context.linkFork': { params: z.object({ parentId: Id, childId: Id }).strict(), result: z.object({ ok: z.literal(true) }) },
  'context.forks': { params: z.object({ chatId: Id }).strict(), result: ForkLinks },
  /** Ticket 757 slice 3: Details ▸ Layers. Read only. Refused while Labs ▸ Context layers is off. */
  'context.layers': { params: ContextLayersParams, result: ContextLayers },
  /** IDX-63: Claude Code conversations in a project folder (or every IDX project) that IDX could open. */
  'session.terminalChats': {
    params: z.object({ projectId: ProjectId.optional(), limit: z.number().int().positive().optional(), recentOnly: z.boolean().optional() }),
    result: z.array(TerminalChat),
  },
  /** IDX-63: open a terminal chat in IDX (its history is read from the transcript; the next send continues it). */
  'session.importTerminal': { params: z.object({ projectId: ProjectId, providerSessionId: Id, permissionMode: PermissionMode.optional() }), result: Session },
  /** IDX-716: chats each CLI saved for this project's folder, started outside IDX (newest first). `refresh` reads the stores again now. */
  'outside.list': { params: z.object({ projectId: ProjectId, refresh: z.boolean().optional(), includeHidden: z.boolean().optional() }).strict(), result: OutsideList },
  /** IDX-716: one of them, read-only (text of the newest messages). */
  'outside.preview': { params: OutsideRef, result: OutsidePreview },
  /** IDX-716: adopt it: an IDX chat whose next send resumes the CLI's own conversation in the same folder. A chat IDX already holds is returned. */
  'outside.open': { params: OutsideRef.extend({ permissionMode: PermissionMode.optional() }), result: Session },
  /** IDX-716: hide it from the list (or show it again). Nothing is deleted. */
  'outside.hide': { params: OutsideRef.extend({ hidden: z.boolean() }), result: OutsideChat.nullable() },
  /**
   * IDX-920: Past chats. Every chat the CLIs saved on this Mac (any folder), in a read-only word index of its own. `recall.search` returns one row per
   * chat (repeats folded under it, agent work ranked lower); `recall.read` the messages around a hit (capped, secrets removed); `recall.rebuild` drops the
   * index and reads every store again. Nothing here writes to a CLI's files.
   */
  'recall.search': { params: RecallSearchParams, result: z.array(RecallHit) },
  /** IDX-1165: the same chats newest first with no query (the Projects page's Past chats tab), paged by `before`. */
  'recall.recent': { params: RecallRecentParams, result: z.array(RecallHit) },
  /** IDX-1405: Past chats grouped by folder (read-only, from the same index). */
  'recall.folders': { params: RecallFoldersParams, result: z.array(RecallFolder) },
  /** IDX-1555: one count per folder from the index (no store walk): the Projects table and the project cards. */
  'recall.counts': { params: z.object({}), result: RecallCounts },
  'recall.read': { params: RecallReadParams, result: RecallRead },
  'recall.status': { params: z.object({}), result: RecallStatus },
  'recall.rebuild': { params: z.object({}), result: RecallStatus },
  /** IDX-62: stop one running task of the chat (a subagent, a background shell or monitor). Claude chats only. */
  /** ticket 200: SDK backgroundTasks(): a running foreground task (or all) continues in the background, like Ctrl+B. `moved: false` = it was not running in the foreground. */
  'session.moveToBackground': { params: z.object({ id: Id, toolUseId: z.string().min(1).optional() }), result: z.object({ moved: z.boolean() }) },
  'session.stopTask': { params: z.object({ id: Id, taskId: Id }), result: Ok },
  /**
   * IDX-399: the last lines of a running background job's output. The host finds the file itself (the SDK's output file, or the log a
   * detached job writes to) and reads only a file in the project or a scratch folder; `lines` is empty when there is nothing to show yet.
   * `reason` says why there is none: `no_file` (the job reports no output file), `refused` (outside the allowed places), `unreadable`.
   */
  'session.jobTail': {
    /** IDX-1410: `full` = the log view in Details: the same file under the same rules, up to `BACKGROUND_JOBS.logLines` lines, blank lines kept. */
    params: z.object({ id: Id, taskId: Id, full: z.boolean().optional() }),
    result: z.object({
      lines: z.array(z.string()),
      reason: z.enum(['no_file', 'refused', 'unreadable']).optional(),
      /** IDX-1410: the file is longer than what was read; `lines` is its end. */
      truncated: z.boolean().optional(),
      /** IDX-758: latest processor sample for this job's pid (and its process group when it leads one). Absent until the poll has seen it. */
      cpu: z.object({ pct: z.number().nonnegative(), quietMs: z.number().int().nonnegative() }).optional(),
    }),
  },
  /**
   * Maps to the driver contract's `PermissionAnswer`. `message`: a deny's reason (Claude reads it). `answers`:
   * AskUserQuestion answers keyed by question text. `mode`: an allow that also switches the chat's permission mode
   * (plan approval: "Approve and auto-accept edits" → accept-edits, "Approve and ask for each edit" → ask).
   */
  'session.answerPermission': {
    params: z.object({
      id: Id, permissionId: Id, decision: PermissionDecision,
      message: z.string().max(PERMISSION_ANSWER.messageMaxChars).optional(),
      answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
      mode: PermissionMode.optional(),
      /** IDX-234: the reply to an MCP elicitation (decision allow = accept, deny = decline; `cancel` closes it unanswered). */
      elicitation: ElicitationAnswer.optional(),
      /** IDX-1183: where the answer came from, for the quiet decision line in the transcript. Set by the host for a phone and for another chat (Act for me); absent = this Mac. */
      via: z.enum(['mac', 'phone', 'agent', 'sidebar']).optional(),
      /** IDX-1185: set by the phone gateway from the paired device, never trusted from the client. */
      phoneName: z.string().min(1).max(60).optional(),
      phonePath: z.enum(['tailscale', 'lan', 'away', 'relay']).optional(),
    }),
    result: Permission,
  },
  /** ticket 202: change a chat's effort / fast mode / output style; `null` goes back to the CLI default. Applied to the running CLI, kept on the chat. */
  'session.setChatOptions': {
    params: z.object({ id: Id, effort: EffortId.nullable().optional(), fastMode: z.boolean().nullable().optional(), outputStyle: z.string().min(1).max(100).nullable().optional(), autoCompactWindow: ChatOptions.shape.autoCompactWindow.unwrap().nullable().optional() }),
    result: Session,
  },
  /** ticket 202: what the chat's CLI reports: styles, fast-mode state and why not. Empty until the CLI has started. */
  'session.chatOptionsInfo': {
    params: ById,
    result: z.object({ outputStyle: z.string().optional(), availableOutputStyles: z.array(z.string()), fastModeState: z.enum(['off', 'cooldown', 'on']).optional(), fastModeDisabledReason: z.string().optional(), summariseWaits: z.enum(['phone', 'task', 'scheduled']).optional() }),
  },
  'session.setModel': { params: z.object({ id: Id, model: z.string().min(1) }), result: Session },
  /** IDX-1113: `phoneName` is set by the phone gateway when a phone turns Run without asking on (the chat gets one line saying so). */
  'session.setMode': { params: z.object({ id: Id, mode: PermissionMode, phoneName: z.string().min(1).max(60).optional() }), result: Session },
  'session.rename': { params: z.object({ id: Id, title: z.string().min(1) }), result: Session },
  /** IDX-1132: summarise one chat now. Does not throw when the engine is off or fails. */
  'session.smartSummarise': {
    params: z.object({ id: Id }),
    result: z.object({ status: z.enum(['ok', 'off', 'failed', 'capped', 'busy', 'empty']), session: Session.optional() }),
  },
  /** IDX-1553: the chat models the local Ollama has installed (a GET to the loopback address; nothing is pulled). `reachable` false = it did not answer. */
  'session.smartModels': {
    params: z.object({}).strict(),
    result: z.object({ reachable: z.boolean(), models: z.array(z.object({ name: z.string(), size: z.number().optional() })) }),
  },
  'session.archive': { params: ById, result: Session },
  /** IDX addition (Settings ▸ Archive): back in the sidebar, not live (the next send resumes it); its project is un-archived too. */
  'session.unarchive': { params: ById, result: Session },
  /** IDX addition: pinned sessions float to the top of their sidebar group and never settle. */
  'session.setPinned': { params: z.object({ id: Id, pinned: z.boolean() }), result: Session },
  /** IDX addition: history page (ascending) + unresolved permissions. Cursor = oldest loaded (beforeTs, beforeId). */
  'session.messages': {
    params: z.object({ id: Id, beforeTs: Timestamp.optional(), beforeId: Id.optional(), limit: z.number().int().positive().max(1000).optional() }),
    result: z.object({ messages: z.array(Message), pendingPermissions: z.array(Permission) }),
  },

  /** IDX additions (subsystem D): `/` menu, model picker, per-turn diff. */
  'session.commands': {
    /** IDX-45: no project (Home) → the last list seen anywhere. */
    params: z.object({ projectId: ProjectId.optional(), sessionId: Id.optional(), /** ticket 1925: a draft's CLI; only Claude has the cached list. */ kind: SessionKind.optional() }),
    result: z.array(SlashCommand),
  },
  'session.models': {
    params: z.object({ profileId: Id.optional(), sessionId: Id.optional() }),
    result: z.array(ModelInfo),
  },
  'session.diff': { params: z.object({ sessionId: Id, messageId: Id }), result: z.array(FileDiff) },
  /**
   * IDX addition (audit Later): revert one file of a turn (or one hunk, by its index in that file's patch) to its
   * pre-turn content. Conflict when the file changed since the turn; NotFound for an unknown turn, path or hunk.
   */
  'session.revert': {
    params: z.object({
      sessionId: Id, messageId: Id, path: z.string().min(1), hunk: z.number().int().nonnegative().optional(),
      /** ticket 1918: `FileDiff.nowHash` of the diff on screen. */
      nowHash: z.string().optional(),
      /** IDX-1166: `turn` (default) = against the turn's copies; `commit` = against HEAD in the chat's folder (`messageId` is then ignored: pass the latest turn's). */
      scope: z.enum(['turn', 'commit']).optional(),
      /** IDX-1166: the hunk's `FileDiff.hunkHashes` entry; refused (Conflict) when the diff changed since the owner saw it. */
      hunkHash: z.string().min(1).optional(),
    }),
    result: z.object({
      path: z.string(), reverted: z.enum(['file', 'hunk']),
      /** IDX-1166: pass to `session.revertUndo` to put back the bytes this revert replaced. */
      undoToken: z.string().min(1).optional(),
    }),
  },
  /** IDX-1166: "Undo revert": puts back what a revert replaced, only while the file still equals what the revert wrote (else Conflict). */
  'session.revertUndo': { params: z.object({ sessionId: Id, undoToken: z.string().min(1) }), result: z.object({ path: z.string() }) },
  /**
   * IDX-1166: the files of one scope of the Changes view. `turn` = the per-turn copies (else the shadow store); `commit` = git in the chat's folder
   * against HEAD; `chat` = the shadow store from before the chat's first turn to now. A scope that cannot be shown answers `unavailable` with the reason.
   */
  'session.changes': { params: SessionChangesParams, result: SessionChangesResult },
  /** IDX-1166: the owner's review of this chat: accepted marks, comment drafts, the note waiting for the next message, fix sends, the ship hold. */
  'review.get': { params: z.object({ sessionId: Id }), result: ReviewGetResult },
  /** IDX-1166: mark a file or one hunk reviewed (`on: false` removes the mark). Touches no git and no file. */
  'review.accept': { params: z.object({ sessionId: Id, path: z.string().min(1), hunkHash: z.string().min(1).optional(), on: z.boolean() }), result: Empty },
  /** IDX-1166: add, edit, delete, resolve or reopen a line comment. Nothing is sent. Answers the comment. */
  'review.comment': { params: ReviewCommentParams, result: ReviewComment },
  /** IDX-1166: send drafts to the agent as ONE message (text = `REVIEW.copy.commentsMessage`, plus a `review_comments` part). */
  'review.sendComments': { params: z.object({ sessionId: Id, ids: z.array(Id).min(1).max(200), delivery: z.enum(['queue', 'now']).optional() }), result: z.object({ messageId: Id }) },
  /** IDX-1166: branch, upstream, ahead/behind, dirty count and last commit of the chat's folder (the ship bar). `repo: false` = not a git folder. */
  'git.status': { params: z.object({ sessionId: Id }), result: GitStatus },
  /** IDX-1166: what the Commit sheet shows: files with ticks, the secret check, the drafted message, the branch rule. Changes nothing. */
  'git.commitPlan': { params: z.object({ sessionId: Id }), result: CommitPlan },
  /** IDX-1166: commit only `paths` (optionally on a new branch). Refused without `confirmProtected` on a protected branch and without `secretsReviewed` with findings. */
  'git.commit': { params: GitCommitParams, result: z.object({ sha: z.string(), branch: z.string() }) },
  /** IDX-1166: "Undo commit" (`reset --soft HEAD~1`), only while HEAD is `sha` and it is not pushed. */
  'git.undoCommit': { params: z.object({ sessionId: Id, sha: z.string().min(7).max(64) }), result: Empty },
  /** IDX-1166: rename the chat copy's branch before its first push. */
  'git.renameBranch': { params: z.object({ sessionId: Id, name: z.string().min(1).max(200) }), result: z.object({ branch: z.string() }) },
  /** IDX-1166: what the Ship sheet shows (remote, visibility, base, commits, drafted title and body). Changes nothing. */
  'pr.plan': { params: z.object({ sessionId: Id }), result: PrPlan },
  /** IDX-1166: push the branch and open the pull request (two exact commands, shown to the owner first). */
  'pr.create': { params: PrCreateParams, result: PrInfo },
  /** IDX-1166: the PR and its checks as last polled; null = no PR. */
  'pr.checks': { params: z.object({ sessionId: Id }), result: PrChecksResult.nullable() },
  /** IDX-1166: exactly what the agent will be told about the failing checks (`REVIEW.copy.failureReport`). */
  'pr.failureReport': { params: z.object({ sessionId: Id }), result: z.object({ text: z.string(), failing: z.number().int().nonnegative() }) },
  /** IDX-1166: send the failure report to the agent as one message; sets the ship hold and counts the send. */
  'pr.sendFailure': { params: z.object({ sessionId: Id, /** IDX-1166 lane C: the owner answered "The agent has tried 3 times on this PR. Send again?" (needed from the 3rd send). */ confirmThird: z.boolean().optional(), /** IDX-1183: ids of draft review comments to send in the same message (one send for everything waiting). */ withComments: z.array(Id).optional() }), result: z.object({ messageId: Id }) },
  /** IDX-1166: `gh run rerun <id> --failed` for the failing checks (spends GitHub Actions minutes; asked first). */
  'pr.rerunFailed': { params: z.object({ sessionId: Id }), result: Empty },
  /** IDX-1166: "Let the agent push": `on: true` holds the agent's own push and PR writes (also in Bypass), `false` lets them through. */
  'pr.shipHold': { params: z.object({ sessionId: Id, on: z.boolean() }), result: Empty },
  /**
   * IDX addition (audit Later): MCP servers as a running Claude session sees them (they come from the user's Claude
   * Code config). The given session when it runs, else any running Claude session; `sessionId` null = none runs.
   */
  'mcp.status': {
    params: z.object({ sessionId: Id.optional() }),
    result: z.object({ sessionId: Id.nullable(), servers: z.array(McpServer) }),
  },
  /** ticket 201: SDK `reconnectMcpServer`; resolves with the fresh list (the server's new state) or rejects with the CLI's reason. */
  'mcp.reconnect': { params: z.object({ sessionId: Id, name: z.string().min(1) }), result: z.object({ sessionId: Id, servers: z.array(McpServer) }) },
  /** ticket 201: SDK `toggleMcpServer`; same result. */
  'mcp.toggle': { params: z.object({ sessionId: Id, name: z.string().min(1), enabled: z.boolean() }), result: z.object({ sessionId: Id, servers: z.array(McpServer) }) },
  /** Ticket 203: Settings > Connections. Read-only. It does not sign in, install, pair, or change a server. */
  'connections.overview': { params: Empty, result: ConnectionsOverview },
  /**
   * IDX-537: what fills a chat's context window. Claude: read from the running CLI on demand (`getContextUsage` full detail); other CLIs answer
   * their `level` (CONTEXT_MAP.cli) with no slices. Never starts a process and never sends a prompt.
   */
  'session.contextMap': { params: z.object({ sessionId: Id }), result: ContextMap },
  /** Ticket 757: the last context snapshot and the diff against the one before it. Null when Labs does not allow the chat. */
  'session.contextChanges': { params: z.object({ sessionId: Id }), result: ContextChangesView.nullable() },
  /** Ticket 757 slice 2: rule flags for a compaction summary or a hand-off pack. Empty when the Labs switch is off. */
  'session.contextReview': { params: ContextReviewParams, result: ContextReviewResult },
  /** IDX-239: what the CLI loaded for a chat (memory files, hooks, skills, agents, commands). Never starts a process, never sends a prompt. */
  'session.cliLoaded': { params: z.object({ sessionId: Id }), result: CliLoaded },
  /** IDX-350: the project's earlier prompts, newest first, distinct, across all its chats (Up and Ctrl+R in the message box). */
  'prompt.history': {
    params: z.object({ projectId: ProjectId, limit: z.number().int().positive().max(PROMPT_HISTORY.maxLimit).optional() }),
    result: z.array(z.string()),
  },
  /** IDX addition (audit Later): full-text search over message text in sessions that are not archived. */
  'session.search': {
    params: z.object({
      query: z.string().trim().min(SEARCH.minQueryChars).max(SEARCH.maxQueryChars),
      limit: z.number().int().positive().max(SEARCH.maxLimit).optional(),
      /** Explicit filters win over the same prefix typed in `query`. All optional, so an older caller still parses. */
      projectId: ProjectId.optional(),
      /** ticket 1936: one chat only (⌘F on a long chat: its messages that are not on screen). */
      sessionId: Id.optional(),
      agent: z.string().trim().min(1).max(40).optional(),
      accountId: Id.optional(),
      since: z.number().int().nonnegative().optional(),
      until: z.number().int().nonnegative().optional(),
      hasFiles: z.boolean().optional(),
      needsYou: z.boolean().optional(),
      /** ticket 1941: All chats. One hit per chat, chats only, up to `SEARCH.perChatLimit`. Mac windows only (the phone guard drops it). */
      perChat: z.boolean().optional(),
      /** ticket 1941: only these projects (All chats of the chats with no project). Mac windows only. */
      projectIds: z.array(ProjectId).optional(),
    }),
    result: z.array(SessionSearchHit),
  },
  /** ticket 2004: ⌘F on a long chat: how often `query` occurs in each stored message of one chat, oldest first. Mac windows only. */
  'session.find': {
    params: z.object({ sessionId: Id, query: z.string().trim().min(SEARCH.minQueryChars).max(SEARCH.maxQueryChars) }),
    result: z.array(z.object({ messageId: Id, ts: Timestamp, n: z.number().int().positive() })),
  },
  /** Files a chat wrote (reports, pictures, pages, documents), including the copy kept after the original is removed. */
  'output.list': {
    params: z.object({ projectId: ProjectId.optional(), query: z.string().max(200).optional() }),
    result: z.array(OutputFile),
  },
  'output.preview': {
    params: z.object({ id: Id }),
    result: OutputPreview,
  },
  'output.reveal': {
    params: z.object({ id: Id }),
    result: z.object({ ok: z.boolean(), path: z.string().optional() }),
  },
  'output.open': {
    params: z.object({ id: Id }),
    result: z.object({ ok: z.boolean() }),
  },
  'output.continue': {
    params: z.object({ id: Id }),
    result: z.object({ projectId: ProjectId, text: z.string(), name: z.string() }),
  },
  /** IDX-700: the search index's state (Settings > Data, ⌘K). */
  'search.status': { params: z.object({}), result: SearchIndexStatus },
  'search.setEnabled': { params: z.object({ enabled: z.boolean() }), result: SearchIndexStatus },
  /** Empties the index and fills it again in the background. */
  'search.rebuild': { params: z.object({}), result: SearchIndexStatus },

  'terminal.open': { params: TerminalOpenParams, result: TerminalOpenResult },
  'terminal.write': { params: z.object({ terminalId: Id, data: z.string() }), result: Ok },
  'terminal.resize': { params: z.object({ terminalId: Id, cols: Cols, rows: Rows }), result: Ok },
  'terminal.close': { params: z.object({ terminalId: Id }), result: Ok },
  /** IDX-69: run a restored tab's saved launch again (a chat handoff resumes the chat, pausing its driver first). */
  'terminal.rerun': { params: z.object({ terminalId: Id, again: z.boolean().optional() }), result: Ok },
  /** IDX-321: Clear terminal: the host forgets the tab's replay and saved scrollback too (the program is never touched). */
  'terminal.clear': { params: z.object({ terminalId: Id }), result: Ok },
  /** IDX-53: the command running in the tab's foreground (null at the prompt): ⌘W / × warn before stopping it. */
  'terminal.foreground': { params: z.object({ terminalId: Id }), result: z.object({ command: z.string().nullable() }) },

  'files.tree': { params: FilesTreeParams, result: FilesTreeResult },
  'files.read': { params: FilesReadParams, result: FilesReadResult },
  /** Refcounted per root; `watching` is whether the root is still watched after this call. */
  'files.watch': { params: FilesWatchParams, result: FilesWatchState },
  /** IDX-512: the folders this view has open (project-relative); the host watches the root level plus these, within FILES.watchDirBudget. */
  'files.watchDirs': { params: FilesWatchDirsParams, result: FilesWatchState },
  /** Ticket 1788: a HEIC / TIFF picture as a PNG (the Mac's own sips, a scratch file that is deleted at once). */
  'files.convertImage': { params: FilesConvertImageParams, result: FilesConvertImageResult },
  /** Ticket 1783: `git status` of the project (read only, cached by the host); the tree's colours and letters. */
  'files.gitStatus': { params: FilesGitStatusParams, result: FilesGitStatusResult },
  /** IDX addition: Open in Finder / Cursor (spec §9). */
  'files.reveal': { params: FilesRevealParams, result: Ok },

  'attention.list': { params: Empty, result: z.array(Attention) },
  'attention.dismiss': { params: z.object({ sessionId: Id }), result: Ok },
  /** ticket 1879: give a quiet chat its New reply mark again. Refused (nothing changes) for a chat that works or waits on the person. */
  /** ticket 1918: the finished reply was in front of the person: the unread mark goes, the result stays to review. */
  'attention.seen': { params: z.object({ sessionId: Id }), result: Ok },
  'attention.markUnread': { params: z.object({ sessionId: Id }), result: Ok },
  /** IDX-729 (Labs ▸ Orchestration): child chats under a main chat. `board` is read-only; `delegate` starts or queues one child (or asks first); `stop` ends one child; `collect` returns the stored result. */
  'orchestration.board': { params: z.object({ mainId: Id }), result: OrchBoard },
  'orchestration.delegate': { params: OrchDelegateParams, result: OrchDelegateResult },
  'orchestration.stop': { params: z.object({ childId: Id }), result: Ok },
  'orchestration.collect': { params: z.object({ childId: Id }), result: OrchRow },
  /** Merge a finished worker's branch into the lead's folder (no push), then remove the worker's copy. A conflict leaves nothing half merged. */
  'orchestration.bringIn': { params: z.object({ childId: Id, asUncommitted: z.boolean().optional() }), result: OrchBringIn },
  /** Send a note to one worker. A worker that has not started yet is refused. */
  'orchestration.note': { params: z.object({ childId: Id, text: z.string().min(1).max(4_000) }), result: Ok },
  /** Stop every worker of this chat that has not finished. Does not start the next queued one. */
  'orchestration.stopAll': { params: z.object({ mainId: Id }), result: Ok },
  /** Start the same task again, as a new worker. */
  'orchestration.rerun': { params: z.object({ childId: Id, confirmQuota: z.boolean().optional(), allowMetered: z.boolean().optional() }), result: OrchDelegateResult },
  /** The per-chat switch. On lets this chat start workers. */
  'orchestration.setLead': { params: z.object({ mainId: Id, on: z.boolean() }), result: z.object({ on: z.boolean() }).strict() },
  /** Workers that are queued or already need you, newest first. Read-only. */
  'orchestration.waiting': { params: Empty, result: OrchWaiting },
  /** Every started worker with its lead chat, newest first. Read-only; the sidebar nests worker rows from it. */
  'orchestration.links': { params: Empty, result: OrchLinks },
  /** IDX-698: snoozed chats (a time, or until the chat replies). Kept in the host database; `snooze.changed` follows every change. */
  /** IDX-522: the lessons ledger (Labs ▸ Lessons). On demand only; entries are never deleted. */
  'lesson.search': { params: LessonSearchParams, result: z.array(Lesson) },
  'lesson.add': { params: LessonAddParams, result: Lesson },
  'lesson.update': { params: LessonUpdateParams, result: Lesson },
  'lesson.setStatus': { params: LessonSetStatusParams, result: Lesson },
  'lesson.check': { params: LessonCheckParams, result: z.array(LessonConflict) },
  'lesson.context': { params: LessonContextParams, result: LessonContextResult },
  /**
   * Ticket 800, IDX-897: one Continue when this chat's limit resets, kept in the host database (a restart re-arms it). `arm` is the
   * person's tick (it replaces any earlier one for the same chat); `clear` cancels it. `at` is the reset time in ms; a time in the past or
   * too far ahead is refused. `limitResume.changed` follows every change.
   */
  'limitResume.list': { params: Empty, result: z.array(LimitResume) },
  'limitResume.arm': { params: LimitResumeArmParams, result: LimitResume },
  'limitResume.clear': { params: z.object({ sessionId: Id }), result: Ok },
  /** IDX-1899: chats the host will carry on after a passing error (in memory only), and Cancel. `passingRetry.changed` follows every change. */
  'passingRetry.list': { params: Empty, result: z.array(z.object({ sessionId: Id, at: Timestamp })) },
  'passingRetry.cancel': { params: z.object({ sessionId: Id }), result: Ok },
  /**
   * IDX-1113: the update centre's agent rows. `get` answers from what the host last looked up (`fresh` looks again); `run` starts the agents'
   * own updates one after the other and answers at once with the state (`agentUpdates.changed` follows every step). Nothing runs without `run`.
   */
  'agentUpdates.get': { params: AgentUpdatesGetParams, result: AgentUpdatesState },
  'agentUpdates.run': { params: AgentUpdatesRunParams, result: AgentUpdatesState },
  'agentUpdates.undo': { params: AgentUpdatesUndoParams, result: AgentUpdatesState },
  /** Installed against newest, including agents that are already current. */
  'agentUpdates.inventory': { params: Empty, result: z.array(AgentInventoryRow) },
  /** Agents added by command. `list` is what is saved; `catalog` is the public registry; `add` stores a row and does not download. */
  'acpAgents.list': { params: Empty, result: z.array(AcpAgentRow) },
  'acpAgents.catalog': { params: Empty, result: z.array(AcpCatalogRow) },
  'acpAgents.add': { params: AcpAgentsAddParams, result: AcpAgentRow },
  'acpAgents.remove': { params: AcpAgentsRemoveParams, result: Ok },
  /** IDX-1399: programs the chats started on their own (detached agent CLIs and jobs carrying the chat id); `chatAgents.changed` follows every change. */
  'chatAgents.list': { params: Empty, result: z.array(ChatAgentProc) },
  /** IDX-1399: one SIGTERM to one listed program, only when a fresh scan still shows it (same pid, start time and chat). */
  'chatAgents.stop': { params: z.object({ sessionId: Id, pid: z.number().int().positive() }).strict(), result: z.object({ stopped: z.boolean() }) },
  /** IDX-1421: the STATUS.log of one listed program (only the path the host itself found), newest part, redacted. `found` false = nothing read. */
  'chatAgents.readLog': { params: z.object({ sessionId: Id, pid: z.number().int().positive() }).strict(), result: z.object({ found: z.boolean(), text: z.string(), bytes: z.number(), cut: z.boolean() }) },
  'snooze.list': { params: Empty, result: z.array(Snooze) },
  'snooze.set': { params: SnoozeSetParams, result: z.array(Snooze) },
  /** Wake now: the chat is back in its list with the New reply dot (`quiet` = without the dot: Undo of a snooze). */
  'snooze.wake': { params: z.object({ sessionId: Id, quiet: z.boolean().optional() }), result: Ok },
  /** IDX-516: comments the person left on a page of the Browser panel (Labs ▸ Annotate), kept per page address. `add` returns the new row; refused while the switch is Off. */
  'annotate.list': { params: AnnotateListParams, result: z.array(Annotation) },
  'annotate.add': { params: AnnotateAddParams, result: Annotation },
  'annotate.resolve': { params: AnnotateResolveParams, result: Annotation },
  'annotate.remove': { params: AnnotateRemoveParams, result: Ok },

  'window.register': {
    params: z.object({
      id: Id.optional(),
      kind: WindowKind.optional(),
      bounds: Bounds,
      projectIds: z.array(Id).default([]),
      activeProjectId: Id.nullable().default(null),
      layout: PanelLayout.default({}),
    }),
    result: AppWindow,
  },
  'window.saveLayout': {
    params: z.object({
      id: Id,
      kind: WindowKind.optional(),
      bounds: Bounds.optional(),
      projectIds: z.array(Id).optional(),
      activeProjectId: Id.nullable().optional(),
      layout: PanelLayout.optional(),
      /** IDX-576: the push number and renderer change this save already includes. Echoed on `window.changed`; not stored. */
      seq: z.number().optional(),
      rev: z.number().optional(),
    }),
    result: AppWindow,
  },
  /** IDX addition: a closed window leaves the restore set. */
  'window.unregister': { params: ById, result: Ok },
  'window.list': { params: Empty, result: z.array(AppWindow) },

  /** IDX-7: popped-out views (one row per view; none = every view is at home in its project window). */
  'view.list': { params: Empty, result: z.array(View) },
  /**
   * Places a view in `windowId`. One placement per target: when the target is already placed somewhere the existing
   * row comes back untouched with `existing: true` (the caller focuses that window; nothing is ever copied).
   */
  'view.open': {
    params: z.object({ spec: ViewSpec, windowId: Id, homeWindowId: Id.nullable().default(null) }),
    result: z.object({ view: View, existing: z.boolean() }),
  },
  /** Moves a placed view to another window (one row update). */
  'view.move': { params: z.object({ id: Id, windowId: Id }), result: View },
  /** Dock back / close: the row goes; the thing behind it (driver, PTY, file) is untouched. */
  'view.close': { params: ById, result: Ok },
  /** Where a session or terminal is popped out to, or null when it is at home. */
  'view.locate': { params: z.object({ sessionId: Id.optional(), terminalId: Id.optional() }), result: View.nullable() },

  /** IDX additions: host-applied settings (sandbox cleanup). `set` merges a partial update. */
  'settings.get': { params: Empty, result: HostSettings },
  'settings.set': { params: HostSettings.partial(), result: HostSettings },
  /** IDX-932: put settings back to their default (the stored row is removed). Unknown keys are refused. */
  'settings.reset': { params: z.object({ keys: z.array(z.enum(Object.keys(HostSettings.shape) as [keyof typeof HostSettings.shape, ...Array<keyof typeof HostSettings.shape>])).min(1).max(100) }), result: HostSettings },
  /** IDX-547: the working rules as resolved for the user layer, or for a project (project > user > built-in). */
  'rules.get': { params: z.object({ projectId: Id.optional() }), result: WorkingRulesState },
  /** IDX-509: layered defaults for the user layer or a project (project > user > remote > built-in), each item with its source layer. */
  'defaults.get': { params: z.object({ projectId: Id.optional() }), result: LayeredDefaultsState },
  /** IDX-509: set (text) or reset (null) one item in the user layer or a project's layer. */
  'defaults.set': { params: z.object({ projectId: Id.optional(), id: z.string().max(100), text: z.string().max(8000).nullable() }), result: LayeredDefaultsState },
  /** IDX-509: the resolved text per item id for consumers (hand-off template). Built-in text when the Labs switch is off. */
  'defaults.texts': { params: z.object({ projectId: Id.optional() }), result: z.record(z.string(), z.string()) },
  /** IDX-547: what a chat got (system prompt or hidden first message) or will get; shown by "IDX rules: on (view)". */
  'rules.forChat': { params: z.object({ sessionId: Id }), result: ChatRules },
  /** Ticket 487: what writing notes for agents into a project would do (nothing is written). */
  'intel.preview': { params: z.object({ projectId: Id }), result: IntelPreview },
  /** Ticket 487: writes the pointer block and manifests for one project; only while the master switch is on. */
  'intel.apply': { params: z.object({ projectId: Id }), result: IntelPreview },
  /** Ticket 487: takes back what the app added: one project, or all of them when `projectId` is left out. */
  'intel.remove': { params: z.object({ projectId: Id.optional() }), result: IntelRemoveResult },
  /** IDX-47 pre-flight. `ignoreSetting` = Settings ▸ Detect (where would IDX find it on its own?). */
  'claude.check': { params: z.object({ ignoreSetting: z.boolean().optional() }), result: ClaudeCheck },
  /** IDX-38: Gemini pre-flight; `profileId` picks whose env (GEMINI_API_KEY) counts, default the first Gemini profile. */
  /** IDX-459: Cursor pre-flight (found? signed in?). Runs `cursor-agent --version` and `status`; never a login. */
  /** IDX-1167: Codex pre-flight (found? version? signed in?). Runs `codex --version` and `codex login status`; never a login. */
  'codex.check': { params: z.object({ ignoreSetting: z.boolean().optional(), profileId: z.string().optional() }), result: CodexCheck },
  /** IDX-1167: what the Codex gate allows now (switch, live check, allow rules, MCP tools). Read only; starts nothing. */
  'codex.safety': { params: z.object({}), result: CodexSafety },
  /**
   * IDX-1167: THE OWNER'S LIVE CHECK. Records `codexVerified` only when the named Ask first Codex chat really had a write raise an IDX approval,
   * the installed build is at or above the minimum, and no allow rule or MCP tool is in the way. Runs no Codex and sends no prompt itself.
   */
  'codex.verify': { params: z.object({ sessionId: Id }), result: CodexSafety },
  /** IDX-969: Kimi pre-flight (found? signed in?). Runs `kimi --version`; never a login. */
  'kimi.check': { params: z.object({ ignoreSetting: z.boolean().optional(), profileId: z.string().optional() }), result: KimiCheck },
  /** IDX-970: OpenCode pre-flight (found? signed in?). Runs `opencode --version`; never a login. */
  'opencode.check': { params: z.object({ ignoreSetting: z.boolean().optional(), profileId: z.string().optional() }), result: OpenCodeCheck },
  /** Custom OpenAI-compatible providers in OpenCode's config. The key is an env name, never the secret. */
  'opencode.providers': { params: z.object({}), result: z.object({ path: z.string(), providers: z.array(z.object({ id: z.string(), name: z.string(), baseUrl: z.string(), key: z.string(), models: z.array(z.object({ id: z.string(), name: z.string(), context: z.number().optional() })) })) }) },
  'opencode.saveProvider': { params: z.object({ id: z.string(), name: z.string(), baseUrl: z.string(), modelId: z.string(), modelName: z.string().optional(), context: z.number().optional(), keyEnv: z.string().optional() }), result: z.object({ ok: z.boolean(), path: z.string().optional(), error: z.string().optional() }) },
  'cursor.check': { params: z.object({ ignoreSetting: z.boolean().optional(), profileId: z.string().optional() }), result: CursorCheck },
  'dsh.check': { params: z.object({ ignoreSetting: z.boolean().optional() }), result: DshCheck },
  'gemini.check': { params: z.object({ ignoreSetting: z.boolean().optional(), profileId: z.string().optional() }), result: GeminiCheck },
  /** IDX-458: Grok Build pre-flight (installed, version, sign-in as far as it can be known without opening a token). */
  'grok.check': { params: z.object({ ignoreSetting: z.boolean().optional() }), result: GrokCheck },
  /** The host's login-shell environment (PATH etc. every child gets); null before the first resolve. */
  'shellEnv.status': { params: Empty, result: ShellEnvStatus.nullable() },
  /** Re-runs the login shell, re-merges its env and forgets the cached claude/gemini lookups (Settings ▸ Refresh). */
  'shellEnv.refresh': { params: Empty, result: ShellEnvStatus },
  /** IDX-63: what a new chat inherits from ~/.claude/settings.json (mode picker default, phone access, thinking). */
  'claude.defaults': { params: Empty, result: ClaudeDefaults },
  /** IDX-67: host health for Settings ▸ Diagnostics (versions, uptime, memory, running chats). Never content. */
  'diagnostics.info': { params: Empty, result: DiagnosticsInfo },
  /** Ticket 521: warnings and errors in the last hour or day, grouped by message (Labs `diagnostics.health`; read-only over the log files). */
  'health.summary': { params: HealthSummaryParams, result: HealthSummary },
  /** Ticket 521: one chat's timeline, from its stored rows (read-only). */
  'session.timeline': { params: ById, result: ChatTimeline },
  /** IDX-549: backups of idx.db (Settings > Data): the list, the keep count, where they live. */
  'db.status': { params: Empty, result: DbBackupStatus },
  /** IDX-549: Back up now. Takes a consistent copy while the app runs; resolves with the new backup. */
  'db.backupNow': { params: Empty, result: z.object({ backup: BackupInfoSchema }) },
  /** Ticket 1909: Settings > Data > Hide passwords in stored chats: count first, then hide what was counted. Never started by the app or a chat. */
  'hideStored.status': { params: Empty, result: HideStoredState },
  'hideStored.count': { params: Empty, result: HideStoredState },
  'hideStored.apply': { params: Empty, result: HideStoredState },
  'hideStored.stop': { params: Empty, result: HideStoredState },
  /** IDX-549: how many backups to keep; null = Reset to the default. */
  'db.setBackupKeep': { params: z.object({
    keep: z.number().int().min(DB_SAFETY.keep.min).max(DB_SAFETY.keep.max).nullable(),
    shortenDays: z.number().int().min(DB_SAFETY.retention.ageDays.min).max(DB_SAFETY.retention.ageDays.max).nullable().optional(),
  }), result: z.object({ keep: z.number().int(), shortenDays: z.number().int() }) },
  /** IDX-67: per-day aggregate counters (oldest first) and timing stats for the last `days` days. */
  'metrics.week': { params: z.object({ days: z.number().int().min(1).max(OBSERVABILITY.metrics.retentionDays).optional() }), result: MetricsWeek },
  /** IDX-67: an in-app timing measured outside the host (startup, chat switch). */
  'metrics.record': { params: z.object({ timing: z.enum(OBSERVABILITY.timings), ms: z.number().finite().nonnegative().max(3_600_000) }), result: Ok },
  /** IDX-496: the usage ledger's state (recording on/off, rows held, since when). */
  'usage.status': { params: Empty, result: UsageStatus },
  /** IDX-709: the daily real-CLI check: whether it is on and the recent runs (Settings > Diagnostics). */
  'smoke.last': { params: Empty, result: SmokeStatus },
  /** IDX-496: the daily rollup (per CLI x pool x account x model), newest first. */
  /** IDX-747 P5: dollars the CLIs reported for metered accounts today and this month (and for one chat). Turns with no reported cost add nothing, never 0 by guess. */
  'usage.spend': { params: z.object({ sessionId: z.string().optional() }), result: z.object({ dayUsd: z.number(), monthUsd: z.number(), chatUsd: z.number().nullable() }) },
  /** IDX-626: this chat and today from the ledger. Dollars are CLI-reported only; null means not reported. */
  'usage.costBar': { params: z.object({ sessionId: z.string().min(1) }), result: UsageCostBar },
  'usage.daily': { params: z.object({ days: z.number().int().min(1).max(USAGE_LEDGER.dailyMaxDays).optional() }), result: z.array(UsageDailyRow) },
  /** Ticket 1583: one feature opened (a fixed id), for the daily anonymous counts. Counted only while they are on. */
  'signals.feature': { params: z.object({ id: z.enum(SIGNAL_FEATURES) }), result: Ok },
  /** Ticket 1583: today's document as it would be sent (null when the counts are off or nothing is counted yet), so Settings can show it. */
  'signals.pending': { params: z.object({}), result: z.object({ on: z.boolean(), doc: SIGNALS_DOC.nullable() }) },
  /** IDX-1846: the incident record (what went wrong), read-only list and one write for the windows. A code is checked, never free text. */
  'incidents.list': {
    params: z.object({ projectId: z.string().min(1).max(128).optional(), kind: z.enum(INCIDENTS.kinds).optional(), since: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(INCIDENTS.list.maxRows).optional() }),
    result: z.object({ on: z.boolean(), total: z.number().int(), incidents: z.array(IncidentRow) }),
  },
  'incidents.record': {
    params: z.object({ kind: z.enum(INCIDENTS.kinds), code: z.string().max(INCIDENTS.codeMaxChars), sessionId: z.string().min(1).max(128).optional(), projectId: z.string().min(1).max(128).optional() }),
    result: Ok,
  },
  /** IDX-496: a feature event for frecency and the usage timeline (open, switch, terminal, search). Ids only, never content. */
  'usage.event': {
    params: z.object({
      kind: z.enum(USAGE_LEDGER.kinds).exclude(['turn']),
      featureId: z.string().max(USAGE_LEDGER.featureIdMaxChars).regex(USAGE_LEDGER.featureIdPattern),
      projectId: z.string().min(1).optional(),
      sessionId: z.string().min(1).optional(),
    }),
    result: Ok,
  },
  /**
   * IDX-539: frecency (Labs ▸ Frecency). `frecency.record` notes one open (Off or outside a Limited project: nothing is written);
   * `frecency.scores` answers the decayed scores of one kind, best first (Off: empty); `frecency.forget` clears the list (also while Off).
   */
  'frecency.record': { params: z.object({ kind: z.enum(FRECENCY.kinds), key: z.string().min(1).max(FRECENCY.keyMaxChars), projectId: z.string().min(1).optional() }), result: Ok },
  'frecency.scores': { params: z.object({ kind: z.enum(FRECENCY.kinds), limit: z.number().int().min(1).max(FRECENCY.scoresMax).optional() }), result: z.object({ scores: z.array(z.object({ key: z.string(), score: z.number() })), total: z.number().int() }) },
  'frecency.forget': { params: Empty, result: z.object({ removed: z.number().int() }) },
  /** IDX-699: the work that keeps the Mac awake right now (main asks once after it connects; the event keeps it current). */
  'power.keepAwake': { params: Empty, result: KeepAwakeWorkSchema },
  /** IDX-1265: the chats kept awake on purpose (in memory: quitting lets go). With `sessionId` and `on`, turns one on or off first. */
  'power.chatAwake': { params: z.object({ sessionId: Id.optional(), on: z.boolean().optional() }), result: z.object({ ids: z.array(Id) }) },
  /** IDX-412: the safety prefs (Trust levels, Always use Bypass, Bypass confirmations) held by the host. */
  /** IDX-708: Settings ▸ Chats ▸ Beta features: every registered switch with its position (host-owned, stored in the settings table). */
  'labs.get': { params: Empty, result: LabsSnapshot },
  /** IDX-708: move one switch (or its Limited choice); returns the full answer, every window gets `labs.changed`. Never deletes the feature's data. */
  'labs.set': { params: LabsSetParams, result: LabsSnapshot },
  /** Ticket 831: the CLI server's one door (`mcp.call`), Settings' view (`mcp.state`) and Undo for a change a CLI made (`mcp.undo`). The host enforces the switches and the allow-list. */
  'mcp.call': { params: CliBridgeCallParams, result: CliBridgeCallResult },
  'mcp.state': { params: Empty, result: CliBridgeState },
  'mcp.undo': { params: CliBridgeUndoParams, result: CliBridgeState },
  'mcp.memory.decide': { params: MemoryDecideParams, result: CliBridgeState },
  /** IDX-708 rollback kit: what restoring a backup taken at `since` would lose (read only). */
  'rollback.losses': { params: RollbackLossesParams, result: RollbackLosses },
  /** IDX-2057: the starred models and the person's uncensored marks, owned by the host so the Mac and the phones show one list. */
  'modelPicks.get': { params: z.strictObject({}), result: ModelPicks },
  /** IDX-2057: star or unstar one model. Every window and phone gets `modelPicks.changed`. */
  'modelPicks.setStar': { params: ModelPicksSetStar, result: ModelPicks },
  /** IDX-2057: the person's own uncensored mark; `mark: null` = back to automatic. */
  'modelPicks.setMark': { params: ModelPicksSetMark, result: ModelPicks },
  /** IDX-2057: a Mac window hands over what it kept before; a union, so nothing is ever removed. Not for phones. */
  'modelPicks.import': { params: ModelPicksImport, result: ModelPicks },
  'safety.get': { params: Empty, result: SafetyPrefsSnapshot },
  /** IDX-412: change some of them, key by key; returns the full answer. Other windows get `safety.changed`. */
  'safety.set': { params: SafetyPrefsPatch, result: SafetyPrefsSnapshot },
  /** IDX-412: the one-time import of an older build's localStorage values. Host values win; a second call changes nothing. */
  'safety.import': { params: SafetyPrefsLegacy, result: SafetyPrefsSnapshot },
  /** IDX-496: delete every ledger row. */
  'usage.reset': { params: Empty, result: z.object({ deleted: z.number().int().nonnegative() }) },
  /** IDX-496: write every ledger row as JSON to the Downloads folder; returns the file and the row count. */
  /** IDX-747: read plan usage again now, for one account or all (omit `accountId`). Returns one row per account asked; a failure keeps the old figures. */
  'usage.recheck': { params: z.object({ accountId: Id.optional(), reason: z.literal('details').optional() }), result: z.array(UsageRecheckRow) },
  /** IDX-747: stored readings, oldest first (history for pace and trends). */
  'usage.samples': { params: z.object({ accountId: Id.optional(), sinceMs: Timestamp.optional(), limit: z.number().int().min(1).max(USAGE_SAMPLES.listMax).optional() }), result: z.array(UsageSample) },
  /** IDX-747 P4: chats' use of accounts since a time (tokens and cost from the usage ledger, share of the weekly window split from the readings). */
  'usage.helpers': { params: z.object({ chatId: Id }), result: z.array(UsageHelperRow) },
  'usage.eaters': { params: z.object({ sinceMs: Timestamp, accountId: Id.optional() }), result: UsageEaters },
  'usage.export': { params: Empty, result: z.object({ path: z.string(), rows: z.number().int().nonnegative(), /** IDX-1595: the per-reply ledger, one JSON line per reply, beside the file above. */ messagesPath: z.string().optional(), messageRows: z.number().int().nonnegative().optional() }) },
  /** IDX-1595: what replies used (tokens by kind, list-price estimate) over a time range, grouped by agent, account, model, project, work item, day or month. Read only, bounded. */
  'usage.messages.totals': { params: UsageTotalsParams, result: UsageTotals },
  // IDX-1595: the Activity > Usage tab's one question over the per-reply ledger (grouped rows, totals, per-day bars, coverage).
  'usage.messages.activity': { params: UsageLedgerActivityParams, result: UsageLedgerActivity },
  /** IDX-1595: every limit window at its reset: the last percent read before it, when, how many readings (history for "how much headroom went unused"). Read only. */
  'usage.resets': { params: UsageResetsParams, result: z.array(UsageResetRow) },
  /** IDX-1595: the lasting record's health: rows by source and agent, last live row, last file scan, files archived and bytes. Read only. */
  'usage.ledgerHealth': { params: Empty, result: UsageLedgerHealth },
  /** IDX-972: what the ledger's turns used, grouped by day, CLI, project, model or chat, with filters, the period before, and the values for the filter menus. Read only. */
  'usage.activity': { params: ActivityQuery, result: ActivityResult },
  /** Ticket 1526: where the whole-Mac index stands. The first ask starts it (never at host start). */
  'usage.macStatus': { params: z.object({}), result: MacActivityStatus },
  /** IDX-972: the same rows (no row limit) written as CSV or JSON to the Downloads folder; the first lines say the filter and what the numbers cover. */
  'usage.activityExport': { params: ActivityExportParams, result: z.object({ path: z.string(), rows: z.number().int().nonnegative() }) },
  /** ticket 1165 (wave 4): the jobs (/loop, CronCreate, ScheduleWakeup) waiting in the running chats' CLIs, soonest first. Read from each chat's own tool calls; nothing is guessed. */
  'schedule.list': { params: z.object({ sessionId: Id.optional() }), result: ScheduleListResult },
  /** IDX-732: the time ledger's state (recording follows `usageTracking`), how many spans it holds, the idle limit. */
  'time.status': { params: Empty, result: TimeStatus },
  /** IDX-732: "Where did my time go" for [from, to) (local day or week from the renderer): totals, groups, per-day swimlanes, gaps by cause. */
  'time.summary': { params: TimeSummaryParams, result: TimeSummary },
  /** IDX-732: one chat's totals over everything recorded (the chat header tooltip line). */
  /** ticket 506: the Supervisor's current flags per working chat, looked at now. */
  /** "Wait" on a silent chat: not called silent again for `SUPERVISOR.waitMs`. */
  'supervisor.wait': { params: z.object({ sessionId: Id }), result: Ok },
  'supervisor.list': { params: Empty, result: SupervisorList },
  /** IDX-1604: Run watch. ONE list of everything the app started that runs now, with the five rules' flags. Bounded; never scans more than what is live. */
  'running.list': { params: Empty, result: RunList },
  /** IDX-1604: stop one listed thing (a chat's program, a helper, a Worker, a job). The id is a `running.list` id. */
  /** ticket 1792: processor, memory and listening ports of the listed jobs' known pids (read-only; one `ps` and one `lsof` on those pids). */
  'running.resources': { params: Empty, result: RunResources },
  'running.stop': { params: z.object({ id: z.string().min(1).max(300) }).strict(), result: z.object({ stopped: z.boolean() }) },
  /** IDX-1604: remove a stale record (a `leftover` row). Removes only the record; logged. */
  'running.clear': { params: z.object({ id: z.string().min(1).max(300) }).strict(), result: z.object({ cleared: z.boolean() }) },
  'time.session': { params: z.object({ sessionId: Id }), result: TimeSessionTotals },
  /** IDX-732: desktop main's presence sample: seconds since the last keyboard / pointer input, screen locked, Mac asleep, an IDX window in front. */
  'time.presence': {
    params: z.object({ idleMs: z.number().int().nonnegative().max(365 * 86_400_000), locked: z.boolean(), asleep: z.boolean(), appFocused: z.boolean().optional() }),
    result: Ok,
  },
  /** ticket 540: "How I use IDX" for [from, to): feature coverage, rollups, heatmap, hurdles and wins (`on: false` while the Labs switch is Off). */
  'usage.timeline': { params: UsageTimelineParams, result: UsageTimeline },
  /** IDX-732 P5: the Diagnostics history cards for [from, to): turn timeline, needs-you response times, background jobs, releases and updates, share of each day measured. */
  'time.insights': { params: TimeSummaryParams, result: TimeInsights },
  /** IDX-732 P5: desktop main reports a release or update event (started on a version, update found / downloaded / restart asked / failed). Times are the host's. */
  'release.event': { params: z.object({ kind: ReleaseEventKind.exclude(['installed']), version: z.string().min(1).max(64), detail: z.string().max(300).optional() }), result: Ok },
  /** IDX-732: delete every time span (recording stays as the switch has it). */
  'time.reset': { params: Empty, result: z.object({ deleted: z.number().int().nonnegative() }) },
  /** IDX-732: every span as JSON or CSV in the Downloads folder. */
  'time.export': { params: z.object({ format: z.enum(['json', 'csv']) }), result: z.object({ path: z.string(), rows: z.number().int().nonnegative() }) },
  /** IDX-157: the CLI processes IDX runs now, with memory and idle time (Settings ▸ Diagnostics ▸ Running now). */
  'processes.list': { params: Empty, result: RunningProcesses },
  /** IDX-157: stop one chat's CLI now (Diagnostics "Stop"); the conversation is kept and the next message resumes it. */
  'processes.stop': { params: z.object({ sessionId: z.string().min(1) }), result: ReleaseResult },
  /** IDX-232: the chats whose CLI runs now (the rest are stopped: in the list, resumed by the next message). Live changes arrive as `live` events. */
  'session.liveIds': { params: Empty, result: z.array(Id) },
  /** IDX-299: a project tab or window closed: its chats' CLIs stop quietly, never a busy chat (same as ⌘W on a chat). The threads stay. */
  'project.releaseIdle': { params: z.object({ projectIds: z.array(Id).max(200) }), result: z.object({ stopped: z.number().int().nonnegative() }) },
  /** IDX-157: the chat was closed (⌘W): its CLI stops unless it is busy (then it stops once idle). */
  'session.release': { params: ById, result: ReleaseResult },
  /** IDX-1567: which CLI version a running chat started with, and the newer one installed since (nulls = unknown). Reads what the host already holds. */
  'session.runningVersion': { params: ById, result: RunningVersion },
  /** Ticket 625: branch badges for the chats asked (only those on a worktree or a branch other than the usual one). Cached for a few seconds. */
  'branch.badges': {
    params: z.object({ ids: z.array(Id).max(WORKTREE_TASK.maxBadges) }),
    result: z.object({
      badges: z.array(z.object({
        sessionId: Id,
        branch: z.string(),
        worktree: z.boolean(),
        dirty: z.boolean(),
        ahead: z.number().int().nonnegative().nullable(),
        behind: z.number().int().nonnegative().nullable(),
        /** This chat's own copy (made here, or a Try it N ways copy), so it can be removed. */
        copy: z.boolean(),
        /** ticket 1925: the folder of this chat's own copy, where it runs. */
        folder: z.string().optional(),
      })),
    }),
  },
  /** Ticket 625: the project's one setup command (empty = none). */
  'worktree.setupGet': { params: z.object({ projectId: ProjectId }), result: z.object({ command: z.string() }) },
  /** Ticket 625: save or clear (empty) the setup command. One line. */
  'worktree.setupSet': { params: z.object({ projectId: ProjectId, command: z.string().max(WORKTREE_TASK.commandMax + 20) }), result: z.object({ command: z.string() }) },
  /** Ticket 625: what removing this chat's copy would keep (unsaved lines, unpushed commits) and whether a chat in it is working. */
  'worktree.preview': {
    params: ById,
    result: z.object({
      sessionId: Id,
      branch: z.string(),
      path: z.string(),
      dirtyLines: z.array(z.string()),
      unpushed: z.array(z.string()),
      unpushedNote: z.string(),
      working: z.boolean(),
    }),
  },
  /** Ticket 625: save unsaved work onto the branch, remove the copy, keep the branch. Refuses while a chat in it is working. */
  'worktree.remove': { params: ById, result: z.object({ undoId: z.string(), branch: z.string() }) },
  /** Ticket 625: put a removed copy back, within 10 minutes. */
  'worktree.undo': { params: z.object({ undoId: z.string().min(1) }), result: z.object({ restored: z.boolean() }) },
  /** Ticket 804: unmerged files in this chat's copy, and the prompt for the message box. Nothing is sent. */
  'worktree.conflicts': {
    params: ById,
    result: z.object({
      files: z.array(z.object({ path: z.string(), markers: z.number().int().nonnegative() })).max(WORKTREE_TASK.maxConflictFiles),
      prompt: z.string(),
    }),
  },
  /** Ticket 804: chat copies, and the install or build folders an idle one could drop. */
  'worktree.copies': {
    params: Empty,
    result: z.object({
      keepDays: z.number().int().nonnegative().optional(),
      copies: z.array(z.object({
        sessionId: Id,
        title: z.string(),
        branch: z.string(),
        idle: z.boolean(),
        bytes: z.number().int().nonnegative(),
        paths: z.array(z.string()).max(200),
        totalBytes: z.number().int().nonnegative().optional(),
        usedAt: z.number().int().nonnegative().optional(),
        sizePartial: z.boolean().optional(),
      })),
    }),
  },
  /** Ticket 804: delete exactly the folders just listed (relative to the copy). A mismatch deletes nothing. */
  'worktree.reclaim': {
    params: z.object({ id: Id, paths: z.array(z.string().max(500)).max(200) }),
    result: z.object({ freed: z.number().int().nonnegative() }),
  },
  /** The project's include list (defaults when the file is absent). */
  'worktree.includeGet': {
    params: z.object({ projectId: ProjectId }),
    result: z.object({ text: z.string(), saved: z.boolean(), patterns: z.array(z.string()).max(WORKTREE_TASK.seed.maxPatterns) }),
  },
  /** Write the include list into the project. A bad line writes nothing. */
  'worktree.includeSet': {
    params: z.object({ projectId: ProjectId, text: z.string().max(20_000) }),
    result: z.object({ text: z.string(), patterns: z.array(z.string()).max(WORKTREE_TASK.seed.maxPatterns) }),
  },
  /** Merge this chat's copy into the project folder. Nothing is pushed, and the reply names no copy path. */
  'worktree.bringIn': { params: z.object({ id: Id, asUncommitted: z.boolean().optional() }), result: OrchBringIn },
  /** Where the next chat in this project works. Unset reads as the project folder. */
  'worktree.choiceGet': { params: z.object({ projectId: ProjectId }), result: z.object({ mode: z.enum(['copy', 'folder']) }) },
  'worktree.choiceSet': { params: z.object({ projectId: ProjectId, mode: z.enum(['copy', 'folder']) }), result: z.object({ mode: z.enum(['copy', 'folder']) }) },
  /** How many days a finished copy is kept. 0 keeps them. */
  'worktree.keepSet': { params: z.object({ days: z.number().int().min(0).max(WORKTREE_TASK.keep.maxDays) }), result: z.object({ days: z.number().int().nonnegative() }) },
  /** IDX-114 (temporary): Pick projects from Yantra. */
  ...yantraImportMethods,
  /** IDX-169/170: trust levels' folder trust, Always-allow rules, macOS permission guide. */
  ...trustMethods,
  /** IDX-1247: voice notes from the phone (`voice.status` and `voice.transcribe` are phone methods; config is Mac only). */
  ...voiceMethods,
  /** IDX-1113: pictures from a phone (`phone.attachment.put`, `session.image`). */
  ...phoneAttachMethods,
  ...phoneOutputMethods,
  /** One Toolbox for every agent: tool servers, skills, commands and plugins. */
  ...toolboxMethods,
  /** One memory for every agent. The app keeps it. A chat is handed it with no extra step. */
  ...memoryMethods,
  /** Host-owned schedules (a prompt on a cadence). Not `schedule.list`, which reads jobs a chat made inside itself. */
  ...scheduleMethods,
  /** IDX-1587: the work list (threads of work kept outside any chat; state derived from the linked chats). */
  ...workMethods,
  /** IDX-1587 slice 2: the project's master chat. */
  ...masterMethods,
  ...asksMethods,
  /** The app reports what a browser drive did. */
  /** ticket 1879: what the app did with a `ui.openChat`: switched to it, or left the person alone and put a notice up. */
  'ui.openChatResult': { params: z.object({ requestId: Id, outcome: z.enum(['opened', 'noticed']) }), result: Ok },
  'browser.driveResult': { params: BrowserDriveResultParams, result: Ok },
} as const satisfies Record<string, MethodSpec>;

export type MethodName = keyof typeof methods;
/** What callers send (defaults optional). */
export type MethodParams<M extends MethodName> = z.input<(typeof methods)[M]['params']>;
/** What handlers receive (defaults applied). */
export type MethodParamsParsed<M extends MethodName> = z.output<(typeof methods)[M]['params']>;
export type MethodResult<M extends MethodName> = z.output<(typeof methods)[M]['result']>;

export type TerminalOpenParams = z.output<typeof TerminalOpenParams>;
export type TerminalOpenParamsInput = z.input<typeof TerminalOpenParams>;
export type TerminalOpenResult = z.output<typeof TerminalOpenResult>;
export type FilesTreeParams = z.output<typeof FilesTreeParams>;
export type FilesTreeResult = z.output<typeof FilesTreeResult>;
export type FilesReadParams = z.output<typeof FilesReadParams>;
export type FilesReadResult = z.output<typeof FilesReadResult>;
export type FilesRevealParams = z.output<typeof FilesRevealParams>;
