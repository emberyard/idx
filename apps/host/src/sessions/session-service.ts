import { lastScreenLine } from './terminal-line.js';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import { projectContextLine } from '@idx/protocol/config-project-context';
import { detectLimitMessage, LIMIT_CONTINUE_COPY } from '@idx/protocol/config-limit-continue';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { stepTitleNow } from '@idx/protocol/step-line';
import { channelFor } from '@idx/protocol/working-rules';
import type { IncidentKind } from '@idx/protocol/config-incidents';
import { SIGN_IN_SWITCH, COPY_FAILURE, START_FAILURE, classifyStartFailure, copyFailureMessage } from '@idx/protocol/config-start-failure';
import { failureClassOf } from '@idx/protocol/config-incidents';
import { redactCliOutput } from '@idx/protocol/observability';
import { ChatLabeler } from './chat-labeler.js';
import { promptTaken, MessageRecords } from './message-record.js';
import { alwaysAllowed, moreThanAnEdit, rememberAlways } from '../approvals/always-memory.js';
import { SmartTitles } from './smart-title.js';
import { completeFor, localModels } from './smart-engines.js';
import { chatMeasure, measuredContext, turnMeasure, type ChatMeasure, type TurnMeasure } from '@idx/protocol/measured';
import type { RulesService } from '../rules/rules-service.js';
import type { MasterService } from '../work/master-service.js';
import type { MasterFresh } from '../work/master-fresh.js';
import { randomUUID, createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { loginEnvReady } from '../env/login-shell.js';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { moveClaudeStore, moveGeminiStore } from '../projects/keep-stores.js';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { accountCustomModels, isUnknownModelError } from '../accounts/account-env.js';
import { appendedRows, cancelTranscriptReads, aggregateChanges, changeFor, isFileTool, type ReadHints, cliHasAccountSwitch, listClaudeSessions, latestCompactSummary, loadClaudeHistory, realSessionFns, seenPrompt, TRANSCRIPT_MARK_IDS, transcriptMark, transcriptPrompts, type SeenPrompt, type SaveImage, type SessionStoreFns, type HelperSeen } from '@idx/adapter-claude';
import { historyImageSaver } from './history-images.js';
import { cursorChatIds, grokSessionExists, waitForNewCursorChat } from '../terminal/fresh-terminal-store.js';
import { isIncludedModel, isRouterModel, listModelsInline, pickIncludedModel } from '@idx/adapter-cursor';
import { decideTerminalLaunch, transcriptFileState, transcriptPermissionMode } from './transcript-file.js';
import { findGrokSessionFile, grokRecordsToMessages, grokTerminalHolds, newGrokRecords, readGrokSnapshot } from '@idx/adapter-grok';
import { agyConversationMark, decodeProviderId, findGeminiSessionFile, geminiRecordsToMessages, newGeminiRecords, readGeminiSnapshot, readGeminiSummary, type StoreMark } from '@idx/adapter-gemini';
import { pastePayload } from './terminal-paste.js';
import { screenModeOf, terminalSendRefusal, type TerminalFacts } from '../phone/terminal-send.js';
import { SEND_LATENCY, ACCOUNT_KIND_INFO, AGY_CHAT, ANTIGRAVITY, STOPPED_ASK, CODEX_CLI, agyChatDeclared, REWIND, CHAT_TITLE, CHAT_PROCESSES, ACCOUNTS, KEEP_STORES, CLAUDE_CLI, CLAUDE_PARITY, TRANSCRIPT_CHECK, DAY_MS, PRODUCT_NAME, TERMINAL_CHATS, TERMINAL_START, DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES, COMPOSER, LAST_USED, WORKING_WATCHDOG, DIFFS, MESSAGE_PAGE_SIZE, MODELS, PERF, PROMPT_HISTORY, SEARCH, GEMINI_CLI, GROK_CLI, CURSOR_CLI, KIMI_CLI, OPENCODE_CLI, refusalOf, DSH_CLI, CHAT_TERMINAL, CHAT_SYNC, TERMINAL_CONVERSATION, UNSEEN_OWN_MAX, PHONE_ACCESS, EFFORT_ONLY_KINDS, INTERRUPT, SENDING, SHELL_MODE, sendingCopy, isSendingKind, SEND_MODE, CLI_MARK, LIMIT_CARD, LIMIT_REACHED, NEXT_STEPS, modeFromCliSurface, CLI_READINESS, AGENT_UPDATES, CROSS_ORG_NOTE, CLI_MARKUP, CHAT_FORK, CHAT_LINKS, type SendingKind } from '@idx/protocol/config';
import { ACP_COPY } from '@idx/protocol/config-acp-agents';
import type {
  ClaudeSessionDriver, DriverEvents, DriverFactory, DriverMessage, DriverPermission, DriverRegistry, SendInput, SessionDriver, StartOptions,
} from '@idx/protocol/driver';
import type {
  AttentionKind, ChatOptions, EffortId, ElicitationAnswer, FileDiff, Message, ModelInfo, Permission, PermissionRisk, Project, PermissionDecision, PermissionMode, PermissionResolution, Session, SessionEvent, SessionKind,
  SessionStatus, UserInput, ShellPart, Part,
  NoticePart, SessionSearchHit, McpServer, ClaudeDefaults, HostSettings, PhoneState, TerminalChat, RewindMode, RewindPlan, RewindResult,
} from '@idx/protocol/schemas';
import type { AttentionService } from '../attention/attention-service.js';
import type { SnoozeService } from '../snooze/snooze-service.js';
import type { LimitResumeService } from './resume-at-reset.js';
import type { GeminiCliService } from '../gemini/gemini-cli-service.js';
import type { GrokCliService } from '../grok/grok-cli-service.js';
import type { CursorCliService } from '../cursor/cursor-cli-service.js';
import type { KimiCliService } from '../kimi/kimi-cli-service.js';
import type { CodexCliService } from '../codex/codex-cli-service.js';
import type { OpenCodeCliService } from '../opencode/opencode-cli-service.js';
import type { DshCliService } from '../dsh/dsh-cli-service.js';
import type { ApprovalService } from '../approvals/approval-service.js';
import { claudeNotFoundError, isClaudeNotFound, type ClaudeCliService } from '../claude/cli-service.js';
import { logDebug, type HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import { SideQuestions } from './side-questions.js';
import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import type { SideAnswer, SideExchange } from '@idx/protocol/driver';
import { isSlashCommand } from '@idx/protocol/driver';
import { hiddenContext, withoutHiddenContext } from '@idx/protocol/cli-markup';
import { leanLaunch } from './lean-worker.js';
import type { ProfileService } from '../profiles/profile-service.js';
import type { ProjectService } from '../projects/project-service.js';
import { quickChatName } from '../projects/sandbox.js';
import { CHAT_LINK, plainChatText } from '@idx/protocol/config-chat-links';
import { carriedFirst } from '../context/fork-pack.js';
import { cliTitle, importedTitle, shortTitle, titleParts } from '../projects/chat-title.js';
import { newId } from '../util/ids.js';
import { DeltaBatcher } from './delta-batcher.js';
import { LivePartials } from './live-partials.js';
import { ModelCache, toModelInfo } from './model-cache.js';
import { modelIfListed, type LastUsedStore } from './last-used.js';
import { geminiModelName } from '@idx/protocol/model-names';
import { CommandCache } from './command-cache.js';
import type { CliLoaded, ContextMap, SlashCommand } from '@idx/protocol/schemas';
import { commandsOnlyLoaded } from '@idx/protocol/cli-loaded';
import { locateLoaded } from './loaded-paths.js';
import type { ApiUsage, DriverStop, CommandInfo, ModelOption, PastChatTools, IdxServerSpec } from '@idx/protocol/driver';
import { isRecallTool, RECALL } from '@idx/protocol/config-recall';
import { idxReadToolOf, ORCH_MCP, stricterMode } from '@idx/protocol/config-control';
import { LEAD, isWorkerStartTool } from '@idx/protocol/config-lead';
import { WorkerBatch } from './worker-batch.js';

/** Driver `CommandInfo` → protocol `SlashCommand` (empty hints dropped; the terminal-only flag kept for the menu). */
const toSlashCommands = (list: readonly CommandInfo[]): SlashCommand[] => list.map((c) => ({
  name: c.name, description: c.description, ...(c.argumentHint ? { argumentHint: c.argumentHint } : {}), ...(c.terminalOnly ? { terminalOnly: true } : {}),
}));
import { canonical, TurnSnapshots } from './turn-snapshots.js';
import { ReviewService } from '../review/review-service.js';
import type { ShipStore } from '../git/ship-store.js';
import { shipHoldReason } from '../git/ship-hold.js';
import { REVIEW } from '@idx/protocol/config-review';
import { SnapshotService, type TurnOwner } from '../snapshots/snapshot-service.js';
import type { SnapReason } from '../snapshots/shadow-store.js';
import type { LineWhy, SnapshotFileDiff, SnapshotPlan, SnapshotRestoreResult } from '@idx/protocol/schemas';
import { spokenSummary } from '@idx/protocol/spoken';
import { committedBlame } from '../snapshots/committed-blame.js';
import { procContext, type ChildKind } from '@idx/protocol/proc';
import { pickStops, type ChatLifecycleSettings, type LiveChatState } from './chat-lifecycle.js';
import { parseSearchQuery, type ChatSearchIndex } from '../search/chat-search-index.js';
import { ChatRecapReader } from '../recap/chat-recap.js';
import { SharedResult } from '../recap/merged-cache.js';
import { ChatResultReader } from '../recap/chat-result.js';
import { folderConversations, readHead, tabConversation, type TerminalConversation } from './terminal-conversations.js';
import type { TerminalUsage } from '../usage/terminal-usage.js';
import { TerminalAgents, type TaskPart } from './terminal-agents.js';
import { findTranscriptDir, isInsideDir, isPlainSessionId, scopedSessionFns, transcriptFilePath } from './transcript-file.js';
import type { ChatRecap, ChatResult, ChatResultsParams, ChatSuggestion, MergedChat, SuggestParams } from '@idx/protocol/schemas';
import { modelFromCliOutput } from './terminal-model.js';
import { isRealReply, SessionStore, type OutboxEntry, type SessionPatch } from './session-store.js';
import { ShellRuns, shellContextText } from './shell-runs.js';
import { JobLedger } from './job-ledger.js';
import { BackgroundJobs, type BackgroundJobsDeps } from './background-jobs.js';
import { endedByRestartText, judgeJobFailure } from '@idx/protocol/job-failure';
import { JUDGE_HOME_MARKER, judgeCwdForWire, summarizeTool } from '@idx/protocol/approvals';
import { buildDecision, decisionKind, type DecisionWho, fullNoteOf, stoppedAnswerText, typedBesidePicks, waitingLine } from '@idx/protocol/decision-record';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { answersOnlyAction } from '../compare/compare-rules.js';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { EMAIL } from '@idx/protocol/config-email';
import type { BypassNotice } from '@idx/protocol/bypass-policy';
import { RestartService } from './restart-service.js';
import { mayAutoContinue, stoppedByUser } from './restart-resume.js';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { isStale, next, NO_TURN, type TurnEvent, type TurnFacts, type TurnOrigin, type TurnState } from './turn-state.js';
import type { MetricsService } from '../metrics/metrics-service.js';
import type { UsageLedger } from '../usage/usage-ledger.js';
import type { LiveRecorder } from '../usage/live-record.js';
import { endedWatches, scheduledJobs, type EndedWatch } from '@idx/protocol/scheduled';
import { PASSING_RETRY } from '@idx/protocol/config-passing-retry';
import { isPassingError } from '@idx/protocol/passing-retry';
import { AGENT_EXIT } from '@idx/protocol/config-passing-retry';
import { PassingRetry } from './passing-retry.js';
import { noteModelAlias, seedModelAliases } from './model-alias-seen.js';
import { limitModeOf, lineToSend, toolStillOpen } from './limit-continue.js';
import type { MemoryDelivery } from '@idx/protocol/app-memory';
import { copyWanted } from '@idx/protocol/config-worktree';
import { ACCOUNT_REFUSED, ACP_TURN, AGENT_RUNS, JOB_FAILURE, CODE_MODE, AGENT_PRESENCE, AGENT_CHOICE_LABEL, SMART_TITLES, USAGE_READERS, resolveSmartEngine, type SmartTitleEngine, ENV_PHONE_DEFAULT_OFF, APPROVALS, CLI_BRIDGE, TASK_ENDS, SCHEDULED_WORK, COMPACT_ROW, CONTEXT_MAP, MID_RUN, OBSERVABILITY, PERMISSIONS, PHONE_REMOTE, RESTART_RESUME, SNAPSHOTS, LINE_WHY, type AccountKindId } from '@idx/protocol/config';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { hideSecrets } from '@idx/protocol/secret-mask';
import { hidePermission } from './hide-records.js';

const MODEL_SEED_DELAY_MS = 1500;

/** IDX-625: where a chat works. `host` is a value now so a later remote host is data, not a rewrite. */
export interface Workspace { host: 'local'; path: string }

const withNotSaved = (m: Message): Message => ({ ...m, parts: [...m.parts, { type: 'notice', kind: 'info', tone: 'warning', title: DISK_SPACE.copy.notSaved }] });

export interface SessionServiceDeps extends HostDeps {
  /** ticket 1867: a message row could not be written: look at the disk. */
  readonly onWriteFailed?: (() => void) | undefined;
  /** IDX-1567: the agents' installed versions the host already read (never a new `--version` call). Absent = versions unknown. */
  readonly agentVersions?: {
    installed(agent: string): string | undefined;
    state(agent: string, started: { version: string; at: number } | undefined): { started: string | null; newer: string | null };
  } | undefined;
  /** IDX-708: Settings ▸ Chats ▸ Beta features (IDX-625 turn snapshots ask it at the moment they act). Absent = every Labs feature Off. */
  readonly labs?: { allows(id: string, ctx?: { projectId?: string | null }): boolean } | undefined;
  /** IDX-702: reads the branch of a chat's folder for its labels (default: git). Tests pass a fake. */
  readonly labelBranch?: ((folder: string) => Promise<string | undefined>) | undefined;
  /** IDX-597: the git worktree a Try it N ways run works in (null = this chat has none: it works in its project folder). */
  readonly laneWorkspace?: ((sessionId: string) => string | null) | undefined;
  /** IDX-1166 lane C: what shipping a chat has done (`ship_state`): lane B's review reads the fix count and the ship hold from it. Absent = no ship state (0, off). */
  readonly ship?: Pick<ShipStore, 'get' | 'remove'> | undefined;
  /** IDX-1719: the words when a request would stop one of IDX's own processes (a kill by name), else null. Asked with the ship hold, in every mode. */
  readonly selfKill?: ((tool: string, input: unknown) => string | null) | undefined;
  /** Ticket 625: this chat's own copy (a worktree). Null = none. */
  readonly copyWorkspace?: ((sessionId: string) => string | null) | undefined;
  /** Ticket 625: make the copy before the first launch. Absent = the chat stays in the project folder. */
  /** FS-12: the person chose the project folder for this chat after its copy failed (the copy service marks it "in the project folder"). */
  readonly copyInFolder?: ((sessionId: string) => void) | undefined;
  /** Ticket 1916: this chat's own copy is gone and nobody chose the project folder; `restoreCopy` makes it again from its branch. */
  readonly copyRemoved?: ((sessionId: string) => boolean) | undefined;
  readonly restoreCopy?: ((sessionId: string) => Promise<void>) | undefined;
  readonly prepareCopy?: ((session: Session, opts?: string | { fromDir?: string; ownCopy?: boolean; shareFrom?: string }) => Promise<void>) | undefined;
  /** Saved per project. `undefined` means the person has not chosen (today's default). */
  readonly copyChoice?: ((projectId: string) => boolean | undefined) | undefined;
  /** Remember the person's choice for the next chat in this project. */
  readonly rememberCopyChoice?: ((projectId: string, own: boolean) => void) | undefined;
  /** Ticket 625: the setup command, after a launch. Never throws. */
  readonly afterLaunch?: ((session: Session) => void) | undefined;
  readonly drivers: DriverRegistry;
  /** IDX-747 P5: a plain reason when a NEW chat on this metered account must not start (month spend past the line, action Stop); null = fine. Absent = never. */
  readonly spendGate?: (() => string | null) | undefined;
  readonly projects: ProjectService;
  readonly profiles: ProfileService;
  readonly attention: AttentionService;
  /** IDX-1883: told of the person's own messages (one finished notice is owed) and of stops. Absent in tests that do not use it. */
  readonly finish?: { owe(sessionId: string): void; forget(sessionId: string): void } | undefined;
  /** IDX-698: snoozed chats: "Until it replies" wakes when a turn ends; an archived chat's snooze goes. Absent in tests that do not use it. */
  readonly snooze?: Pick<SnoozeService, 'turnEnded' | 'forget'> | undefined;
  /** IDX-897: continue at the limit reset. Hears every fresh limit notice and every turn start; an archived chat's wait goes. Absent in tests that do not use it. */
  readonly limitResume?: (Pick<LimitResumeService, 'limitHit' | 'turnStarted' | 'forget' | 'list'> & Partial<Pick<LimitResumeService, 'armHeld' | 'takeWaiting' | 'sentSinceStart'>>) | undefined;
  /** A usage limit can wait, move to another account, or hand the chat to another agent. When set, it owns the notice; the resume service is only armed for a wait. */
  readonly limitContinue?: { onNotice(sessionId: string): void } | undefined;
  /** IDX-729: Orchestration hears every status change, so a child chat's turn ending becomes its result. Absent in tests that do not use it. */
  readonly orchestration?: {
    statusChanged(sessionId: string, status: SessionStatus): void;
    /** True when this chat was started as a worker. After a restart the in-memory mark is gone, so a later launch asks this. */
    isChild?(sessionId: string): boolean;
    /** The person stopped or archived this chat: its queued workers are cancelled. */
    cancelQueued?(sessionId: string): void;
  } | undefined;
  /** IDX-460: the chat memory record, rebuilt shortly after a turn ends (off the send path; it never throws). */
  readonly memory?: { schedule(sessionId: string): void } | undefined;
  /** Ticket 757: a context snapshot after a turn or a compaction (off the send path; it never throws). */
  readonly contextChanges?: { schedule(sessionId: string, reason: 'turn' | 'compaction'): void } | undefined;
  /** IDX-699: a chat's status or a background job changed; the keep-awake count may have changed. */
  readonly workChanged?: (() => void) | undefined;
  /** Ticket 1382 (review K-5): the account is at its usage limit now (a rejected window that has not reset). */
  readonly accountAtLimit?: ((profileId: string) => boolean) | undefined;
  /** ticket 1993: when that limit resets, from the account's own usage report. */
  readonly accountResetAt?: ((profileId: string) => number | undefined) | undefined;
  /** Ticket 1384: this agent ('claude', 'codex', 'antigravity', ...) is known to be missing or broken on this Mac. */
  readonly agentGone?: ((agent: string) => boolean) | undefined;
  /** Ticket 1384: resolves once the first look at the agents is done (bounded by the caller). */
  readonly agentsKnown?: (() => Promise<void>) | undefined;
  /** Ticket 1387: the person switched this agent off. No process starts for it; smart titles never use it. */
  readonly agentOff?: ((agent: string) => boolean) | undefined;
  /** IDX-1763: one small tool-less Claude call for a chat title (the adapter's `claudeTitleCall`, wired by the host). Absent = Claude cannot write titles. */
  readonly titleCall?: ((input: string) => Promise<string | null>) | undefined;
  /** Ticket 1382: chats that carried on by themselves after a launch (the windows show one notice). */
  readonly restartCarriedOn?: ((sessionIds: readonly string[]) => void) | undefined;
  /** IDX-1765: the list of chats the restart cut off changed. */
  readonly restartCutOffChanged?: ((at: number) => void) | undefined;
  /** IDX-707: the env `!` commands start from (tests pass a fixed fake one; the host leaves it unset = its own env). */
  readonly shellBaseEnv?: NodeJS.ProcessEnv | undefined;
  /** IDX-46: when set, every Claude launch first checks a `claude` CLI exists (absent in tests with fake drivers). */
  readonly claudeCli?: (Pick<ClaudeCliService, 'ensure'> & Partial<Pick<ClaudeCliService, 'versionOf'>>) | undefined;
  /** IDX-38: when set, every Gemini session first checks a way to run it exists (gemini, or agy in the terminal). */
  /** IDX-458: when set, every Grok launch first checks a `grok` CLI exists. */
  readonly grokCli?: (Pick<GrokCliService, 'ensure'> & Partial<Pick<GrokCliService, 'path'>>) | undefined;
  readonly geminiCli?: (Pick<GeminiCliService, 'ensure'> & Partial<Pick<GeminiCliService, 'path' | 'agyPath'>>) | undefined;
  /** IDX-459: when set, every Cursor session first checks the Cursor CLI exists. */
  readonly cursorCli?: (Pick<CursorCliService, 'ensure'> & Partial<Pick<CursorCliService, 'path'>>) | undefined;
  /** IDX-1167: when set, every Codex session first checks the Codex CLI exists. */
  readonly codexCli?: (Pick<CodexCliService, 'ensure'> & Partial<Pick<CodexCliService, 'path'>>) | undefined;
  /** IDX-969: when set, every Kimi session first checks the Kimi CLI exists. */
  readonly kimiCli?: (Pick<KimiCliService, 'ensure'> & Partial<Pick<KimiCliService, 'path'>>) | undefined;
  /** IDX-970: when set, every OpenCode session first checks the OpenCode CLI exists. */
  readonly opencodeCli?: (Pick<OpenCodeCliService, 'ensure'> & Partial<Pick<OpenCodeCliService, 'path'>>) | undefined;
  /** IDX-971: when set, every DeepSeek Harness launch first checks a `dsh` exists. */
  readonly dshCli?: Pick<DshCliService, 'ensure'> | undefined;
  /** ticket 476: the models one account lists (remembered), so a fresh Cursor terminal can start on an included one. Absent = none known. */
  readonly accountModels?: ((profileId: string) => Promise<ReadonlyArray<{ id: string; name: string }>>) | undefined;
  /** IDX-515: asks `cursor-agent models` (a list command) when the account has no remembered list yet, and remembers the answer. Absent = none. */
  readonly cursorModels?: ((profileId: string) => Promise<ReadonlyArray<{ id: string; name: string }>>) | undefined;
  /** Asks the CLI for its model list without a session (cold-start picker). Absent in tests that don't need it. */
  readonly modelProbe?: (() => Promise<ModelOption[]>) | undefined;
  /** ticket 1864: the installed `claude --version`, so the shared list is re-read after an update. */
  readonly claudeVersion?: (() => Promise<string | undefined>) | undefined;
  /** IDX-63: the user's Claude settings (~/.claude/settings.json), read at each chat start. Absent = none set. */
  readonly claudeDefaults?: (() => ClaudeDefaults) | undefined;
  /** Warn in a chat whose transcript Claude Code is not writing (real CLI only; a fake driver writes none). */
  readonly checkTranscripts?: boolean | undefined;
  /** IDX-827: the model, effort and mode each CLI was last used with; a new chat starts on them. Absent in tests that do not use it. */
  readonly lastUsed?: Pick<LastUsedStore, 'get' | 'put'> | undefined;
  /** IDX-63: host settings (phone access default). */
  readonly settings?: { get(): HostSettings; set?(patch: Pick<HostSettings, 'modelSeen'>): unknown } | undefined;
  /** IDX-547: the Working rules pack (project > user > built-in) and the record of what each chat was handed. Absent in tests that do not use it. */
  readonly rules?: (Pick<RulesService, 'pack' | 'recordSent'> & Partial<Pick<RulesService, 'markDue' | 'due' | 'clearDue'>>) | undefined;
  /** IDX-1587: the project's master chat: its link, and what it starts with. Absent in tests that do not use it. */
  readonly master?: Pick<MasterService, 'link' | 'restrictionFor'> | undefined;
  /** IDX-1608: a coordinator chat starts a new conversation by rule, handed a brief built from stored rows. Absent in tests that do not use it. */
  readonly fresh?: Pick<MasterFresh, 'turnEnded' | 'beforeSend' | 'takeBrief'> | undefined;
  /** ticket 1967: a chat stopped working (reply, stop or failure): its pull request is read again. */
  readonly turnOver?: ((sessionId: string) => void) | undefined;
  /**
   * Notes the app keeps, handed to every agent with no extra step. Claude gets them in the system prompt; the others get them
   * once, ahead of the first message. Absent in tests that do not use it, so a chat starts exactly as before.
   */
  readonly appMemory?: {
    delivery(projectId: string, agent: string): MemoryDelivery;
    record(sessionId: string, agent: string, delivery: MemoryDelivery): void;
    consider(input: { sessionId: string; projectId: string; agent: string; title: string; userText: string; assistantText: string }): void;
  } | undefined;
  /**
   * IDX-1271: what the app adds to a chat's launch so its agent can talk to the app as itself: env (the chat's id and token, for every
   * agent) and, for Claude, the app's own server. Absent or null = nothing added (the agent connection is off).
   */
  readonly chatLaunch?: ((session: Session) => { env: Record<string, string>; idxServer?: IdxServerSpec | undefined } | null) | undefined;
  /** True when this agent should take the app server because the Toolbox has something for it, and it is not already on the server list. */
  readonly toolboxHandsServer?: ((kind: string, chatId?: string) => boolean) | undefined;
  /** Slash commands and skill text from the Toolbox, merged under the agent's own commands. */
  readonly toolboxCommands?: ((kind: string | null, projectId: string | undefined) => SlashCommand[]) | undefined;
  /** IDX-63: Claude transcript access (terminal chats, history, change marks); the real SDK functions when absent. */
  readonly claudeSessions?: SessionStoreFns | undefined;
  /** IDX-67: per-day aggregate usage counters (never content). Absent in tests that don't check them. */
  readonly metrics?: Pick<MetricsService, 'count' | 'timing'> | undefined;
  /** IDX-496: the local usage ledger (one row per turn, feature events). Absent in tests that don't check it. */
  readonly usage?: Pick<UsageLedger, 'recordTurn' | 'recordEvent'> | undefined;
  /** IDX-1595: the lasting per-reply usage record's live source (a reply as it streams, a whole turn for agents that report only that). Absent in tests that don't check it. */
  readonly usageMessages?: Pick<LiveRecorder, 'api' | 'turn'> | undefined;
  /** Ticket 1986: reads the usage of chats in their terminals as it is written. */
  readonly terminalUsage?: Pick<TerminalUsage, 'watch' | 'unwatch' | 'watched'> | undefined;
  /** IDX-732 P5: the background-job history (optional so older wiring and tests compile). */
  readonly jobHistory?: BackgroundJobsDeps['history'] | undefined;
  /**
   * IDX-78: per-account signals from a chat's CLI (usage from rate_limit_events, accountInfo(), the model list),
   * keyed by the chat's account. Absent in tests that don't check them.
   */
  readonly accountSignals?: {
    usage(profileId: string, info: unknown): void;
    /** IDX-370: the account gave a real reply (not a limit message) at `at`: any older `rejected` verdict is over. */
    answered?(profileId: string, at: number): void;
    /** Ticket 1649: the account's CLI refused it (its own words in `reason`); the account shows as not usable until it answers or is read again. */
    refused?(profileId: string, reason: string): void;
    account(profileId: string, info: Record<string, unknown>): void;
    /** IDX-98: `modes` = the agent's own session mode ids (Gemini ACP), when known. */
    models(profileId: string, list: ModelInfo[], source: 'cli' | 'acp', modes?: readonly string[]): void;
  } | undefined;
  /** IDX-67: a chat's CLI failed (an error record; ids only, the message is redacted by the store). */
  readonly recordError?: ((message: string, sessionId: string) => void) | undefined;
  /** IDX-1846: one incident row (a kind and a short checked code, never text). */
  readonly incident?: ((kind: IncidentKind, code: string, ctx: { sessionId?: string | undefined; projectId?: string | undefined }) => void) | undefined;
  /** IDX-77: home used to find Gemini/agy stores when the chat's account sets none (tests: a temp dir). */
  readonly home?: string | undefined;
  /** IDX-157: idle stop (ms; 0 = never) and the live cap, read at each check (Settings may change the first). */
  readonly lifecycle?: ChatLifecycleSettings | undefined;
  /** ticket 190: smart approvals (judge, timeout, away). Absent in tests that don't check them. */
  readonly approvals?: (Pick<ApprovalService, 'plan' | 'resolved'> & Partial<Pick<ApprovalService, 'answeredFromSidebar' | 'riskOf' | 'bypassAllows' | 'heldOf' | 'answerOffer' | 'watchAway' | 'ranInBypass' | 'noticesOf' | 'revealCommand' | 'rejudge' | 'selfKillUnsure' | 'mayRepeat'>>) | undefined;
  /**
   * An answers-only run. `allow` and `refuse` are answered here, before Run without asking.
   * `ask` and null follow the chat's own mode. Absent outside that feature.
   */
  readonly answersOnly?: ((sessionId: string, tool: string, input: unknown) => 'allow' | 'refuse' | 'ask' | null) | undefined;
}

/** IDX-77: one read-back. `markerKey` groups a handoff's turns under one marker; `minQuietMs` skips a store mid-write. */
interface SyncOpts {
  markerKey?: string | undefined; minQuietMs?: number | undefined;
  /** Turn-end mark: the prompts IDX itself sent this turn (their records and replies are IDX's, not outside rows). */
  ownPrompts?: readonly string[] | undefined;
  /** Called from IDX's own turn end: the CLI is still current, never restarted for rows it wrote itself. */
  atTurnEnd?: boolean | undefined;
}

/**
 * IDX-77: the records of IDX's own turn(s) in a Gemini store read: each user record whose text IDX sent (once each)
 * and the replies that follow it. What remains was written by someone else.
 */
export function withoutOwnTurn<R extends { type: string; content?: unknown }>(records: readonly R[], ownPrompts: readonly string[], unmatched?: string[]): R[] {
  const left = ownPrompts.map((t) => t.trim()).filter((t) => t !== '');
  const same = (a: string, b: string): boolean => a === b || (a !== '' && (a.startsWith(b) || b.startsWith(a)));
  // IDX-1825: the CLI rewrites an old picture to a placeholder, so IDX's own prompt may come back with only that (or nothing) in it.
  const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p === 'object' && p !== null && typeof (p as { text?: unknown }).text === 'string' && (p as { thought?: unknown }).thought !== true ? (p as { text: string }).text : '')).join('') : '');
  const typed = (c: unknown): string => withoutHiddenContext(text(c)).split(CHAT_SYNC.gemini.omittedPlaceholder).join('').trim();
  // Own prompts no record with words claims: those are what an empty (picture-only) record stands for, in order.
  const spare = [...left];
  for (const r of records) {
    if (r.type !== 'user') continue;
    const t = typed(r.content);
    const i = t === '' ? -1 : spare.findIndex((x) => same(x, t));
    if (i >= 0) spare.splice(i, 1);
  }
  const out: R[] = [];
  let own = false;
  for (const r of records) {
    if (r.type === 'user') {
      const t = typed(r.content);
      if (t === '') {
        const mine = spare.shift();
        own = mine !== undefined;
        if (mine !== undefined) { const j = left.indexOf(mine); if (j >= 0) left.splice(j, 1); }
      } else {
        const i = left.findIndex((x) => same(x, t));
        own = i >= 0;
        if (own) left.splice(i, 1);
      }
    }
    if (!own) out.push(r);
  }
  // IDX-826: prompts IDX sent that the store has not shown yet (a queued second message): kept by the caller for the next read.
  if (unmatched) unmatched.push(...left);
  return out;
}

/**
 * IDX-1935: a command goes with nothing ahead of it: Claude takes it as a command only then, and Gemini reads `/` and `$` from the start of
 * the first text block, so hidden context in front would turn it into ordinary words.
 */
const goesAlone = (kind: string, text: string): boolean =>
  (kind === 'claude' || kind === 'gemini') && (isSlashCommand(text) || (kind === 'gemini' && /^\$[a-z]/i.test(text.trimStart())));

/** IDX-77: the terminal tabs a handoff runs in (wired once the terminal service exists). */
export interface HandoffTerminals {
  close(terminalId: string): void; has(terminalId: string): boolean;
  /** IDX-422: Continue after a restart types into the tab (all absent in tests that only hand off). */
  restoredPending?(terminalId: string): boolean;
  rerun?(terminalId: string): Promise<void>;
  /** IDX-1652: ends the CLI in the tab (its shell is replaced under the chat's account) and types `claude --resume` again. */
  relaunch?(terminalId: string): Promise<boolean>;
  write?(terminalId: string, data: string): void;
  listen?(terminalId: string, cb: () => void): () => void;
  /** Ticket 1977: the tab's shell process. */
  shellPid?(terminalId: string): number | undefined;
  /** ticket 178: the tab's screen, read before Return to chat closes it. */
  text?(terminalId: string): string;
  /** IDX-1662: the program turned on bracketed paste; ms since a person last typed in the tab; IDX's own typing (never counts as a person). */
  acceptsPaste?(terminalId: string): boolean;
  quietMs?(terminalId: string): number;
  /** IDX-1675: a person has a half-typed line open in the tab (from the keystrokes the host relayed, never the screen). */
  lineOpen?(terminalId: string): boolean;
  /** ticket 1932: true = no program runs in the tab (a paste would run in the shell); null = cannot tell. */
  atShellPrompt?(terminalId: string): Promise<boolean | null>;
  writeAgent?(terminalId: string, data: string): void;
  runningCommands?(held: ReadonlySet<string>): Promise<Array<{ id: string; command: string; projectId: string }>>;
}

const NO_CLAUDE_DEFAULTS: ClaudeDefaults = { permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true };

/** IDX-63 optional Claude-driver extras (the fake driver may not have them). */
type QueueDriver = SessionDriver & { cancelQueued(messageId: string): Promise<boolean> };
type PhoneDriver = SessionDriver & { setRemoteControl(enabled: boolean, name?: string): Promise<{ enabled: boolean; sessionUrl?: string | undefined }> };
const canQueue = (d: SessionDriver): d is QueueDriver => typeof (d as Partial<QueueDriver>).cancelQueued === 'function';
type ReorderDriver = SessionDriver & { reorderQueued(order: readonly string[]): Promise<{ order: string[]; read: string[] }> };
const canReorder = (d: SessionDriver): d is ReorderDriver => typeof (d as Partial<ReorderDriver>).reorderQueued === 'function';
/** IDX-689: Send now on a message already queued with Send (Claude: withdrawn and pushed again as 'now'). */
type PromoteDriver = SessionDriver & { promoteQueued(messageId: string): Promise<{ id: string } | 'read' | null> };
const canPromote = (d: SessionDriver): d is PromoteDriver => typeof (d as Partial<PromoteDriver>).promoteQueued === 'function';
const canPhone = (d: SessionDriver): d is PhoneDriver => typeof (d as Partial<PhoneDriver>).setRemoteControl === 'function';

export interface CreateSessionInput {
  projectId: string;
  /** ticket 1925: the `clientId` of the first message this chat is made for. The same one again gets the same chat, never a second. */
  clientId?: string | undefined;
  /** IDX-1587: the chat is the project's master chat (the link is written before its CLI starts, so the start already reads the role). */
  role?: 'master' | undefined;
  /** IDX-1587 slice 4: with `role: 'master'`, the chat is the app-level master (linked under the app key, not its sandbox project). */
  masterAll?: boolean | undefined;
  kind: SessionKind;
  profileId?: string | undefined;
  title?: string | undefined;
  model?: string | undefined;
  permissionMode?: PermissionMode | undefined;
  /** ticket 202: effort / fast mode / output style a Claude chat starts with. */
  chatOptions?: ChatOptions | undefined;
  /** IDX-68: the user just confirmed this metered account for the project. */
  meteredConsent?: boolean | undefined;
  /** IDX-115: no CLI starts now (the chat opens in a terminal tab, which runs `claude --session-id`). */
  deferStart?: boolean | undefined;
  /** The desktop pickers chose every value (what they show is what starts): nothing is filled from what this CLI was last used with. */
  asPicked?: boolean | undefined;
  /** IDX-1113: the paired phone that asked for Run without asking (set by the gateway): the chat gets a line saying so. */
  phoneName?: string | undefined;
  /** Own copy (`true`) or the project folder (`false`). Omitted uses the saved choice, or today's default. */
  ownCopy?: boolean | undefined;
  /** Write `ownCopy` as the choice for the next chat in this project. A worker does not. */
  rememberCopy?: boolean | undefined;
  /** Make this chat's copy from that chat's folder (the director), when it is the same project. */
  copyFromSessionId?: string | undefined;
  /** Hand-over: keep working in this earlier chat's folder instead of a fresh copy. */
  continueFrom?: string | undefined;
  /**
   * Hand-over only (not on session.create): resume this provider session instead of starting a new one.
   * The earlier chat is stopped first. Its messages, provider session id and files stay.
   */
  resumeProvider?: { providerSessionId: string; fromSessionId: string } | undefined;
  /**
   * Set only by the lead when it starts a worker. `session.create` does not include this field, so a client cannot set it.
   * A worker does not receive the lead's tool server (it cannot start workers of its own).
   */
  worker?: boolean | undefined;
}

/** How to bring a driver up: fresh, or from a provider transcript (optionally forked). */
/** `open`: the conversation the tab's CLI was last seen with, kept for a tab that is closed or crashes. `entered`: Return was pressed there. */
type TerminalStay = { since: number; submitted?: boolean; entered?: boolean; open?: string };
/** A send into a chat that asks which conversation it has: the message is kept, unsent. */
class ChooseFirst extends Error {}
type LaunchFrom = { kind: 'start' } | { kind: 'resume'; providerSessionId: string; fork: boolean; at?: string | undefined };

/** What a driver says that decides the chat's status: heard only from the chat's current run. */
const STATUS_EVENTS: ReadonlySet<keyof DriverEvents> = new Set<keyof DriverEvents>(['status', 'failure', 'paused', 'permission', 'activity']);

type Happened = TurnEvent extends infer E ? E extends TurnEvent ? Omit<E, 'at'> : never : never;

interface LiveDriver {
  driver: SessionDriver;
  detach: () => void;
  /** Coalesces this driver's streaming deltas (PERF.deltaBatchMs); flushed before any other event of the session. */
  deltas: DeltaBatcher;
  /** Ticket 1875: the chat's run number while this driver was made. Its events carry it; an older run is ignored (`isStale`). */
  run: number;
  /** Set by the contract's `paused` event (terminal handoff); cleared by a successful resume. */
  paused: boolean;
  /** IDX-46: the `claude` this driver spawns; a driver built for another path is replaced on the next launch. */
  cliPath?: string | undefined;
  /** Ticket 1647: the account this driver's CLI was LAUNCHED with (its sign-in and config folder). Its usage, plan and answer signals belong to it, whatever the chat's account is by the time they arrive. */
  launchedAs?: string | undefined;
  /** ticket 2009: the summarise point this process was started with (Claude reads it at launch only). */
  compactWindow?: number | undefined;
}

/** IDX-116: Claude Code's hook events in a terminal tab, reduced to what a chat shows. */
export type TerminalClaudeSignal =
  | { kind: 'session'; providerSessionId: string; source?: string | undefined }
  | { kind: 'working' | 'permission' | 'question' | 'done' | 'seen' | 'interrupted' | 'ended' }
  | { kind: 'error'; message?: string | undefined };

/** IDX-1668: a driver refused an action because of its own state ("Cannot resume: the chat is running"), not because the CLI failed. */
export function isDriverStateError(err: unknown): boolean {
  return err instanceof Error && /^Cannot [a-z ]+: the chat is (new|running|paused|stopped|dead)\b/.test(err.message);
}

/** Where a paused chat session continues in a terminal (`claude --resume <providerSessionId>` in `cwd`). */
export interface HandoffTarget {
  providerSessionId: string; cwd: string; profileId?: string | undefined;
  /** IDX-38: which CLI resumes it in the terminal (absent = claude). */
  kind?: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | undefined;
  /** IDX-468: env the terminal CLI runs with, the same switches the chat's own process had (Grok: telemetry off, lean). */
  env?: Readonly<Record<string, string>> | undefined;
  /** IDX-77: the same CLI binary the chat runs (Settings path first), so both write to the same store. */
  cliPath?: string | undefined;
  /** IDX-115: no transcript exists yet: the terminal starts the conversation with `claude --session-id <id>`. */
  fresh?: boolean | undefined;
  /** ticket 169: the chat's current permission mode (live, including mid-chat changes) so the terminal starts in it. */
  permissionMode?: PermissionMode | undefined;
  /** ticket 1865: the person moved this chat and the CLI knows `--allow-account-switch`. */
  allowAccountSwitch?: boolean | undefined;
  /** IDX-330: a fresh Claude terminal chat starts with the model and effort the chat was set up with (`--model`, `--effort`). */
  model?: string | undefined;
  effort?: string | undefined;
  /** ticket 476: a fresh Cursor terminal chat starts on this model (`--model`). */
  cursorModel?: string | undefined;
  /** IDX-1540: this Claude conversation runs in Code Mode, so the terminal sets it (new chat with the Labs switch on, or a stored yes). */
  codeMode?: boolean | undefined;
}

const isClaudeDriver = (d: SessionDriver): d is ClaudeSessionDriver =>
  d.kind === 'claude' && typeof (d as Partial<ClaudeSessionDriver>).pause === 'function';

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** ticket 1865: settings-table keys, one per chat: the person's last account move, and the message a sign-in refusal left unsent. */
const ACCOUNT_MOVE_KEY = 'accountMove:';
/** Ticket 1977 (the rule is at the top of terminal-conversations.ts): the latest stay in a terminal (`TerminalStay`). */
const TERMINAL_STAY_KEY = 'terminalStay:';
/** A prompt was once sent from a terminal of this chat, and the person has not chosen since. */
const TERMINAL_SUBMITTED_KEY = 'terminalSubmitted:';
/** The person was told to look: the menu entry is there until they choose. */
const TERMINAL_ASK_KEY = 'terminalAsk:';
/** The id a `/clear` in the terminal started, until something is written under it. */
const TERMINAL_CLEARED_KEY = 'terminalCleared:';
const SIGN_IN_UNSENT_KEY = 'signInUnsent:';
/** ticket 1865: a row that shows the turn ran (a reply or a tool), so its prompt is never sent again. */
const turnRan = (m: { role: string; parts: ReadonlyArray<{ type: string; text?: string | undefined }> }): boolean => (m.role === 'assistant' || m.role === 'tool')
  && !(m.role === 'assistant' && m.parts.every((p) => p.type === 'text' && SIGN_IN_SWITCH.row.test(p.text?.trim() ?? '')));
/** `lastError` for a failed launch. A missing CLI reads the same everywhere, with no misleading "Resume failed". */
/** The SDK's own "no such binary" failures, raised if the CLI vanishes between the check and the spawn. */
const SDK_MISSING_BINARY = /native binary not found|pathToClaudeCodeExecutable|spawn .*ENOENT|ENOENT.*claude/i;
/** Eager resume: Claude chats, and Gemini chats over ACP (an `agy:` chat is terminal-only, never spawned unasked). */
/** IDX-468: CLIs whose terminal reports no hooks: their status is derived from the terminal's output (OutputIdle). */
const hooklessKind = (kind: Session['kind']): boolean => kind === 'codex' || kind === 'gemini' || kind === 'grok' || kind === 'cursor' || kind === 'kimi' || kind === 'opencode';
/** ticket 1915: a failed turn leaves the status `error` with the CLI still running; only a dead or paused one is not up. */
const processUp = (entry: { paused: boolean; driver: SessionDriver }): boolean => !entry.paused && (entry.driver.status !== 'error' || entry.driver.running === true);
// ticket 1915: never a failed chat: it keeps its error on screen until the person sends or presses Retry, which starts it.
const eagerResumable = (s: Session): boolean => s.status !== 'error' && !!s.providerSessionId && (s.kind === 'claude' || (s.kind === 'gemini' && s.providerSessionId.startsWith('gemini:')));
/** ticket 1925: settings row per first message whose chat was made and which has not reached it yet. */
const MADE_FOR_KEY = 'madeFor:';
/** ticket 1925: a chat that wants its own copy and has none yet. Stored, so a restart mid-copy never runs it in the project folder. */
const COPY_PENDING_KEY = 'copyPending:';
type CopyAsk = string | { fromDir?: string; ownCopy?: boolean };
const isGeminiNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.GeminiNotFound;
const isGrokNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.GrokNotFound;
const isCursorNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.CursorNotFound;
const isCodexNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.CodexNotFound;
const isKimiNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.KimiNotFound;
const isOpenCodeNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.OpenCodeNotFound;
const isDshNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.DshNotFound;
const launchError = (verb: string, err: unknown): string => (isClaudeNotFound(err) ? CLAUDE_CLI.notFoundMessage
  : isGeminiNotFound(err) ? GEMINI_CLI.notFoundMessage : isGrokNotFound(err) ? GROK_CLI.notFoundMessage : isCursorNotFound(err) ? CURSOR_CLI.notFoundMessage : isKimiNotFound(err) ? KIMI_CLI.notFoundMessage : isCodexNotFound(err) ? CODEX_CLI.notFoundMessage : isOpenCodeNotFound(err) ? OPENCODE_CLI.notFoundMessage : isDshNotFound(err) ? DSH_CLI.notFoundMessage : `${verb} failed: ${redactCliOutput(errorMessage(err))}`);

/** Protocol `UserInput` → contract `SendInput`. */
/** IDX-1626: inside the host a send may carry the person's separate messages for an agent that takes one input per turn (never from an RPC). */
type HostSendInput = UserInput & { bundle?: SendInput['bundle'] };
/** `replaces`: the chat this one takes over from (handed over at `at`); it is archived once this one has taken its first message. */
export interface Carried { text: string; images: string[]; replaces?: string | undefined; at?: number | undefined }
const CARRIED_KEY = 'handover:carried:';
/** The first message of a handed-over chat. The window that made the hand-over already quotes it (its first line names the old chat): not twice. */
function withCarried(input: HostSendInput, carried: Carried): HostSendInput {
  const images = [...new Set([...carried.images, ...(input.images ?? [])])];
  const quoted = input.text.startsWith(carried.text.split('\n', 1)[0]!);
  return { ...input, text: quoted ? input.text : `${carried.text}\n${input.text}`, ...(images.length > 0 ? { images } : {}) };
}
const toSendInput = (input: HostSendInput): SendInput => ({
  text: input.text,
  ...(input.bundle !== undefined ? { bundle: input.bundle } : {}),
  ...(input.images === undefined || input.images.length === 0 ? {} : { imagePaths: input.images }),
  ...(input.delivery === 'redirect' ? { redirect: true } : {}),
  ...(input.delivery === 'now' ? { now: true } : {}),
});

/** IDX-155: "let the agent pick" (Claude's `default`, Gemini's `auto`) is not a model of its own. */
const isAgentDefault = (model: string): boolean => model === MODELS.defaultAlias || model === MODELS.autoAlias;
const sameModel = (a: string | undefined, b: string | undefined): boolean =>
  a === b || ((a === undefined || isAgentDefault(a)) && (b === undefined || isAgentDefault(b)));

/**
 * IDX-155: a model's display name from the chat's list (the CLI's own names; a Gemini-shaped id by its shape). The
 * agent's default reads as the model it resolves to today when the list says, else "Auto"; an unknown id stays as is.
 */
function modelName(model: string | undefined, list: readonly ModelInfo[]): string {
  if (model === undefined || isAgentDefault(model)) {
    const def = list.find((m) => m.isDefault === true || isAgentDefault(m.value));
    const twin = def?.resolvedModel ? list.find((m) => m !== def && m.resolvedModel === def.resolvedModel) : undefined;
    return twin?.displayName ?? MODELS.autoLabel;
  }
  const hit = list.find((m) => m.value === model) ?? list.find((m) => m.resolvedModel === model && !isAgentDefault(m.value));
  const name = hit && hit.displayName !== '' && hit.displayName !== hit.value ? hit.displayName : undefined;
  return name ?? geminiModelName(model)?.label ?? hit?.displayName ?? model;
}

/** Ticket 499 / IDX-557: Claude's three, Grok's effort and context window; none for the others. */
const chatOptionsFor = (kind: string, o: ChatOptions | undefined, effortOnly = false): ChatOptions | undefined => {
  if (!o) return undefined;
  const grok: ChatOptions = {
    ...(o.effort !== undefined ? { effort: o.effort } : {}),
    ...(o.contextWindow !== undefined ? { contextWindow: o.contextWindow } : {}),
  };
  const effort: ChatOptions = o.effort !== undefined ? { effort: o.effort } : {};
  const kept: ChatOptions = kind === 'claude' ? o : kind === 'grok' ? grok : effortOnly || EFFORT_ONLY_KINDS.includes(kind) ? effort : {};
  return Object.keys(kept).length > 0 ? kept : undefined;
};

/** A turn is running or waits on the person. */
const busy = (status: Session['status']): boolean => status === 'working' || status === 'needs_you';

/** ticket 2009: a chat made from another starts on the agent's default summarise point. */
const ownOptions = ({ autoCompactWindow: _own, ...rest }: ChatOptions): ChatOptions | undefined => (Object.keys(rest).length > 0 ? rest : undefined);

/** Only Claude drivers expose the SDK's command/model catalogues. */
const isClaude = (d: SessionDriver): d is ClaudeSessionDriver =>
  d.kind === 'claude' && typeof (d as Partial<ClaudeSessionDriver>).supportedModels === 'function';
/** IDX-38: any driver that reports its own model and command lists (Claude, Gemini over ACP). */
type Catalog = Pick<ClaudeSessionDriver, 'supportedModels' | 'supportedCommands'>;
const hasCatalog = (d: SessionDriver): d is SessionDriver & Catalog =>
  typeof (d as Partial<Catalog>).supportedModels === 'function' && typeof (d as Partial<Catalog>).supportedCommands === 'function';

/** IDX-98: a driver that reports its agent's own session modes (Gemini over ACP). */
const hasModes = (d: SessionDriver): d is SessionDriver & { supportedModes(): Promise<string[]> } =>
  typeof (d as { supportedModes?: unknown }).supportedModes === 'function';

/** ids of the question cards the host raises itself (`askPerson`). */
const HOST_ASK_PREFIX = 'host-ask:';

/** What a permission answer can carry besides the decision (IDX-64). */
export interface AnswerExtra {
  message?: string | undefined;
  answers?: Record<string, string | string[]> | undefined;
  mode?: PermissionMode | undefined;
  /** IDX-234: the reply to an MCP elicitation. */
  elicitation?: ElicitationAnswer | undefined;
  /** IDX-1183: a person answered (from this Mac or the phone), or another chat did (Act for me): the transcript gets a quiet line saying who decided what and when. */
  via?: 'mac' | 'phone' | 'agent' | 'away' | 'sidebar' | undefined;
  /** IDX-1185: the paired phone's name and path, set by the gateway. Absent keeps the older "your phone" line. */
  phoneName?: string | undefined;
  phonePath?: 'tailscale' | 'lan' | 'away' | 'relay' | undefined;
  /** IDX-1183: nobody pressed; IDX answered by a rule the person chose (its words, `APPROVAL_CARD.copy.rule`). The decision line names it. */
  rule?: string | undefined;
}

/** IDX-653: real activity in a chat: a message you sent or a reply, with text. Tool steps, results, system rows and usage lines are not. */
export function isActivityMessage(m: Pick<Message, 'role' | 'parts'>): boolean {
  return (m.role === 'user' || m.role === 'assistant') && m.parts.some((p) => p.type === 'text' && p.text.trim() !== '');
}

/**
 * Ticket 1383: an unset Smart titles engine means the local one. Test runs (VITEST) and the hidden live scripts (they set
 * IDX_PHONE_DEFAULT_OFF=1 for the same reason) keep it off, so no test ever talks to the owner's own Ollama.
 */
export function smartTitleDefault(env: NodeJS.ProcessEnv): SmartTitleEngine {
  return env.VITEST || env[ENV_PHONE_DEFAULT_OFF] === '1' ? 'off' : SMART_TITLES.defaultEngine;
}

export class SessionService {
  /** IDX-920: the two read-only past-chat tools for one chat (Claude chats get them built in), and whether they are on (Settings > Connections). Set by the host. */
  pastChats: ((sessionId: string) => PastChatTools) | undefined;
  pastChatsOn: (() => boolean) | undefined;
  /** A stored user or assistant line: the past-chats index reads new bytes. */
  whenChatText: ((sessionId: string) => void) | undefined;
  /** Ticket 1583: a chat was stored (the anonymous daily counts). */
  set whenCreated(fn: ((s: Session) => void) | undefined) { this.store.onCreated = fn; }
  /** Files a turn wrote: copy the ones that count as outputs. */
  keepOutputs: ((sessionId: string, projectId: string, title: string, roots: readonly string[], files: readonly { path: string; sent?: boolean }[]) => void) | undefined;
  private readonly store: SessionStore;
  /** One approval covers the workers a lead starts in the same reply. */
  private readonly workerBatch = new WorkerBatch();
  /** ticket 1874: the one record of each message on its way. */
  private readonly records: MessageRecords;
  private deadSettled: Promise<void> = Promise.resolve();
  private jobsAdopted: Promise<void> = Promise.resolve();
  /** Chats this process started as workers. The first launch happens before the worker row stores the chat id. */
  private readonly workerSessions = new Set<string>();
  private readonly jobLedger: JobLedger;
  private readonly recapReader: ChatRecapReader;
  private readonly mergedShared: SharedResult<MergedChat[]>;
  private readonly resultReader: ChatResultReader;
  private readonly live = new Map<string, LiveDriver>();
  /** IDX-1870: the message each live chat is still writing (memory only). */
  private readonly partials = new LivePartials();
  /** IDX-235: when each live CLI process started (scheduled jobs live inside it). */
  private readonly liveSince = new Map<string, number>();
  /** IDX-1567: the installed CLI version the host knew when each live CLI process started (absent = not known then). */
  private readonly startedWith = new Map<string, { version: string; at: number }>();
  /** IDX-67: send time per session until its first streamed token (first-token latency). */
  private readonly sentAt = new Map<string, number>();
  /**
   * ticket 1380: what the chat's turn was started with (its model chip and Claude options), recorded when the turn begins. The turn's
   * record is stamped from this, so a model picked while the turn ran (or after it) never names the reply that was already being written.
   */
  /** IDX-1665: chats whose model IDX itself changed (chip, Continue on <model>) since a terminal last took them. Only these pass `--model` on a resume. */
  private readonly modelChangedInIdx = new Set<string>();
  /** ticket 1865: the newest prompt of each chat's running process, and the sign-in continues in flight. */
  private readonly lastPrompt = new Map<string, string>();
  private readonly signingOn = new Map<string, Promise<{ session: Session; resent: boolean }>>();
  /** ticket 1865: chats whose next launch may continue on the current sign-in (the person just clicked). In memory, one launch. */
  private readonly allowOnce = new Set<string>();
  private readonly turnRanWith = new Map<string, { model: string | undefined; chatOptions: Session['chatOptions'] }>();
  /** IDX-67: completed message ids already counted (a re-delivered message is never counted twice). */
  private readonly counted = new Set<string>();
  /** IDX-46: why the last launch of a session failed, so `send` can rethrow a typed error (e.g. ClaudeNotFound). */
  private readonly launchErrors = new Map<string, unknown>();
  /** IDX-713: the launch in flight per session. Create's start, a send's resume and Retry all join it: one CLI start at a time, never two in a row. */
  private readonly launching = new Map<string, Promise<void>>();
  /** ticket 1887: ask about a chat without adding to it. */
  readonly side = new SideQuestions({
    session: (id) => this.get(id),
    allowed: (projectId) => this.deps.labs?.allows(SIDE_QUESTION.labId, { projectId }) ?? false,
    answer: (session, input) => this.sideAnswer(session, input),
    record: (session) => { this.deps.usage?.recordEvent('open', 'chat.side-question', { sessionId: session.id, projectId: session.projectId, cli: session.kind }); },
  });
  /** IDX-713: a chat whose start failed inside `create`. The first send right after reuses that failure instead of starting the CLI a second time. */
  private readonly createFailures = new Map<string, number>();
  /** FS-12: chats whose own copy could not be made, with what to ask for again (Retry). */
  private readonly copyPending = {
    get: (id: string): CopyAsk | undefined => { const v = this.store.ledgerGet(`${COPY_PENDING_KEY}${id}`); return v === undefined ? undefined : JSON.parse(v) as CopyAsk; },
    has: (id: string): boolean => this.store.ledgerGet(`${COPY_PENDING_KEY}${id}`) !== undefined,
    set: (id: string, ask: CopyAsk): void => this.store.ledgerSet(`${COPY_PENDING_KEY}${id}`, JSON.stringify(ask)),
    delete: (id: string): void => this.store.ledgerSet(`${COPY_PENDING_KEY}${id}`, undefined),
  };
  /** ticket 1925: copies being made now: a send that arrives meanwhile waits for the same one. */
  private readonly copyMaking = new Map<string, Promise<void>>();
  /** FS-12: chats the person sent to the project folder after their copy failed. */
  private readonly copyFolderChosen = new Set<string>();
  /** Whether a hand-over resumed the earlier provider session, or had to start a new one. Read once. */
  private readonly handoverNotes = new Map<string, { resumed: boolean; fallback: boolean }>();
  /**
   * Polish A: one launch per session at a time. Eager resume, a send and a pop-out can all ask for the same session
   * while its CLI is still spawning; without this each one passed `needsLaunch` and spawned its own driver, and the
   * map kept only the last (the earlier CLI processes ran on, orphaned). Later callers wait for the same promise.
   */
  private readonly resuming = new Map<string, Promise<Session>>();
  /** IDX-375: provider ids minted by "Start this chat over" that the CLI has not written yet (the next terminal start uses `--session-id`). */
  private readonly startedOver = new Set<string>();
  private readonly modelCache: ModelCache;
  private readonly commandCache: CommandCache;
  private probing: Promise<ModelInfo[]> | null = null;
  /** IDX-63: phone access (Remote Control) per running chat. */
  private readonly phone = new Map<string, PhoneState>();
  private readonly phoneApplying = new Map<string, Promise<PhoneState>>();
  /** IDX-77: a mark being recorded after IDX's own turn; a sync waits for it (IDX's turn is never read back as new). */
  private readonly marking = new Map<string, Promise<void>>();
  private terminals: HandoffTerminals | undefined;
  /** IDX-1662: chats whose held phone message is being typed into their terminal right now, and the gap between its text and Return. */
  private readonly terminalTyping = new Set<string>();
  private readonly terminalTypedAt = new Map<string, number>();
  /** Chats whose Claude terminal is at a prompt by its hooks' own word (Stop / SessionStart / interrupt), until something starts or asks. */
  private readonly terminalReady = new Set<string>();
  private readonly terminalTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly terminalTypeDelayMs = RESTART_RESUME.terminalTypeDelayMs;
  /** IDX-77 live follow: rows read back during the current handoff (refreshed in place as the terminal finishes them). */
  private readonly followed = new Map<string, Map<string, string>>();
  /** ticket 1932: Claude terminal tabs the last sweep found at a bare shell prompt (two in a row = the CLI is gone). */
  private readonly atPrompt = new Set<string>();
  /** ticket 1932: texts IDX itself sent to a Claude chat, so the CLI's copy under another id is not read back; each matches once. */
  private readonly claudeSent = new Map<string, string[]>();
  /** Ticket 1977: chats whose tab is being asked for its conversation. */
  private readonly noting = new Set<string>();
  /** Ticket 1977: one Return to chat at a time per chat. */
  private readonly returning = new Map<string, Promise<Session>>();
  private readonly followTimers = new Map<string, ReturnType<typeof setInterval>>();
  /** Ticket 1986: the agents working under chats that are in their terminal. */
  private readonly terminalAgents = new TerminalAgents({ now: () => this.deps.now(), put: (id, task) => this.putTerminalTask(id, task) });
  private readonly startedAt = Date.now();
  /** Ticket 1998: how far each chat's helper files are read, and the read-back waiting after a burst of hooks. */
  private readonly helperSeen = new Map<string, HelperSeen>();
  private readonly soonTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly syncAgain = new Set<string>();
  private readonly following = new Set<string>();
  /** IDX-77: read-backs of a chat run one at a time (a follow tick racing Return never counts rows twice). */
  private readonly syncChain = new Map<string, Promise<unknown>>();
  /** IDX-77: one handoff decision per chat at a time (two quick "Open in terminal" clicks never make two writers). */
  private readonly handoffChain = new Map<string, Promise<unknown>>();
  /** IDX-468: Grok / Cursor chats whose terminal ran a turn during the current handoff (their store is not read back). */
  private readonly terminalWorked = new Set<string>();
  /** IDX-77: prompts IDX sent since the chat's last store mark (Gemini: tells IDX's own turn from outside rows). */
  private readonly sentSinceMark = new Map<string, string[]>();
  /**
   * IDX-826: prompts IDX sent (Grok, Gemini) whose records the store had not shown at the last read (Grok queues a second message), or that a
   * turn-end read handed over and then could not use (the CLI was already Working on the next message); still IDX's own when they land.
   */
  private readonly unseenOwn = new Map<string, string[]>();
  /** IDX-650: the poll that reads back turns an idle running Grok ran on its own (one timer for all such chats). */
  private wakeTimer: ReturnType<typeof setInterval> | null = null;
  private readonly waking = new Set<string>();
  /** IDX-650: the marker the current run of self-started turns adds to (one divider between two of Rahul's messages). */
  private readonly wakeKeys = new Map<string, string>();
  /** ticket 823: chats whose next user message was typed on the paired phone (the phone gateway marks the input). */
  private readonly phonePrompt = new Set<string>();
  /** ticket 1758: the prompt this send creates was typed by the person; `personMsgs` keeps the ids so a queued message keeps its mark when it is delivered. */
  private readonly personPrompt = new Set<string>();
  private readonly personMsgs = new Set<string>();
  readonly snapshots: TurnSnapshots;
  /** IDX-625 P1: shadow snapshots of the chat's folder at every turn edge, for every CLI (Settings ▸ Chats ▸ Beta features ▸ Turn snapshots). */
  readonly turnSnaps: SnapshotService;
  /** IDX-1166 (wave 5 lane B): review of what the agent changed: scopes, reverts and their undo, accepted marks, line comments, the note after a revert. */
  readonly review: ReviewService;
  /** IDX-1166: parts a user message gets when it is stored (the note put in front of it), by message id, until it arrives. */
  private readonly pendingParts = new Map<string, Part[]>();
  /** IDX-224: images from the CLI's own record are saved under the data dir's image folder. */
  private readonly saveHistoryImage: SaveImage;
  /** IDX-157: when each chat was last used (send, an event from its CLI, a start); idle = now minus this. */
  private readonly lastUsed = new Map<string, number>();
  /** IDX-157: chats being stopped for the lifecycle (idle, cap, release): their stop never changes the chat's status. */
  private lifecycleTimer: ReturnType<typeof setInterval> | null = null;
  /** One idle check at a time: a slow stop must not start the next check on top of itself. */
  private lifecycleInFlight = false;
  /** Ticket 1875: each chat's turn facts and run number. Written by `apply` only; the rules are `turn-state.ts`. */
  private readonly turns = new Map<string, TurnFacts>();
  /** IDX-1627: failed jobs on an idle chat waiting to see whether the agent takes the result (task id -> timer). */
  private readonly failureTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** IDX-1627: the host is going down (quit, restart): a job that ends now ended because of that, never because it failed. */
  private stopping = false;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  /** IDX-199: queued messages the user withdrew: the driver's `messageRemoved` for them is not a loss. */
  private readonly withdrawn = new Set<string>();
  /** IDX-1564: chats whose CLI reports it is compacting the conversation now (from the driver's activity). A typed /compact waits. */
  private readonly compacting = { has: (id: string): boolean => this.facts(id).compacting };
  /** IDX-199: a chat whose held messages are being sent right now (one at a time, in order). */
  private readonly dispatching = new Set<string>();
  /**
   * IDX-1774: chats whose message is being handed to the agent right now (`driver.send` has not returned). The chat is not Working yet in that
   * gap, so a second send (a double Retry) went straight to the agent beside the first and OpenCode refused it ("already has an active ACP
   * prompt"). A send in that gap counts as busy: it is held and goes when the turn ends.
   */
  private readonly handing = new Set<string>();
  /** IDX-199: a redirect is in flight: held messages wait for ITS turn to end, they never jump in front of it. */
  private readonly holdDispatch = new Set<string>();

  /** IDX-357: the `!` commands of the message box. */
  private readonly shellRuns: ShellRuns;
  /** IDX-422: the interrupted-by-restart mark: set at quit / launch, Continue, auto-continue. */
  readonly restart: RestartService;
  /** Ticket 1382: chats whose restart note is being sent: it goes ahead of the messages queued before the restart. */
  private readonly noteAhead = new Set<string>();
  /** A turn ended while its carry-on line was still being sent (`sendAhead`). */
  private readonly endedAhead = new Set<string>();
  private carried: { sessionIds: string[]; at: number } | null = null;
  /** Ticket 1382: the chats that carried on by themselves after this launch (a window that opened late still shows the notice). */
  restartCarriedOn(): { sessionIds: string[]; at: number } | null { return this.carried; }
  /** IDX-398 / IDX-399 / IDX-403: detached shell jobs, job output tails, and attention when a background job ends. */
  readonly jobs: BackgroundJobs;
  /** IDX-702: rule-based chat labels (ticket, branch, area, PR, did line). Failure-safe, off the send path. */
  private readonly labeler: ChatLabeler;
  /** IDX-1132: rolling smart titles. Off until Settings chooses an engine. Never on the send path. */
  private readonly smartTitles: SmartTitles;

  /** IDX-1763: Claude writes titles only when the call is wired and the agent is neither switched off nor gone (ticket 1387: never a switched-off agent). */
  private claudeTitlesUsable(): boolean {
    return this.deps.titleCall !== undefined && this.deps.agentOff?.('claude') !== true && this.deps.agentGone?.('claude') !== true;
  }

  /** The engine that really runs now: the stored choice, else the default (Claude when usable, else local). Tests and a phone-default-off host start with none. */
  private smartEngine(): SmartTitleEngine {
    const stored = this.deps.settings?.get().smartTitles;
    if (stored === undefined && smartTitleDefault(process.env) === 'off') return 'off';
    return resolveSmartEngine(stored, { claudeUsable: this.claudeTitlesUsable(), geminiOff: this.deps.agentOff?.('gemini') === true });
  }

  constructor(private readonly deps: SessionServiceDeps) {
    // ticket 1860: the versions show from the turns already stored, without waiting for a new one.
    setTimeout(() => { if (deps.settings) seedModelAliases(deps.db, deps.settings, deps.log); }, MODEL_SEED_DELAY_MS).unref();
    this.records = new MessageRecords({ db: deps.db, now: () => deps.now(), log: deps.log, giveBack: (sessionId, rowId) => { this.giveBack(sessionId, rowId); }, resumed: (sessionId, rowId) => { this.emit(sessionId, { type: 'message_removed', messageId: rowId }); } });
    this.store = new SessionStore(deps.db);
    this.store.onChatText = (id) => { try { this.whenChatText?.(id); } catch (err) { this.deps.log('chat index note failed', err); } };
    this.jobLedger = new JobLedger(deps.db);
    this.recapReader = new ChatRecapReader(deps.db);
    this.mergedShared = new SharedResult<MergedChat[]>((signal) => this.recapReader.mergedChatsYielding(signal), []);
    this.resultReader = new ChatResultReader(deps.db);
    this.labeler = new ChatLabeler({
      getSession: (id) => this.store.getSession(id),
      messages: (id, first, last) => this.store.messagesForLabels(id, first, last),
      folder: (projectId) => { try { return this.deps.projects.get(projectId).path; } catch { return undefined; } },
      workspace: (id) => { try { const s = this.store.getSession(id); return s ? this.cwdFor(s) : undefined; } catch { return undefined; } },
      save: (id, patch) => {
        const session = this.store.updateSession(id, {
          ...(patch.labels === undefined ? {} : { labels: Object.keys(patch.labels).length > 0 ? patch.labels : undefined }),
          ...(patch.title === undefined ? {} : { title: patch.title }),
        });
        this.emit(id, { type: 'session', session: this.withTurnStart(session) });
      },
      branch: deps.labelBranch,
      log: deps.log,
    });
    this.smartTitles = new SmartTitles({
      now: () => this.deps.now(),
      engine: () => this.smartEngine(),
      complete: (input) => this.smartEngine() === 'claude'
        ? (this.deps.titleCall ? this.deps.titleCall(input) : Promise.resolve(null)) // IDX-1763: one tool-less Claude call, after a turn, never on the send path
        : completeFor(this.smartEngine(), input, this.deps.settings?.get().smartTitlesModel ?? null),
      getSession: (id) => this.store.getSession(id),
      messagesSince: (id, after) => this.store.messagesSince(id, after),
      save: (id, smart) => {
        const session = this.store.updateSession(id, { smart });
        this.emit(id, { type: 'session', session: this.withTurnStart(session) });
        return session;
      },
      index: (id, text, ts) => this.store.search.indexSmart(id, text, ts),
      dailyCount: (since) => (this.deps.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE json_extract(smart, '$.updatedAt') >= ?").get(since) as { n: number }).n,
      log: (msg) => this.deps.log(msg),
    });
    this.shellRuns = new ShellRuns({
      store: this.store,
      emit: (sessionId, event) => { this.emit(sessionId, event); },
      now: () => deps.now(),
      log: deps.log,
      baseEnv: deps.shellBaseEnv,
      enabled: () => deps.settings?.get().shellMode !== false,
      approvalWaiting: (sessionId) => this.store.pendingPermissions(sessionId).some((p) => !(p.isQuestion === true || p.tool === 'AskUserQuestion')),
      folder: (sessionId) => this.cwdFor(this.get(sessionId)),
      accountEnv: async (sessionId) => {
        const profileId = this.get(sessionId).profileId;
        return { env: await deps.profiles.resolveEnv(profileId), unset: (await deps.profiles.resolveLaunch(profileId)).unset };
      },
    });
    this.restart = new RestartService({
      store: this.store,
      now: () => deps.now(),
      log: deps.log,
      settings: () => deps.settings?.get() ?? {},
      emitSession: (session) => { this.emit(session.id, { type: 'session', session: this.withTurnStart(session) }); },
      emitMessage: (sessionId, message) => { this.emit(sessionId, { type: 'message', message }); },
      send: async (sessionId, text) => {
        // Ticket 1382: the note goes ahead of what was queued before the restart (those wait for the reply to the note).
        return this.sendAhead(sessionId, () => this.send(sessionId, { text }));
      },
      returnKeptQueue: (carried) => {
        for (const id of this.store.outboxSessions()) {
          const st = this.store.getSession(id)?.status;
          if (!carried.has(id) && st !== 'working' && st !== 'needs_you') this.returnQueued(id, SENDING.returned.restart);
        }
      },
      atLimit: (s) => this.recentRejectedLimit(s.id, s.profileId) || this.deps.accountAtLimit?.(s.profileId) === true,
      armLimit: (s) => this.armLimitAfterRestart(s),
      limitSent: (sessionId) => this.deps.limitResume?.sentSinceStart?.(sessionId) === true,
      dropLimitWait: (sessionId, only) => { try { return this.deps.limitResume?.takeWaiting?.(sessionId, only); } catch (e) { this.deps.log(`limit resume hook failed: ${(e as Error).message}`); return undefined; } },
      checkAgentQueue: (sessionId) => this.checkAgentQueue(sessionId),
      carriedOn: (sessionIds) => { this.carried = { sessionIds: [...sessionIds], at: deps.now() }; this.deps.restartCarriedOn?.(sessionIds); },
      // IDX-1765: only the person's own chats are listed as cut off: never a worker, a helper chat of the Team Lead or a try lane.
      isMain: (session) => !this.workerSessions.has(session.id) && this.deps.orchestration?.isChild?.(session.id) !== true && !this.deps.laneWorkspace?.(session.id),
      cutOffChanged: (at) => { this.deps.restartCutOffChanged?.(at); },
      terminals: () => {
        const t = this.terminals;
        if (!t?.write || !t.rerun || !t.listen) return undefined;
        return { has: (id) => t.has(id), atShellPrompt: async (id) => await t.atShellPrompt?.(id) ?? null, restoredPending: (id) => t.restoredPending?.(id) ?? false, rerun: (id) => t.rerun!(id), write: (id, d) => t.write!(id, d), listen: (id, cb) => t.listen!(id, cb) };
      },
      // ticket 1932: the note started a turn: a held phone message waits for the CLI's next Stop.
      noteTyped: (sessionId) => { this.terminalReady.delete(sessionId); },
      isAntigravity: (s) => this.isAntigravity(s),
      meteredQuiet: (s) => this.meteredQuiet(s),
      agentGone: (s) => this.agentGoneFor(s),
      ...(deps.agentsKnown ? { agentsKnown: deps.agentsKnown } : {}),
      raiseNeedsYou: (s, line) => { this.deps.attention.raiseRestart(s, line); },
      limitArmed: (sessionId) => this.deps.limitResume?.list().some((r) => r.sessionId === sessionId && r.state !== 'stopped') === true,
      clearNeedsYou: (sessionId) => { this.deps.attention.clearRestart(sessionId); },
      isGeminiTerminal: (s) => hooklessKind(s.kind) && s.handoff !== undefined && !this.isAntigravity(s), // IDX-468: Grok and Cursor terminals have no Claude hooks either
    });
    this.jobs = new BackgroundJobs({
      now: () => deps.now(),
      put: (sessionId, message) => { this.emit(sessionId, { type: 'message', message: this.saveMessage(message) }); },
      folder: (sessionId) => { const s = this.store.getSession(sessionId); return s ? this.cwdFor(s) : undefined; },
      getMessage: (id) => this.store.getMessage(id),
      recentMessages: (sessionId) => this.store.listMessages(sessionId, { limit: MESSAGE_PAGE_SIZE }),
      onEnded: (sessionId, task, outcome) => {
        const s = this.store.getSession(sessionId);
        if (!s || s.archived) return;
        // IDX-403: a finished job is only the quiet New reply mark. IDX-1627: a failed one asks for the person only when nobody else will handle it.
        if (outcome === 'failed') this.jobFailed(sessionId, task);
        else if (outcome === 'completed' || outcome === 'ended') this.deps.attention.raise(s, 'done');
      },
      log: (msg) => deps.log(msg),
      changed: () => { deps.workChanged?.(); },
      // IDX-1644: the helpers and background jobs the agent process owns are kept per chat, so a restart can name what it cut off.
      sdkChanged: (sessionId) => {
        this.restart.noteLive(sessionId, this.jobs.snapshot()
          .filter((j) => j.sessionId === sessionId && j.kind === 'sdk' && j.proven)
          .map((j) => ({ name: j.name, kind: j.helper ? 'helper' as const : 'job' as const, startedAt: j.startedAt, ...(j.endless && !j.helper ? { endless: true as const } : {}) })));
      },
      adopted: (sessionId, task, state) => { this.restart.noteAdopted(sessionId, task, state); },
      isLive: (id) => this.isLive(id) || this.terminalAgents.has(id),
      history: deps.jobHistory,
      ledger: this.jobLedger,
    });
    // IDX-1627: a failed job's Needs you item ended (dismissed, or a later turn ended well): its row stops saying it needs the person.
    deps.attention.onJobCleared = (sessionId, jobId) => { this.jobs.stamp(sessionId, jobId, { needsYou: false }); };
    this.modelCache = new ModelCache(join(deps.paths.root, MODELS.cacheFile), deps.now);
    this.commandCache = new CommandCache(join(deps.paths.root, COMPOSER.commandCacheFile));
    this.snapshots = new TurnSnapshots(join(deps.paths.root, DIFFS.dirName), deps.log, deps.now);
    this.turnSnaps = new SnapshotService({
      root: join(deps.paths.root, SNAPSHOTS.dirName), log: deps.log, now: deps.now,
      allows: (projectId) => deps.labs?.allows(SNAPSHOTS.labId, { projectId }) ?? false,
    });
    this.review = new ReviewService({
      db: deps.db, now: deps.now, log: deps.log, snapshots: this.snapshots, turnSnaps: this.turnSnaps,
      host: {
        session: (id) => { const s = this.get(id); return { id: s.id, projectId: s.projectId, cwd: this.cwdFor(s), title: s.title }; },
        prompts: (id) => this.promptsOf(id),
        filesChanged: (id) => this.store.filesChangedMessages(id),
        getMessage: (id) => this.store.getMessage(id),
        snapshotBefore: async (id) => { const s = this.get(id); try { return (await this.turnSnaps.before(s.projectId, this.cwdFor(s), 'before-revert', id)) !== null; } catch { return false; } },
        send: (id, input) => this.send(id, input),
        refreshMessage: (id, messageId) => this.refreshMessage(id, messageId),
        ship: (id) => { const r = this.deps.ship?.get(id); return { fixSends: r?.fixSends ?? 0, shipHold: r?.shipHold ?? false }; },
      },
    });
    queueMicrotask(() => this.review.sweep());
    this.saveHistoryImage = historyImageSaver(join(deps.paths.root, COMPOSER.imageStoreDir));
  }

  list(opts: { projectId?: string | undefined; includeArchived?: boolean | undefined } = {}): Session[] {
    return this.store.listSessions(opts).map((s) => this.withTurnStart(s));
  }

  get(id: string): Session {
    const s = this.store.getSession(id);
    if (!s) throw notFound('session', id);
    return this.withTurnStart(s);
  }

  /** ticket 1959: the last row before the turn each chat is in began: a self-started turn adds no prompt row to mark its start. */
  private readonly turnFrom = new Map<string, string | undefined>();

  /** ticket 1959: each chat's count of messages not sent, as the windows were last told. */
  private readonly unsentTold = new Map<string, number>();

  /** IDX-1163: the running turn's start (kept in memory, so a restart never shows a stale one) on a working chat. Every chat sent out goes through here: one without it takes the step and the time off the row that shows it. */
  private withTurnStart(s: Session): Session {
    // Ticket 1750: a named stop rides on the session while it is in error (memory only; a restart leaves the plain error card).
    const { stop: named, since: at, step: activity } = this.facts(s.id);
    // ticket 1906: after a restart a refusal is read back from the driver's own sentence, so the card still offers another model.
    const stop = s.status === 'error' ? named ?? refusalOf(s.lastError) : undefined;
    if (stop !== undefined) s = { ...s, lastStop: stop };
    // ticket 1959: messages that did not go show outside their own chat too.
    const unsent = this.store.outboxUnsent(s.id, this.deps.now() - SENDING.paused.askMs);
    this.unsentTold.set(s.id, unsent);
    if (unsent > 0) s = { ...s, unsent };
    if (s.status !== 'working' || at === undefined) return s;
    return { ...s, turnStartedAt: at, ...(activity ? { activity } : {}) };
  }

  /**
   * IDX-933: what a chat is doing as an email about it goes out: its state, its CLI's name and the agent's latest words (its last text
   * reply part). Null when the chat is gone. Never throws.
   */
  emailContext(sessionId: string): { status: string; cli?: string | undefined; said?: string | undefined } | null {
    try {
      const s = this.store.getSession(sessionId);
      if (!s) return null;
      let cli: string | undefined;
      try { cli = CLI_READINESS.names[ACCOUNT_KIND_INFO[this.deps.profiles.kind(s.profileId)].agent as keyof typeof CLI_READINESS.names]; } catch { cli = undefined; }
      const last = this.store.listMessages(sessionId, { limit: EMAIL.scanMessages }).filter((m) => m.role === 'assistant' && !m.parentToolUseId)
        .map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim()).filter((t) => t !== '').pop();
      return { status: s.status, ...(cli ? { cli } : {}), ...(last ? { said: last } : {}) };
    } catch { return null; }
  }

  /** IDX-699: chats (any CLI, terminal chats too) that are Working now. A chat waiting on the person is not work. */
  workingCount(): number {
    return this.store.listSessions({}).filter((x) => x.status === 'working').length;
  }

  /** Carry-ons after a passing error and agents' own scheduled wakes that are still to come. */
  dueLater(): number {
    return this.passing.list().length + [...this.live.keys()].filter((id) => this.store.busyReady(id) && this.hasScheduledWork(id)).length;
  }

  /** IDX-699: background jobs running now (see BackgroundJobs.runningCount). */
  jobsRunning(): number {
    return this.jobs.runningCount();
  }

  /** IDX-67: chats with a running CLI process. */
  liveCount(): number {
    return this.live.size;
  }

  isLive(id: string): boolean {
    return this.live.has(id);
  }

  /** IDX-827: records what a CLI was last used with. Memory only: a failed write never blocks a chat. */
  private rememberLastUsed(kind: string, patch: Parameters<LastUsedStore['put']>[1]): void {
    if (kind === 'shell' || Object.keys(patch).length === 0) return;
    try { this.deps.lastUsed?.put(kind, patch); } catch (err) { this.deps.log('remembering the last model failed', err); }
  }

  /**
   * IDX-827: the remembered model if the account's current list still has it (else undefined = the CLI's own default).
   * IDX-1957: never a billed Cursor model. It is billed per token, so only a model named for this chat (picked, or confirmed) runs on it.
   */
  private async rememberedModel(kind: string, profileId: string, model: string | undefined): Promise<string | undefined> {
    if (model === undefined) return undefined;
    let ids: string[] = [];
    try {
      const wait = new Promise<undefined>((r) => { setTimeout(() => r(undefined), LAST_USED.listWaitMs).unref?.(); });
      const list = await Promise.race([this.deps.accountModels?.(profileId), wait]);
      ids = (list ?? []).filter((m) => kind !== 'cursor' || isIncludedModel(m)).map((m) => m.id);
    } catch { ids = []; }
    if (ids.length === 0 && kind === 'claude') ids = this.modelCache.read().map((m) => m.value);
    return modelIfListed(model, ids, [MODELS.defaultAlias, MODELS.autoAlias]);
  }

  /** ticket 1925: chats being made for a window's first message, by that message's `clientId`. */
  private readonly makingFor = new Map<string, Promise<unknown>>();

  private onceFor<T>(clientId: string, make: () => Promise<T>): Promise<T> {
    const going = this.makingFor.get(clientId) as Promise<T> | undefined;
    if (going) return going;
    const made = make().finally(() => this.makingFor.delete(clientId));
    this.makingFor.set(clientId, made);
    return made;
  }

  /** The chat already made for this message (also before a restart), until the message itself reaches it. */
  private madeFor(clientId: string, profileId: string | undefined): Session | undefined {
    const id = this.store.ledgerGet(`${MADE_FOR_KEY}${clientId}`);
    const s = id === undefined ? undefined : this.store.getSession(id);
    return s && !s.archived && (profileId === undefined || s.profileId === profileId) ? s : undefined;
  }

  async create(raw: CreateSessionInput): Promise<Session> {
    const { clientId } = raw;
    if (clientId === undefined) return this.createNow(raw);
    return this.onceFor(clientId, async () => this.madeFor(clientId, raw.profileId) ?? this.createNow(raw));
  }

  private async createNow(raw: CreateSessionInput): Promise<Session> {
    const input = { ...raw, kind: this.kindFor(raw.kind, raw.profileId) };
    if (input.kind === 'codex') this.requireCodex(input.projectId); // IDX-1167: refused before anything is recorded
    this.factoryFor(input.kind);
    // IDX-46: no Claude Code → a typed error before anything is recorded, so the UI keeps the prompt and says how to fix it.
    await this.ensureCli(input.kind);
    const project = this.deps.projects.get(input.projectId);
    const profile = this.deps.profiles.get(input.profileId ?? DEFAULT_PROFILE_ID);
    // IDX-68: a metered account runs only where the user confirmed it (never picked by IDX on its own).
    this.deps.profiles.requireConsent(profile.id, project.id, input.meteredConsent);
    // IDX-747: "At the month limit: Stop new API-key chats" (Labs ▸ Spend alerts). Only a new chat; a running one is never cut off.
    const spendStop = this.deps.profiles.isMetered(profile.id) ? this.deps.spendGate?.() ?? null : null;
    if (spendStop !== null) throw conflict(spendStop);
    const now = this.deps.now();
    // IDX-827: nothing chosen for this chat (a phone, a plain "new chat") = what this CLI was last used with.
    const last = input.kind === 'shell' || input.asPicked === true ? {} : this.deps.lastUsed?.get(input.kind) ?? {};
    const model = input.model ?? await this.rememberedModel(input.kind, profile.id, last.model);
    const chatOptions = input.chatOptions?.effort === undefined && last.effort && (input.kind === 'claude' || input.kind === 'grok' || EFFORT_ONLY_KINDS.includes(input.kind)) ? { ...(input.chatOptions ?? {}), effort: last.effort } : input.chatOptions;
    const session: Session = {
      id: newId(), projectId: project.id, profileId: profile.id, kind: input.kind,
      title: input.title?.trim() || this.antigravityTitle(profile.id, project.name, now) || DEFAULT_SESSION_TITLE, status: 'idle',
      // Ticket 1759: a title given at create (the person, a tool, the phone, a worker) is a name chosen on purpose: the CLI's own title never replaces it.
      ...(input.title?.trim() ? { titleSource: 'user' as const } : {}),
      ...(model === undefined ? {} : { model }),
      // IDX-63: like a terminal `claude`, a new chat starts in the user's `permissions.defaultMode`. IDX-827: else the CLI's last mode (never Bypass: that is asked for, not inherited).
      permissionMode: input.permissionMode ?? (last.mode !== undefined && last.mode !== 'bypass' ? last.mode : null) ?? (input.kind === 'claude' ? this.claudeDefaults().permissionMode : null) ?? 'ask',
      ...(chatOptionsFor(input.kind, chatOptions, ACCOUNT_KIND_INFO[this.deps.profiles.kind(profile.id)].agent === 'antigravity') ? { chatOptions: chatOptionsFor(input.kind, chatOptions, ACCOUNT_KIND_INFO[this.deps.profiles.kind(profile.id)].agent === 'antigravity')! } : {}),
      createdAt: now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    this.store.pruneLedger(MADE_FOR_KEY, now - DAY_MS);
    if (input.clientId !== undefined) this.store.ledgerSet(`${MADE_FOR_KEY}${input.clientId}`, session.id);
    if (input.role === 'master') {
      this.deps.master?.link(project.id, session.id, input.masterAll === true);
      // IDX-1587: the master's name is the app's word for it (the caller sets it): no first prompt and no CLI title replaces it.
      if (input.title?.trim()) { this.store.updateSession(session.id, { titleSource: 'user' }); session.titleSource = 'user'; }
    }
    if (input.worker === true) this.workerSessions.add(session.id);
    if (session.permissionMode === 'bypass') this.noteBypassFromPhone(session.id, input.phoneName);
    this.rememberLastUsed(session.kind, { ...(input.model !== undefined && session.model ? { model: session.model } : {}), ...(input.permissionMode !== undefined ? { mode: session.permissionMode } : {}), ...(input.chatOptions?.effort ? { effort: input.chatOptions.effort } : {}) });
    this.graduateIfMany(project.id, session.kind);
    this.deps.metrics?.count(`chats.started.${session.kind}`);
    this.deps.usage?.recordEvent('open', 'chat.new', { sessionId: session.id, projectId: session.projectId, cli: session.kind });
    this.emit(session.id, { type: 'session', session: this.get(session.id) });
    if (input.deferStart !== true && session.kind !== 'shell') {
      let copyAsk: string | { fromDir?: string; ownCopy: true } = { ownCopy: true };
      try {
        if (input.continueFrom) {
          copyAsk = input.continueFrom;
          await this.makeCopy(session, input.continueFrom);
        } else {
          const worker = input.copyFromSessionId !== undefined;
          const remembered = this.deps.copyChoice?.(project.id);
          if (input.rememberCopy === true && input.ownCopy !== undefined && !worker) this.deps.rememberCopyChoice?.(project.id, input.ownCopy);
          if (copyWanted({ ownCopy: input.ownCopy, remembered, worker })) {
            let fromDir: string | undefined;
            if (worker && input.copyFromSessionId) {
              try {
                const other = this.get(input.copyFromSessionId);
                if (other.projectId === project.id) fromDir = this.cwdFor(other);
              } catch { /* unknown chat: the copy starts from the project */ }
            }
            copyAsk = { ...(fromDir ? { fromDir } : {}), ownCopy: true };
            await this.makeCopy(session, copyAsk);
          }
        }
      } catch (err) {
        // FS-12: a chat that wanted its own copy never falls back to the shared project folder by itself. Nothing starts; the
        // start failure says why, Retry tries the copy again, and only the person's "Start in the project folder instead" runs it there.
        this.deps.log('per-chat copy was not made', err);
        this.copyPending.set(session.id, copyAsk);
        this.createFailures.set(session.id, this.deps.now());
        return this.apply(session.id, { type: 'launchFailed', error: launchError('Start', conflict(copyFailureMessage(err))) }).session;
      }
    }
    if (input.deferStart === true) return this.get(session.id);
    const resumeFrom = input.resumeProvider;
    let resumed = false;
    try {
      if (resumeFrom) {
        // One writer: the earlier chat's process lets go. Its rows and provider session id stay.
        try { await this.stop(resumeFrom.fromSessionId); } catch (err) { this.deps.log('hand-over could not stop the earlier session', err); }
        try {
          await this.launch(session, { kind: 'resume', providerSessionId: resumeFrom.providerSessionId, fork: false });
          resumed = true;
        } catch (err) {
          this.deps.log('hand-over resume failed; starting a new session', err);
          await this.launch(session, { kind: 'start' });
        }
      } else {
        await this.launch(session, { kind: 'start' });
      }
      this.deps.afterLaunch?.(this.get(session.id));
    } catch (err) {
      this.createFailures.set(session.id, this.deps.now()); // IDX-713: the send that follows shows this failure; it does not start the CLI again
      if (resumeFrom) this.handoverNotes.set(session.id, { resumed: false, fallback: true });
      return this.apply(session.id, { type: 'launchFailed', error: launchError('Start', err) }).session;
    }
    if (resumeFrom) this.handoverNotes.set(session.id, { resumed, fallback: !resumed });
    return this.get(session.id);
  }

  /**
   * FS-12: the person chose to run this chat in the shared project folder after its own copy could not be made. Only this chat;
   * the project's choice for new chats is not changed. Starts the chat; a message that was not sent stays as it was (its Retry sends it).
   */
  async startInProjectFolder(id: string): Promise<Session> {
    const session = this.get(id);
    if (!this.copyBlocked(session)) return this.resume(id, { restart: true });
    this.copyPending.delete(id);
    this.copyFolderChosen.add(id);
    this.deps.copyInFolder?.(id);
    this.copyNote(id, 'copy-in-folder', COPY_FAILURE.inFolderNote);
    return this.resume(id, { restart: true });
  }

  /** One quiet line in the chat about where it works now. Never fails the start. */
  private copyNote(id: string, key: string, title: string): void {
    try {
      const ts = this.deps.now();
      const message: Message = { id: `${key}:${newId()}`, sessionId: id, role: 'system', ts, parts: [{ type: 'notice', kind: 'info', title, detail: new Date(ts).toISOString(), tone: 'info' }] };
      this.emit(id, { type: 'message', message: this.saveMessage(message) });
    } catch (e) { this.deps.log(`session ${id}: folder line failed: ${(e as Error).message}`); }
  }

  /** The chat's copy, written down as wanted before git is asked and crossed out once it is there. */
  private makeCopy(session: Session, ask: CopyAsk): Promise<void> {
    let going = this.copyMaking.get(session.id);
    if (!going) {
      this.copyPending.set(session.id, ask);
      going = (async () => { await this.deps.prepareCopy?.(session, ask); this.copyPending.delete(session.id); })()
        .finally(() => this.copyMaking.delete(session.id));
      this.copyMaking.set(session.id, going);
    }
    return going;
  }

  /**
   * FS-12: true while this chat wanted its own copy and has none. Survives a host restart through the stored failure line
   * (the in-memory set is lost), so a send after a restart still never runs in the project folder unasked.
   */
  private copyBlocked(session: Session): boolean {
    if (this.copyFolderChosen.has(session.id)) return false;
    if (this.copyPending.has(session.id) || this.deps.copyRemoved?.(session.id)) return true;
    return session.status === 'error' && classifyStartFailure(session.lastError ?? '') === 'no-copy' && !this.deps.copyWorkspace?.(session.id);
  }

  /** FS-12: before any start of a chat whose copy is missing, try the copy again; a refusal stops the start with the plain reason. */
  private async copyGate(session: Session): Promise<void> {
    if (!this.copyBlocked(session)) return;
    try {
      if (this.deps.copyRemoved?.(session.id)) {
        await this.deps.restoreCopy?.(session.id);
        this.copyNote(session.id, 'copy-restored', COPY_FAILURE.restoredNote);
        this.copyPending.delete(session.id);
      } else await this.makeCopy(session, this.copyPending.get(session.id) ?? { ownCopy: true });
    } catch (err) {
      this.deps.log('per-chat copy was not made (retry)', err);
      if (!this.copyPending.has(session.id)) this.copyPending.set(session.id, { ownCopy: true });
      throw conflict(copyFailureMessage(err));
    }
  }

  /** Ticket 1916: before a message runs in a chat whose copy was removed. A CLI still running from the old folder is stopped first. */
  private async bringCopyBack(session: Session): Promise<void> {
    if (this.live.has(session.id)) await this.stop(session.id);
    try {
      await this.copyGate(session);
    } catch (err) {
      // The chat's failed start offers "Start in the project folder instead".
      this.apply(session.id, { type: 'launchFailed', error: launchError('Start', err) });
      throw err;
    }
  }

  /** Read once: whether the hand-over resumed the earlier provider session. */
  takeHandoverNote(id: string): { resumed: boolean; fallback: boolean } | undefined {
    const note = this.handoverNotes.get(id);
    this.handoverNotes.delete(id);
    return note;
  }

  /**
   * A project-less chat: a fresh sandbox (generated `chat-<id>` name, titled later by the first prompt)
   * plus a Claude session in it. Params are validated before anything is created; if the session cannot
   * be recorded, the sandbox is discarded so a failed call leaves nothing behind.
   */
  async quickStart(input: Omit<CreateSessionInput, 'projectId' | 'kind' | 'title'> & { firstPrompt?: string | undefined; kind?: Session['kind'] | undefined } = {}): Promise<{ project: Project; session: Session }> {
    const { clientId } = input;
    if (clientId === undefined) return this.quickStartNow(input);
    return this.onceFor(clientId, async () => {
      const made = this.madeFor(clientId, input.profileId);
      return made ? { project: this.deps.projects.get(made.projectId), session: made } : this.quickStartNow(input);
    });
  }

  private async quickStartNow(input: Omit<CreateSessionInput, 'projectId' | 'kind' | 'title'> & { firstPrompt?: string | undefined; kind?: Session['kind'] | undefined }): Promise<{ project: Project; session: Session }> {
    const { firstPrompt, kind: asked, ...sessionInput } = input;
    // A phone names the assistant. The desktop still defaults to Claude, and a profile of another CLI still wins (kindFor).
    const kind = this.kindFor(asked ?? 'claude', sessionInput.profileId);
    this.factoryFor(kind);
    // IDX-68: a new quick chat's folder has no confirms yet; a metered account needs this request's confirm.
    if (sessionInput.profileId && this.deps.profiles.isMetered(sessionInput.profileId) && sessionInput.meteredConsent !== true) throw conflict(ACCOUNTS.copy.meteredRequired);
    await this.ensureCli(kind); // before the sandbox exists: a missing CLI leaves nothing behind
    const project = await this.deps.projects.createSandbox({ name: quickChatName(), autoNamed: true, firstPrompt });
    try {
      const session = await this.createNow({ ...sessionInput, projectId: project.id, kind });
      return { project: this.deps.projects.get(project.id), session };
    } catch (err) {
      await this.deps.projects.discardSandbox(project.id).catch((e: unknown) => this.deps.log(`quick start rollback failed for ${project.id}`, e));
      throw err;
    }
  }

  smartSummarise(id: string): Promise<{ status: 'ok' | 'off' | 'failed' | 'capped' | 'busy' | 'empty'; session?: Session }> {
    this.get(id);
    return this.smartTitles.summarise(id);
  }

  /** IDX-1553: the chat models Ollama has installed, for the Smart titles model row. A GET to the loopback address only. */
  smartTitleModels(): ReturnType<typeof localModels> { return localModels(); }

  rename(id: string, title: string): Session {
    this.get(id);
    // IDX-180: a rename is the user's word: no first prompt and no CLI title ever replaces it.
    return this.update(id, { title: title.trim(), titleSource: 'user', titleFull: undefined });
  }

  setPinned(id: string, pinned: boolean): Session {
    this.get(id);
    return this.update(id, { pinned });
  }

  async archive(id: string): Promise<Session> {
    // ticket 174: archiving is not activity: the chat keeps its place in every list, so Restore puts it back where it was.
    const { lastEventAt } = this.get(id);
    // ticket 1932: its terminal tab is shown nowhere once the chat is archived: read it back and close it (Restore opens the chat view).
    if (this.get(id).handoff) await this.returnToChat(id, { noResume: true });
    this.stopFollow(id); // IDX-77: an archived chat is not followed
    this.deps.orchestration?.cancelQueued?.(id);
    await this.shellRuns.stopSession(id); // IDX-357: its `!` commands end with it
    await this.stop(id);
    this.apply(id, { type: 'archived' });
    this.deps.snooze?.forget(id);
    this.deps.limitResume?.forget(id);
    this.passing.reset(id);
    return this.update(id, { archived: true, archivedAt: this.deps.now(), archivedReason: 'you', lastEventAt });
  }

  private emptySweepCount = 0;
  /** ticket 176: what the sweeps archived, handed out once so the app can say so (nothing disappears silently). */
  takeEmptySweepCount(): number { const n = this.emptySweepCount; this.emptySweepCount = 0; return n; }

  /**
   * ticket 176: a chat with ZERO messages that sat idle for `idleMs` is archived (reversible, reason "empty"). These are the
   * blank "New chat" rows v0.1.17/18 left behind; a new chat is a draft now, so none are made. A live one is stopped first.
   */
  async archiveEmptyChats(idleMs: number = Number(process.env[CHAT_PROCESSES.envEmptyChatIdleMs]) || CHAT_PROCESSES.emptyChatIdleMs, opts: { once?: boolean } = {}): Promise<string[]> {
    // IDX-192: the ongoing sweep is opt-in (Settings > General > Tidy up empty chats, off by default); `once` is the one-time
    // migration of v0.1.17/18 leftovers. A chat holding an unsent draft is never created now, so nothing else should be blank.
    if (!opts.once && this.deps.settings?.get().tidyEmptyChats !== true) return [];
    const ids = this.store.emptyChatIds(this.deps.now() - idleMs);
    const done: string[] = [];
    for (const id of ids) {
      if (this.isAntigravity(id)) continue; // IDX-275: its words live in the terminal, so it has no messages here by design
      try {
        const { lastEventAt } = this.get(id);
        this.stopFollow(id);
        await this.stop(id);
        this.update(id, { archived: true, archivedAt: this.deps.now(), archivedReason: 'empty', lastEventAt });
        done.push(id);
      } catch (err) {
        this.deps.log(`empty chat ${id} not archived`, err);
      }
    }
    this.emptySweepCount += done.length;
    return done;
  }

  /** Settings ▸ Archive ▸ Restore. Not resumed here: the next send resumes it. A hidden project comes back with it. */
  unarchive(id: string): Session {
    const session = this.get(id);
    if (this.deps.projects.get(session.projectId).archived) this.deps.projects.unarchive(session.projectId);
    if (!session.archived) return session;
    const restored = this.update(id, { archived: false, archivedAt: undefined, archivedReason: undefined });
    if (restored.handoff) this.startFollow(id);
    // IDX-110: a restored chat next to another one in a quick chat lists it under Projects.
    this.graduateIfMany(session.projectId, session.kind);
    return restored;
  }

  /** Settings ▸ Connections (audit Later): MCP servers of `id` when it runs, else of the most recent running Claude session. */
  async mcpStatus(id: string | undefined): Promise<{ sessionId: string | null; servers: McpServer[] }> {
    const candidates = [...(id ? [id] : []), ...this.store.listSessions({}).map((s) => s.id).filter((s) => s !== id)];
    for (const sid of candidates) {
      const driver = this.usableDriver(sid);
      if (driver && isClaude(driver)) return { sessionId: sid, servers: await driver.mcpServers() };
    }
    return { sessionId: null, servers: [] };
  }

  /**
   * IDX-537: what fills the chat's context window. Claude: asked of the running CLI now (full detail, never after a turn); a chat whose process is
   * not running answers `waiting`, nothing is started. The other CLIs answer their level (CONTEXT_MAP.cli) with no slices: Grok's total and the
   * meter's numbers live in the chat's own `context` part, which the window already has.
   */
  /**
   * Ticket 757: Claude's latest compaction summary from the driver, else from the session file.
   * The text is not turned into a transcript row.
   */
  async compactSummary(id: string): Promise<string | null> {
    const live = this.usableDriver(id);
    const direct = live && typeof (live as { compactSummaryText?: unknown }).compactSummaryText === 'function'
      ? (live as unknown as { compactSummaryText: () => string | null }).compactSummaryText()
      : null;
    if (direct) return direct;
    const session = this.store.getSession(id);
    if (!session?.providerSessionId || session.kind !== 'claude') return null;
    try {
      // ticket 1936: the file's end, not the whole conversation (that parse held every chat on each compaction).
      const dir = this.cwdFor(session);
      const folder = findTranscriptDir(await this.claudeConfigDirs(session), dir, session.providerSessionId);
      if (folder) return await latestCompactSummary(transcriptFilePath(folder, dir, session.providerSessionId));
      const history = await loadClaudeHistory(session.providerSessionId, id, { dir, now: () => this.deps.now(), fns: await this.transcriptFns(session) });
      return history.compactSummary;
    } catch {
      return null;
    }
  }

  async contextMap(id: string): Promise<ContextMap> {
    const session = this.get(id);
    const cli = session.kind === 'claude' || session.kind === 'codex' || session.kind === 'grok' || session.kind === 'cursor' || session.kind === 'kimi' || session.kind === 'opencode' || session.kind === 'dsh' ? session.kind : this.agyAgent(session) ? 'antigravity' : 'gemini';
    const base = { sessionId: id, cli, takenAt: Date.now(), slices: [] };
    if (cli !== 'claude') return { ...base, level: CONTEXT_MAP.cli[cli].level };
    const driver = this.usableDriver(id);
    if (!driver || !isClaude(driver)) return { ...base, level: 'breakdown', waiting: true };
    return (await driver.contextMap()) ?? { ...base, level: 'breakdown', waiting: true };
  }

  /**
   * IDX-239: what the CLI loaded for this chat. Claude: asked of the running CLI now (a chat whose process is not running answers `waiting`;
   * nothing is started), then each item is given the file it came from when that file exists. Gemini, Grok and Cursor: the slash commands their
   * session advertised, the rest "not reported". Antigravity (terminal): nothing is reported. Never sends a prompt.
   */
  async cliLoaded(id: string): Promise<CliLoaded> {
    const session = this.get(id);
    const cli = session.kind === 'claude' || session.kind === 'codex' || session.kind === 'grok' || session.kind === 'cursor' || session.kind === 'kimi' || session.kind === 'opencode' ? session.kind : this.agyAgent(session) ? 'antigravity' : 'gemini';
    const now = Date.now();
    const driver = this.usableDriver(id);
    if (cli === 'claude') {
      const waiting: CliLoaded = { sessionId: id, cli, takenAt: now, groups: [], waiting: true };
      if (!driver || !isClaude(driver)) return waiting;
      const loaded = await driver.cliLoaded();
      if (!loaded) return waiting;
      return locateLoaded(loaded, { project: this.cwdFor(session), config: await this.claudeConfigDir(session) });
    }
    const commands = cli !== 'antigravity' && driver && hasCatalog(driver) ? await driver.supportedCommands() : null;
    return commandsOnlyLoaded(commands, id, cli, now);
  }

  /** The plan-limit report of one account, asked of a Claude chat already running on it. undefined = no such chat, or it did not answer in time. */
  async liveUsage(profileId: string): Promise<unknown> {
    for (const [id, l] of this.live) {
      if ((l.launchedAs ?? this.store.getSession(id)?.profileId) !== profileId) continue;
      const driver = this.usableDriver(id);
      if (!driver || !isClaude(driver) || !driver.planUsage) continue;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([driver.planUsage(), new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), USAGE_READERS.timeoutMs); })]);
      } finally { clearTimeout(timer); }
    }
    return undefined;
  }

  /** ticket 201: reconnect one MCP server of a running Claude chat; returns the fresh list. */
  async mcpReconnect(id: string, name: string): Promise<{ sessionId: string; servers: McpServer[] }> {
    const driver = this.mcpDriver(id);
    await driver.reconnectMcpServer(name);
    return { sessionId: id, servers: await driver.mcpServers() };
  }

  /** ticket 201: turn one MCP server of a running Claude chat on or off. */
  async mcpToggle(id: string, name: string, enabled: boolean): Promise<{ sessionId: string; servers: McpServer[] }> {
    const driver = this.mcpDriver(id);
    await driver.toggleMcpServer(name, enabled);
    return { sessionId: id, servers: await driver.mcpServers() };
  }

  private mcpDriver(id: string): ClaudeSessionDriver {
    this.get(id);
    const driver = this.usableDriver(id);
    if (!driver || !isClaude(driver)) throw conflict('The chat is not running. Send a message to start it, then try again.');
    return driver;
  }

  /** IDX-350: the project's earlier prompts, newest first (Up and Ctrl+R in the message box). */
  promptHistory(projectId: string, limit?: number): Promise<string[]> {
    return this.store.promptHistory(projectId, limit ?? PROMPT_HISTORY.limit);
  }

  /** Full-text search over message text (⌘K, audit Later). */
  search(query: string, limit?: number, sessionId?: string): SessionSearchHit[] {
    const n = limit ?? SEARCH.defaultLimit;
    const one = sessionId === undefined ? {} : { sessionIds: [sessionId] };
    // IDX-700: the index answers once it is switched on and filled; until then (or switched off) the old scan does, on the words alone.
    if (this.store.search.ready()) return this.store.search.search(query, { limit: n, ...one });
    const text = parseSearchQuery(query).text;
    return text.length < SEARCH.minQueryChars ? [] : this.store.searchMessages(text, { limit: n, radius: SEARCH.snippetRadiusChars, sessionId });
  }

  /** ticket 2004: ⌘F counts the whole chat, from the stored rows (tool steps too), whatever the window has on screen. */
  find(sessionId: string, query: string): Array<{ messageId: string; ts: number; n: number }> {
    this.get(sessionId);
    return this.store.findInSession(sessionId, query);
  }

  /** IDX-705 O1: the recap card's facts (stored rows only). The Claude transcript path is given only when the file is there. */
  async recap(id: string): Promise<ChatRecap> {
    const session = this.get(id);
    let transcriptPath: string | null = null;
    if (session.kind === 'claude' && session.providerSessionId) {
      try {
        const file = transcriptFilePath(await this.claudeConfigDir(session), this.cwdFor(session), session.providerSessionId);
        if (existsSync(file)) transcriptPath = file;
      } catch { /* no project or folder: no path, never a guess */ }
    }
    return this.recapReader.recap(session, transcriptPath);
  }

  /** IDX-674 P0: the chat's latest finished answer (summary, files, diff id); stored rows only. */
  result(id: string, opts: { detail?: boolean } = {}): ChatResult | null {
    return this.resultReader.result(this.get(id), opts);
  }

  /**
   * ticket 2049: the same result, read once the files the agent did not report have been looked for (that ends a moment after the turn). `unsure`:
   * it lists no file, and no snapshot from before and after the turn shows that none changed.
   */
  async settledResult(id: string, opts: { detail?: boolean } = {}): Promise<ChatResult | null> {
    await this.filesLookup.get(id);
    const r = this.result(id, opts);
    if (!r || r.files.count > 0 || r.steps === 0) return r;
    const owner = this.turnOwner(this.get(id));
    const turn = this.turnSnaps.turnsOf(owner).at(-1);
    const range = turn ? this.turnSnaps.range(owner, turn.messageId) : null;
    return range?.end && range.end.doneAt >= r.finishedAt ? r : { ...r, files: { ...r.files, unsure: true } };
  }

  /** ticket 2049: per chat, the look for its last turn's unreported files, while it runs. */
  private readonly filesLookup = new Map<string, Promise<void>>();
  private lookForFiles(id: string, look: Promise<void>): void {
    const done: Promise<void> = look.catch((err: unknown) => this.deps.log(`files of the turn for ${id} dropped`, err)).finally(() => { if (this.filesLookup.get(id) === done) this.filesLookup.delete(id); });
    this.filesLookup.set(id, done);
  }

  /** IDX-674 P0: what finished since `since` (default: a day ago), newest first. */
  results(p: ChatResultsParams): ChatResult[] {
    const since = p.since ?? this.deps.now() - PHONE_REMOTE.results.catchupDefaultMs;
    return this.resultReader.results(this.list({ includeArchived: false }), since, p.limit ?? PHONE_REMOTE.results.catchupMax);
  }

  /** IDX-705 O2: New chat suggestions (ticket, branch, then words via the IDX-700 index). */
  suggest(p: SuggestParams): ChatSuggestion[] {
    return this.recapReader.suggest(p, { now: this.deps.now(), ftsReady: this.store.search.ready() });
  }

  /** IDX-1113: one stored message of this chat (a phone's picture preview). Undefined when the chat or message is not there. */
  messageOf(sessionId: string, messageId: string): Message | undefined {
    this.get(sessionId);
    const m = this.store.getMessage(messageId);
    return m && m.sessionId === sessionId ? m : undefined;
  }

  /** IDX-705 O4: chats that merged their own pull request. */
  /** IDX-1642: stepwise, shared and time-limited (`recap/merged-cache.ts`); never blocks the host and never throws. */
  mergedPrs(): Promise<MergedChat[]> { return this.mergedShared.get(); }

  /** IDX-700: the search index (Settings > Data, ⌘K's "still building" line). */
  searchIndex(): ChatSearchIndex { return this.store.search; }

  messages(id: string, opts: { beforeTs?: number | undefined; beforeId?: string | undefined; limit?: number | undefined; live?: boolean | undefined } = {}): { messages: Message[]; pendingPermissions: Permission[] } {
    this.get(id);
    const limit = opts.limit ?? MESSAGE_PAGE_SIZE;
    const newest = opts.beforeTs === undefined && opts.beforeId === undefined;
    // IDX-1870: a window's page also carries what is still being written. Held deltas leave first, so none of them arrives after this reply.
    if (opts.live) this.live.get(id)?.deltas.flush();
    const stored = this.store.listMessages(id, { beforeTs: opts.beforeTs, beforeId: opts.beforeId, limit });
    const page = opts.live && newest ? this.partials.merge(id, stored, stored.length >= limit) : stored;
    // IDX-199: what is still waiting for the agent shows after a reload too (it is not a stored message yet).
    // IDX-505: a CLI with its own queue (Grok) keeps the line in order: a reload shows each message's place in it (0 = runs next).
    const own = isSendingKind(this.get(id).kind) && SEND_MODE[this.get(id).kind as SendingKind] === 'native-queue';
    const waiting = newest
      ? this.store.outboxQueued(id).map((e, i) => (own && e.heldBy === 'cli' ? { ...this.queuedMessage(e), queuePosition: i } : this.queuedMessage(e))) : [];
    // ticket 1878: paused messages sit where they were sent: each belongs to the page whose span of time holds it.
    const floor = stored.length >= limit ? stored[0]?.ts : undefined;
    const paused = this.store.outboxPaused(id)
      .filter((e) => (floor === undefined || e.createdAt >= floor) && (opts.beforeTs === undefined || e.createdAt < opts.beforeTs))
      .map((e) => this.pausedMessage(e));
    const rows = paused.length > 0 ? [...page, ...paused].sort((a, b) => a.ts - b.ts) : page;
    return { messages: this.records.stamp([...rows, ...waiting]), pendingPermissions: this.store.pendingPermissions(id).map((p) => this.withRisk(p)) };
  }

  /**
   * Hands the turn to the driver. The driver emits the user message itself (contract id rule:
   * user message id = the returned `messageId`), so the host persists it from that event.
   * A session that is not live is resumed first.
   */
  /**
   * IDX-1587 (hand-off): who started the turn a chat is in. A window's own send (the person typing) is announced with `expectPerson` right
   * before `send`; any other send (a notice, a worker report, a scheduled wake, another chat's note) is automatic. A send to an idle chat sets
   * the origin of the turn it starts; a person's message to a working chat also counts (the person is steering it).
   */
  private readonly personNext = new Set<string>();
  /** IDX-1899: carry on after a passing error. */
  readonly passing: PassingRetry = new PassingRetry({
    now: () => this.deps.now(),
    log: (m) => this.deps.log(m),
    stillWanted: (id, error) => {
      const s = this.store.getSession(id);
      return s !== undefined && s.status === 'error' && s.lastError === error && !s.archived && !s.handoff && this.deps.settings?.get().retryPassingErrors !== false
        && this.agentOffFor(s) === null && this.store.pendingPermissions(id).length === 0 && !this.atPlanLimit(id) && !this.meteredQuiet(s);
    },
    carryOn: async (id) => {
      const messages = this.store.listMessages(id, { limit: LIMIT_CARD.resume.tailRows });
      const text = lineToSend(this.get(id).kind, messages, toolStillOpen(messages));
      const say = (title: string): void => this.addRow(id, { id: newId(), sessionId: id, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', title }] });
      // Ahead of what was queued behind the failed turn: that goes when this one ends. The row is written once the line has really gone.
      try { await this.sendAhead(id, () => this.sendAgain(id, text)); } catch (e) { say(PASSING_RETRY.copy.failed); throw e; }
      say(PASSING_RETRY.copy.carried);
    },
    changed: (items) => { this.deps.broadcast('passingRetry.changed', { items }); this.deps.workChanged?.(); },
    gaveUp: (id, byPerson) => {
      this.returnHeld(id, SENDING.returned.exited);
      // ticket 1972: the error was quiet while the app handled it. It gave up, so now the chat asks for the person.
      const s = this.store.getSession(id);
      if (!byPerson && s?.status === 'error') this.deps.attention.sync(s, this.store.pendingPermissions(id).length > 0);
    },
    read: () => this.store.ledgerGet(PASSING_RETRY.ledgerKey),
    write: (v) => { this.store.ledgerSet(PASSING_RETRY.ledgerKey, v); },
  });

  /** Chats whose agent ended while no turn ran: there is nothing to carry on. */
  private readonly diedIdle = new Set<string>();

  /** ticket 1972: the app will carry this chat on by itself (a passing error's wait, or a wait for a limit reset). */
  carryingOn(id: string): boolean {
    return this.passing.isCarrying(id) || this.deps.limitResume?.list().some((r) => r.sessionId === id && r.state === 'waiting') === true;
  }

  /** ticket 1972: an automatic run may only lower a chat's mode. Never remembered as the person's last used one. */
  async lowerMode(id: string, mode: PermissionMode): Promise<void> {
    const current = this.get(id).permissionMode;
    if (current === mode || stricterMode(current ?? 'ask', mode) !== mode) return;
    await (await this.settingsDriver(id))?.setMode(mode);
    this.update(id, { permissionMode: mode });
  }

  /** IDX-1899: a turn just failed. Wait and carry on only for a busy service, a dropped network or an agent that died mid-turn. */
  private notePassingError(id: string, stopKind: string | undefined, error: string | undefined): void {
    const s = this.store.getSession(id);
    if (!s) return;
    // ticket 1906: only the kind is kept, so the time chats stand still can be told by cause.
    this.deps.incident?.('turn-stopped', stopKind === 'refusal' ? 'stop.refusal' : this.atPlanLimit(id) ? 'stop.limit' : `stop.${failureClassOf({ message: error })}`, { sessionId: id, projectId: s.projectId });
    if (s.kind === 'shell' || s.handoff || this.atPlanLimit(id) || this.meteredQuiet(s) || (this.diedIdle.delete(id) && AGENT_EXIT.test(error ?? ''))) return;
    if (this.deps.settings?.get().retryPassingErrors === false || !error || !isPassingError(error, stopKind, this.deps.now())) return;
    this.passing.failed(id, error);
  }
  private readonly turnOrigins = {
    get: (id: string): TurnOrigin | undefined => this.facts(id).origin,
    set: (id: string, origin: TurnOrigin): void => { this.apply(id, { type: 'originNoted', origin }); },
  };
  expectPerson(id: string): void { this.personNext.add(id); }
  turnByPerson(id: string): boolean {
    const st = this.store.getSession(id)?.status;
    return (st === 'working' || st === 'needs_you') && this.turnOrigins.get(id) === 'person';
  }

  /** IDX-1587: question cards the host raised itself (not a CLI's): request id -> what to do with the answer, and the status to go back to. */
  private readonly hostAsks = new Map<string, { onAnswer: (picked: string | null) => void | Promise<void>; prior: SessionStatus }>();

  /**
   * IDX-1587: puts a question card in a chat that waits for the PERSON (a coordinator's note to a chat above its ceiling: "Send / Don't send").
   * It is the ordinary question card (same tool, same renderer, same guards); no chat can answer it (`via: 'agent'` is refused). `onAnswer`
   * gets the chosen label, or null for a skip, a close or a restart. Returns the request id.
   */
  askPerson(id: string, spec: { question: string; header: string; options: Array<{ label: string; description: string }>; onAnswer: (picked: string | null) => void | Promise<void> }): string {
    const before = this.get(id);
    const permission: Permission = {
      id: `${HOST_ASK_PREFIX}${newId()}`, sessionId: id, tool: 'AskUserQuestion', ts: this.deps.now(), isQuestion: true, allowAlways: false, defaultToNo: false,
      input: { questions: [{ question: spec.question, header: spec.header, multiSelect: false, options: spec.options }] },
    };
    this.store.insertPermission(permission);
    this.hostAsks.set(permission.id, { onAnswer: spec.onAnswer, prior: before.status });
    this.emit(id, { type: 'permission', permission: this.withRisk(permission) });
    this.apply(id, { type: 'hostQuestionAsked' });
    return permission.id;
  }

  private answerHostAsk(id: string, permissionId: string, decision: PermissionDecision, extra: AnswerExtra): Permission {
    if (extra.via === 'agent') throw conflict('Only the person answers this question.');
    const ask = this.hostAsks.get(permissionId)!;
    this.hostAsks.delete(permissionId);
    const first = extra.answers ? Object.values(extra.answers)[0] : undefined;
    const picked = decision === 'allow' ? (Array.isArray(first) ? first[0] ?? null : first ?? null) : null;
    const resolved = this.onPermissionResolved(id, permissionId, decision);
    if (!resolved) throw notFound('permission', permissionId);
    // The card put the chat in needs_you; with nothing else waiting and no turn running it goes back to where it was.
    const live = this.live.get(id);
    this.apply(id, { type: 'hostQuestionAnswered', prior: ask.prior, agentWorking: !!live && !live.paused && live.driver.status === 'working', pending: this.store.pendingPermissions(id).length });
    void Promise.resolve().then(() => ask.onAnswer(picked)).catch((err) => this.deps.log(`host question answer failed for ${id}`, err));
    return resolved;
  }

  /**
   * ticket 1874: a person's message (a window, a phone, or any sender that names it) is written down before anything is awaited, and the same
   * `clientId` again gets the first answer, never a second turn. `from` = the window's connection; `replaces` = queued rows sent again here.
   */
  async send(id: string, input: HostSendInput, opts: { from?: number | undefined; replaces?: readonly string[] | undefined; /** ticket 1889: for the agent only, never shown (put after the text for a CLI that takes no hidden context). */ context?: string | undefined } = {}): Promise<{ messageId: string; saved?: false }> {
    this.get(id);
    // Ticket 1920: a phone cannot name the Mac's files, so its Resume sends what the paused row itself holds, words and pictures.
    if (input.via === 'phone' && input.resume === true && input.clientId !== undefined) {
      const held = this.store.outboxPaused(id).find((e) => e.clientId === input.clientId);
      if (held) input = { ...input, text: held.text, ...(held.images.length > 0 ? { images: held.images } : {}) };
    }
    const record = this.personNext.has(id) || input.clientId !== undefined || input.via === 'phone' || opts.replaces !== undefined;
    let ran = false;
    const text = input.bundle?.map((b) => b.text).join('\n\n');
    const person = this.personNext.has(id) || input.via === 'phone';
    const sent = this.records.accept(id, input, { record, from: opts.from, replaces: opts.replaces, text }, () => {
      ran = true;
      // IDX-1883: owed before the send, so a turn that starts (or ends) inside it is counted; a send that fails owes nothing.
      if (person) this.deps.finish?.owe(id);
      // A command (`/model`) stays a command: the carried conversation waits for the first real message.
      const carried = isSlashCommand(input.text) ? undefined : this.takeCarried(id);
      return this.deliver(id, carried ? withCarried(input, carried) : input, opts.context).then(async (result) => {
        if (carried?.replaces) await this.retireReplaced(carried.replaces, carried.at ?? 0).catch((err: unknown) => this.deps.log(`chat ${carried.replaces} not archived after its hand-over`, err));
        return result;
      }, (err: unknown) => {
        if (carried) this.keepCarried(id, carried);
        if (person) this.deps.finish?.forget(id);
        throw err;
      });
    });
    if (input.clientId !== undefined) this.store.ledgerSet(`${MADE_FOR_KEY}${input.clientId}`, undefined); // ticket 1925: the chat has it now
    if (!ran) this.personNext.delete(id);
    else if (person) this.passing.reset(id); // IDX-1899: the person's own message ends a wait and starts the count again
    return sent.catch((err: unknown) => {
      if (err instanceof ChooseFirst) return this.holdForChoice(id, input);
      throw err;
    });
  }

  /** Ticket 1977: kept in the chat as not sent, with the reason; it goes once, after the person's pick. */
  private holdForChoice(id: string, input: HostSendInput): { messageId: string } {
    const images = input.images ?? [];
    const same = this.store.outboxPaused(id).find((e) => e.reason === TERMINAL_CONVERSATION.copy.notSent
      && (input.clientId !== undefined ? e.clientId === input.clientId : e.text === input.text && e.images.join() === images.join()));
    if (same) return { messageId: same.id };
    const messageId = randomUUID();
    this.store.outboxAdd({ id: messageId, sessionId: id, text: input.text, images, delivery: 'queue', heldBy: 'host', state: 'returned', reason: TERMINAL_CONVERSATION.copy.notSent, createdAt: this.deps.now(), ...(input.clientId ? { clientId: input.clientId } : {}) });
    this.giveBack(id, messageId);
    return { messageId };
  }

  private async sendHeldForChoice(id: string): Promise<void> {
    for (const e of this.store.outboxPaused(id).filter((x) => x.reason === TERMINAL_CONVERSATION.copy.notSent)) {
      const { clientId } = this.pausedMessage(e);
      try { await this.send(id, { text: e.text, ...(e.images.length > 0 ? { images: e.images } : {}), clientId, resume: true }); } catch (err) {
        this.deps.log(`session ${id}: a message that waited for the pick was not sent`, err);
        return;
      }
    }
  }

  /** A line the app sends by itself. When it repeats a message the CLI refused (`lineToSend`), that message's pictures go with it. */
  sendAgain(id: string, text: string): Promise<{ messageId: string; saved?: false }> {
    const last = this.store.listMessages(id, { limit: LIMIT_CARD.resume.tailRows })
      .findLast((m) => m.role === 'user' && m.parentToolUseId === undefined && m.queued !== true && m.parts.some((p) => p.type === 'text'));
    const prompt = last?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    const images = prompt && (text === prompt || text.startsWith(`${prompt}\n\n`)) ? last!.parts.flatMap((p) => (p.type === 'image' ? [p.path] : [])) : [];
    return this.send(id, { text, ...(images.length > 0 ? { images } : {}) });
  }

  /** A hand-over's quoted conversation and pictures, kept in the database: a reload, an update or a send from the phone still carries it. */
  keepCarried(id: string, carried: Carried): void {
    this.store.ledgerSet(`${CARRIED_KEY}${id}`, JSON.stringify(carried));
  }

  /** The old chat of a "continue in another agent". It stays when the person has used it again since, or it is busy. */
  private async retireReplaced(id: string, since: number): Promise<void> {
    const old = this.store.getSession(id);
    if (!old || old.archived || old.status === 'working' || old.status === 'needs_you') return;
    if (this.store.listMessages(id, { limit: LIMIT_CARD.resume.tailRows }).some((m) => m.role === 'user' && m.ts > since)) return;
    await this.archive(id);
  }

  private takeCarried(id: string): Carried | undefined {
    const raw = this.store.ledgerGet(`${CARRIED_KEY}${id}`);
    if (raw === undefined) return undefined;
    this.store.ledgerSet(`${CARRIED_KEY}${id}`, undefined);
    return JSON.parse(raw) as Carried;
  }

  private async deliver(id: string, input: HostSendInput, extra?: string): Promise<{ messageId: string; saved?: false }> {
    const session = this.get(id);
    const byPerson = this.personNext.delete(id);
    // IDX-1587: the turn is the person's only while every message in it is the person's. A message from a window starts (or joins) a person turn;
    // any other send (a notice, a wake, another chat's note) starts an automatic turn, and one that joins a RUNNING turn makes it automatic
    // (the agent now also acts on words the person did not type). The mark is cleared when the turn ends (`turn-state.ts`).
    if (byPerson) { if (session.status !== 'working' && session.status !== 'needs_you') this.turnOrigins.set(id, 'person'); else if (this.turnOrigins.get(id) !== 'auto') this.turnOrigins.set(id, 'person'); }
    else this.turnOrigins.set(id, 'auto');
    if (session.archived) throw conflict('Session is archived');
    if (input.resume === true && input.text.trim() === '' && !input.images?.length) throw conflict(SEND_LATENCY.copy.blank); // its paused row is gone
    // IDX-77: one writer at a time: while the chat continues in a terminal, IDX never writes to it.
    // IDX-1662: a phone may type into a CLAUDE terminal (below); every other writer stays locked out.
    if (session.handoff) {
      if (input.via === 'phone') return this.sendToTerminal(session, input);
      throw conflict(CHAT_SYNC.lockedMessage);
    }
    // IDX-1564: one compaction at a time. A second /compact while one runs fails in the CLI and wipes the first one's "Compacting" line.
    if (this.compacting.has(id) && COMPACT_ROW.command.test(input.text.trim())) throw conflict(COMPACT_ROW.alreadyRunning);
    const off = this.agentOffFor(session); // Ticket 1387: a chat on a switched-off agent stays readable; nothing is sent
    if (off) throw conflict(AGENT_PRESENCE.offLine(AGENT_CHOICE_LABEL[off as keyof typeof AGENT_CHOICE_LABEL] ?? off));
    // IDX-1608: a coordinator chat that is long, or that the person left for a long time, starts a new conversation first (its chat, name and history stay).
    // Never mid-turn: the rules refuse while it works or a question waits. Fault-isolated: a failure here is a normal send.
    if (this.deps.fresh) { try { await this.deps.fresh.beforeSend(id); } catch (err) { this.deps.log(`fresh start check for ${id} failed`, err); } }
    // IDX-63/77: never write on top of turns a terminal (or another app) added; reload them first (and restart a stale CLI).
    await this.syncFromStore(id);
    // Ticket 1916: a CLI still running from a copy that has since been removed is restarted, so the launch below brings the copy back.
    if (this.deps.copyRemoved?.(id)) await this.bringCopyBack(session);
    // IDX-77: a baseline before IDX's first turn, so rows another writer adds during it are read back at turn end.
    if (session.kind === 'claude' && session.providerSessionId && this.store.getTranscriptMark(id) === undefined) await this.recordMark(id);
    // IDX-1601: a start or resume still running is waited for first. The driver is registered before it is ready, so a second send (a retry, or
    // a message sent while the host restarts the chat) found it "live" and failed with "Cannot send: the chat is new". A launch that failed is
    // not an answer here: the checks below decide again.
    const starting = this.launching.get(id) ?? this.resuming.get(id);
    if (starting) await starting.then(() => undefined, () => undefined);
    // ticket 2009: the CLI reads the summarise point when it starts, so an idle one started with another value is restarted before this message.
    if (this.summarisePointDue(id) && !busy(this.get(id).status) && !this.handing.has(id) && !this.dispatching.has(id) && !this.busyReason(id)) await this.restartForSummarisePoint(id);
    if (this.needsLaunch(id)) {
      // IDX-713: the start inside `create` just failed and nothing has started since: that failure is the answer (one wait, not two).
      if (this.takeCreateFailure(id)) {
        const cause = this.launchErrors.get(id);
        if (isClaudeNotFound(cause)) throw cause;
        throw conflict(this.get(id).lastError ?? 'Session could not be started');
      }
      if (await this.asksFirst(this.get(id))) throw new ChooseFirst(TERMINAL_CONVERSATION.copy.chooseFirst);
      const resumed = await this.resume(id);
      if (this.needsLaunch(id)) {
        // IDX-1668: no CLI runs a turn for this chat, so it cannot stay Working behind the failed send.
        this.apply(id, { type: 'sendNotStarted' });
        const cause = this.launchErrors.get(id);
        if (isClaudeNotFound(cause)) throw cause;
        throw conflict(resumed.lastError ?? 'Session could not be resumed');
      }
    }
    const driver = this.requireLive(id);
    this.touch(id);
    // ticket 1959: the person wrote, so they took over: also in a turn the agent started by itself, where no new turn begins.
    if (byPerson || input.via === 'phone') { try { this.deps.limitResume?.turnStarted(id); } catch (e) { this.deps.log(`limit resume hook failed: ${(e as Error).message}`); } }
    this.stoppers.delete(id); // a stop asked for before this message can no longer name a row of its turn
    this.lastPrompt.delete(id); // ticket 1865: only a message of this send or later can be the one a refusal left unsent
    this.store.ledgerSet(`${SIGN_IN_UNSENT_KEY}${id}`, undefined);
    // ticket 1915: a person who writes to a cut-off chat before it was carried on: the note goes with their message, and what was already
    // waiting goes first, in order. The restart note itself (`noteAhead`) goes ahead of the queue.
    let cutNote: string | undefined;
    if (!this.noteAhead.has(id) && input.delivery !== 'redirect') {
      cutNote = this.restart.noteFor(id);
      for (let n = this.store.outboxQueued(id, 'host').length; n > 0; n--) {
        const st = this.get(id).status;
        if (driver.midTurnInput !== true && (st === 'working' || st === 'needs_you')) break;
        await this.dispatchHeld(id);
      }
    }
    const first = !this.store.hasUserMessage(id);
    if (!first) await this.noteSwitch(id);
    // IDX-199: an agent that cannot take a message mid-turn (Gemini ACP: a second prompt aborts the running one) gets the message
    // held by IDX, in order, and sent when its turn ends. Never pushed in (that would stop the turn), never shown as "sent now".
    const delivery = input.delivery ?? 'queue';
    const midTurn = busy(this.get(id).status);
    // IDX-505: Grok queues a second prompt itself (and does not abort the running one), so it gets the message at once; it cannot steer, so Send now is refused.
    const queuesItself = driver.queuesMidTurn === true;
    const waiting = midTurn || this.handing.has(id) || this.dispatching.has(id) || (!this.noteAhead.has(id) && this.store.outboxQueued(id, 'host').length > 0);
    if (driver.midTurnInput !== true && delivery === 'now' && waiting && isSendingKind(session.kind)) throw conflict(sendingCopy(session.kind).nowRefused);
    // ticket 1915: the person took a cut-off chat over, so it is not carried on after their queued message.
    if (driver.midTurnInput !== true && waiting && cutNote !== undefined) this.restart.clear(id);
    if (driver.midTurnInput !== true && !queuesItself && delivery !== 'redirect' && waiting) {
      const held = this.holdMessage(id, extra ? { ...input, text: `${input.text}\n\n${extra}` } : input);
      // Held behind rows kept for a carry-on while nothing runs: no turn will end to send them, so send now, oldest first.
      if (!midTurn && !this.handing.has(id)) { this.passing.cancel(id); void this.dispatchHeld(id); }
      return held;
    }
    const redirecting = delivery === 'redirect' && driver.midTurnInput !== true && midTurn;
    if (redirecting) this.holdDispatch.add(id);
    try {
      if (session.status !== 'working') this.sentAt.set(id, this.deps.now());
      if (input.via === 'phone') this.phonePrompt.add(id);
      if (byPerson || input.via === 'phone') this.personPrompt.add(id);
      this.noteOwnPrompt(id, input.text);
      this.wakeKeys.delete(id); // IDX-650: turns the CLI runs on its own after this message get a divider of their own
      // A Claude slash command goes alone (the driver sends nothing hidden with it), so nothing is taken or marked as handed over: it
      // goes with the next ordinary message.
      const alone = goesAlone(session.kind, input.text);
      const shellContext = alone ? null : this.takeShellContext(id, driver);
      // The setup this agent has not had: the first message of the chat, or of a conversation that had to start over. A command goes
      // without it, so it stays owed to the next ordinary message.
      // ticket 1936: after a compaction the setup is owed once more.
      if (first || this.deps.rules?.due?.(id) === true) this.unbriefed.add(id);
      const setup = !alone && this.unbriefed.has(id) ? this.setupFor(session, driver) : undefined;
      const measured = alone ? undefined : this.measuredLine(id, driver); // IDX-662: what IDX measured since the person last wrote
      // IDX-1166: after a revert the agent hears of it once, in front of the owner's next message (section 4.4); never on its own.
      const note = alone ? null : this.review.pendingNote(id);
      const noteInContext = note !== null && driver.acceptsContext === true;
      // IDX-1608: the brief of a fresh start goes first, once, hidden (the chat shows only what the person typed; the divider row shows the brief).
      const freshBrief = alone ? undefined : this.deps.fresh?.takeBrief(id);
      const context = alone ? '' : [cutNote, setup?.where, freshBrief?.text, setup?.master, setup?.rules, setup?.memory, measured, shellContext?.text, noteInContext ? note.text : undefined, driver.acceptsContext === true ? extra : undefined].filter((t): t is string => t !== undefined && t !== '').join('\n\n');
      const toSend = toSendInput(extra && driver.acceptsContext !== true ? { ...input, text: `${input.text}\n\n${extra}` } : input);
      this.handing.add(id);
      const sent = await this.records.handOver(() => driver.send({ ...(note !== null && !noteInContext ? { ...toSend, text: `${note.text}\n\n${toSend.text}` } : toSend), ...(context !== '' ? { context: hiddenContext(context) } : {}) }));
      if (note !== null) this.noteSpent(id, sent.messageId, note.text, noteInContext ? undefined : toSend.text);
      freshBrief?.commit(sent.messageId);
      setup?.commit();
      shellContext?.commit();
      if (!alone || cutNote === undefined) this.restart.clear(id); // IDX-422: a new message ends the interruption mark
      this.deps.metrics?.count(`prompts.${session.kind}`);
      if (first) this.titleFromFirstPrompt(id, input.text, input.images);
      this.labeler.schedule(id);
      // ticket 1867: the agent has it, but its row was not written: never reported as plainly fine.
      return this.unsaved.has(sent.messageId) ? { ...sent, saved: false as const } : sent;
    } catch (err) {
      this.apply(id, { type: 'sendFailed', error: `Send failed: ${errorMessage(err)}` });
      throw err;
    } finally {
      this.handing.delete(id);
      this.phonePrompt.delete(id);
      this.personPrompt.delete(id);
      if (redirecting) this.holdDispatch.delete(id);
      if (delivery === 'redirect') this.endRedirectHold(id);
    }
  }

  /** IDX-839: redirect holds (interrupt with `redirect`, waiting for the send that follows) and their grace timers. */
  private readonly redirectHolds = new Map<string, ReturnType<typeof setTimeout>>();

  private holdForRedirect(id: string): void {
    this.endRedirectHold(id);
    this.holdDispatch.add(id);
    const t = setTimeout(() => {
      this.endRedirectHold(id);
      // No send came: the turn already ended, so what IDX held goes now, as it would have.
      const st = this.store.getSession(id)?.status;
      if (st !== undefined && st !== 'working' && st !== 'needs_you') void this.dispatchHeld(id);
    }, WORKING_WATCHDOG.redirectGraceMs);
    t.unref?.();
    this.redirectHolds.set(id, t);
  }

  private endRedirectHold(id: string): void {
    const t = this.redirectHolds.get(id);
    if (t === undefined) return;
    clearTimeout(t);
    this.redirectHolds.delete(id);
    this.holdDispatch.delete(id);
  }

  /**
   * IDX-357: run a command the user typed after `!`. Only the user's Enter in shell mode calls this; nothing the agent says does.
   * The row is on screen when this resolves; the run goes on in the background.
   */
  async runShell(id: string, command: string): Promise<{ messageId: string }> {
    const session = this.get(id);
    if (session.archived) throw conflict('Session is archived');
    if (session.kind === 'shell') throw conflict('This chat is a terminal: type the command there.');
    await this.copyGate(session); // ticket 1916: never in the project folder because the chat's copy was removed
    const { messageId } = await this.shellRuns.run(id, command);
    this.touch(id);
    this.deps.metrics?.count('shell.run');
    this.deps.usage?.recordEvent('terminal', 'terminal.run', { sessionId: id, projectId: session.projectId });
    return { messageId };
  }

  async stopShell(id: string, messageId: string): Promise<void> {
    this.get(id);
    if (!await this.shellRuns.stop(messageId)) throw conflict(SHELL_MODE.copy.notRunning);
  }

  /**
   * IDX-357: the finished `!` commands the agent has not read yet, as context for the message about to be sent. An agent that cannot
   * take context (a Gemini terminal) marks them "unsupported" on their row instead. `commit` marks them read once the send went through.
   */
  private takeShellContext(id: string, driver: SessionDriver): { text: string; commit(): void } | null {
    const rows = this.store.pendingShellRuns(id);
    if (rows.length === 0) return null;
    const mark = (state: ShellPart['context']): void => {
      for (const m of rows) {
        const parts = m.parts.map((p) => (p.type === 'shell' && p.context === 'pending' ? { ...p, context: state } : p));
        this.emit(id, { type: 'message', message: this.saveMessage({ ...m, parts }) });
      }
    };
    if (driver.acceptsContext !== true) { mark('unsupported'); return null; }
    const runs = rows.flatMap((m) => m.parts.filter((p): p is ShellPart => p.type === 'shell'));
    return { text: shellContextText(runs, runs[0]?.cwd ?? ''), commit: () => { mark('sent'); } };
  }

  /** IDX-662: the chat's measured totals over every stored turn (the header shows them). */
  measured(id: string): ChatMeasure {
    const session = this.get(id);
    // IDX-1606: the total can never exceed the time since the chat was created.
    return chatMeasure(this.store.turnSummaries(id).map((r) => ({ role: 'system', parts: r.parts })), session.kind, { maxMs: Math.max(0, this.deps.now() - session.createdAt) });
  }

  /**
   * IDX-693 (was IDX-662): a hidden calibration line with IDX's own figures for the turns that ended since the person last wrote, only
   * when they were a real task (`TURN_ACTUALS.measured.calibrationMinMs`), cost only for a metered account, and phrased so the agent does
   * not report it: IDX shows actuals itself. Nothing when the agent cannot take context.
   */
  private measuredLine(id: string, driver: SessionDriver): string | undefined {
    if (driver.acceptsContext !== true) return undefined;
    const summaries = this.store.turnSummariesSinceUser(id);
    if (summaries === undefined) return undefined;
    const since = summaries.map((r) => turnMeasure({ role: 'system', parts: r.parts })).filter((t): t is TurnMeasure => t !== null);
    let metered = false;
    try { metered = this.deps.profiles.isMetered(this.get(id).profileId); } catch { /* unknown account = not metered: no dollar figure */ }
    const text = measuredContext(since, { metered });
    return text === '' ? undefined : text;
  }

  /** Chats whose agent has not had the hidden setup yet. */
  private readonly unbriefed = new Set<string>();

  /** The hidden setup an agent gets once per conversation of its own: where it is, its instructions, the rules and the app's notes. */
  private setupFor(session: Session, driver: SessionDriver): { where?: string | undefined; master?: string | undefined; rules?: string | undefined; memory?: string | undefined; commit: () => void } {
    const takes = driver.acceptsContext === true;
    // IDX-547: CLIs without a system-prompt channel get the Working rules once, hidden, ahead of the message.
    const rules = takes && channelFor(session.kind) === 'first-turn' ? this.deps.rules?.pack(session.projectId) : undefined;
    const rulesText = rules && rules.text !== '' ? rules.text : undefined;
    // Notes the app keeps. Claude already has them in the system prompt. Everyone else who can take context gets them once, here.
    const mem = this.memoryFor(session);
    const memText = takes && mem && mem.channel === 'preface' && mem.text !== '' ? mem.text : undefined;
    // IDX-1836: where the chat is, for the CLIs without a system-prompt channel (Claude gets it at launch).
    // IDX-1587: a master chat on another agent gets its instructions too (it cannot be limited to reading there).
    const own = takes && session.kind !== 'claude';
    return {
      where: own ? this.projectContext(session) : undefined,
      master: own ? this.deps.master?.restrictionFor(session.id)?.instructions : undefined,
      rules: rulesText,
      memory: memText,
      commit: () => {
        this.unbriefed.delete(session.id);
        this.deps.rules?.clearDue?.(session.id);
        if (rules && rulesText !== undefined) this.deps.rules?.recordSent(session.id, rulesText, rules.ruleIds);
        if (mem && mem.channel !== 'system-prompt') this.rememberGiven(session.id, session.kind, mem.channel === 'preface' && !takes ? { ...mem, channel: 'none', text: '', itemIds: [] } : mem);
      },
    };
  }

  /** IDX-199: keep a message for an agent that is busy and cannot read one now. Persisted at once; sent when the turn ends. */
  private holdMessage(id: string, input: UserInput): { messageId: string } {
    const messageId = randomUUID();
    const ts = this.deps.now();
    const images = input.images ?? [];
    this.records.own(messageId, () => this.store.outboxAdd({ id: messageId, sessionId: id, text: input.text, images, delivery: 'queue', heldBy: 'host', state: 'queued', createdAt: ts }));
    this.emit(id, { type: 'message', message: this.queuedMessage(this.store.outboxGet(messageId)!) });
    return { messageId };
  }

  /** IDX-199: an outbox entry as the transcript shows it (never stored as a message until the agent reads it). */
  private queuedMessage(e: OutboxEntry): Message {
    return {
      id: e.id, sessionId: e.sessionId, role: 'user', ts: e.createdAt, ...(e.clientId ? { clientId: e.clientId } : {}), queued: true, queuedAs: e.delivery === 'now' ? 'now' : 'next', heldBy: e.heldBy,
      parts: [...(e.text.length > 0 ? [{ type: 'text' as const, text: e.text }] : []), ...e.images.map((path) => ({ type: 'image' as const, path })), ...this.reviewParts(e.sessionId, e.id),
        // IDX-1662: a message held for a terminal says why it waits (the phone shows this notice under the bubble).
        ...(e.reason === CHAT_SYNC.phoneTerminal.queueMark ? [{ type: 'notice' as const, kind: 'info' as const, title: CHAT_SYNC.phoneTerminal.waiting, tone: 'info' as const }] : [])],
    };
  }

  /**
   * IDX-1662: a message from a phone to a chat open as a Claude terminal. Typed into the running CLI (one paste, then Return) only when its
   * hooks say it is idle and it has started; otherwise held (outbox, `phone:terminal`) and typed when it goes idle. The chat's own (SDK)
   * path stays locked: the terminal is the only writer. Any other CLI, a closed terminal and pictures are refused in plain words.
   */
  private async sendToTerminal(session: Session, input: HostSendInput): Promise<{ messageId: string }> {
    const id = session.id;
    if (session.kind !== 'claude') throw conflict(CHAT_SYNC.phoneTerminal.notClaude(CHAT_TERMINAL.name[session.kind] ?? 'This agent'));
    const tid = session.handoff?.terminalId;
    if (!tid || !this.terminals?.write || !this.terminals.has(tid)) throw conflict(CHAT_SYNC.phoneTerminal.closed);
    if (input.images && input.images.length > 0) throw conflict(CHAT_SYNC.phoneTerminal.noPictures);
    if (pastePayload(input.text) === null) throw invalid('Message is empty');
    // The phone guard checked these already; they are checked again here, so no other route to this method can skip them.
    const facts = this.terminalFacts(id);
    const why = facts ? terminalSendRefusal(input.text, facts) : null;
    if (why) throw conflict(why);
    if (this.restart.cliUp(tid) && this.terminals.acceptsPaste && !this.terminals.acceptsPaste(tid)) throw conflict(CHAT_SYNC.phoneTerminal.noPaste);
    const waiting = this.store.outboxQueued(id, 'host').length > 0;
    // ticket 1932: the hooks are not enough: a CLI that exited leaves the shell, which would run the words. Looked at first, then checked again.
    const running = !waiting && this.terminalIdle(session, tid) && await this.cliRunning(tid);
    if (running && this.terminalIdle(this.get(id), tid) && this.store.outboxQueued(id, 'host').length === 0) {
      const messageId = randomUUID();
      this.touch(id);
      await this.records.handOver(() => this.typeIntoTerminal(id, tid, input.text));
      this.records.own(messageId, () => undefined);
      return { messageId };
    }
    const messageId = randomUUID();
    this.records.own(messageId, () => this.store.outboxAdd({ id: messageId, sessionId: id, text: input.text, images: [], delivery: 'queue', heldBy: 'host', state: 'queued', reason: CHAT_SYNC.phoneTerminal.queueMark, createdAt: this.deps.now() }));
    this.emit(id, { type: 'message', message: this.queuedMessage(this.store.outboxGet(messageId)!) });
    return { messageId };
  }

  private async cliRunning(terminalId: string): Promise<boolean> {
    const probe = this.terminals?.atShellPrompt;
    return !probe || await this.terminals!.atShellPrompt!(terminalId) === false;
  }

  /** IDX-1662: Claude in this tab has started (past the trust screen) and its hooks say no turn runs and nothing waits on the person. */
  private terminalIdle(session: Session, terminalId: string): boolean {
    // A positive ready signal from Claude's hooks (Stop, SessionStart or an interrupt), with nothing pending since: never inferred from silence.
    if (!this.restart.cliUp(terminalId) || !this.terminalReady.has(session.id) || !(session.status === 'idle' || session.status === 'done')) return false;
    // Just typed: the CLI's own 'working' hook may not have arrived yet; a second message waits for it (or for the settle time).
    const left = (this.terminalTypedAt.get(session.id) ?? -Infinity) + CHAT_SYNC.phoneTerminal.settleMs - this.deps.now();
    if (left > 0) { this.scheduleTerminalDelivery(session.id, left); return false; }
    // ticket 1932: the restart note is being typed into this tab: two texts at once would be sent as one prompt.
    if (this.restart.typing(terminalId)) { this.scheduleTerminalDelivery(session.id, CHAT_SYNC.phoneTerminal.quietMs); return false; }
    // IDX-1675: a half-typed line is open (a person's keys, since their last Enter / Ctrl-C / Ctrl-U): held however long it has been quiet, and checked again later.
    if (this.terminals?.lineOpen?.(terminalId)) { this.scheduleTerminalDelivery(session.id, CHAT_SYNC.phoneTerminal.quietMs); return false; }
    // A person typed in this tab a moment ago: their line may be open. Held; checked again when the quiet time is over. IDX never clears their line.
    const quiet = this.terminals?.quietMs?.(terminalId) ?? Infinity;
    if (quiet < CHAT_SYNC.phoneTerminal.quietMs) { this.scheduleTerminalDelivery(session.id, CHAT_SYNC.phoneTerminal.quietMs - quiet); return false; }
    return true;
  }

  /** IDX-1662: the facts the terminal rules need (null = not a Claude terminal chat). Used by the phone guard and again at the moment of typing. */
  terminalFacts(sessionId: string): TerminalFacts | null {
    const s = this.store.getSession(sessionId);
    const tid = s?.handoff?.terminalId;
    if (!s || !tid || s.kind !== 'claude') return null;
    const screen = this.terminals?.text?.(tid) ?? '';
    let metered = false;
    try { metered = this.deps.profiles.isMetered(s.profileId); } catch { /* unknown account: treated as not billed here; the host's own start rules still apply */ }
    return { mode: s.permissionMode ?? null, screenMode: screenModeOf(screen), bypassPrompt: modeFromCliSurface(screen).bypassPrompt, metered };
  }

  private scheduleTerminalDelivery(id: string, ms: number): void {
    if (this.terminalTimers.has(id)) return;
    const t = setTimeout(() => { this.terminalTimers.delete(id); void this.deliverToTerminal(id).catch((err: unknown) => this.deps.log(`session ${id}: delivery to its terminal failed`, err)); }, ms + 20);
    t.unref?.();
    this.terminalTimers.set(id, t);
  }

  /** IDX-1662: text and Return written apart, as the restart note is (Claude Code reads one chunk as a paste). */
  private async typeIntoTerminal(id: string, terminalId: string, text: string): Promise<void> {
    const payload = pastePayload(text);
    const write = this.terminals?.writeAgent ?? this.terminals?.write;
    if (payload === null || !write) return;
    this.terminalTypedAt.set(id, this.deps.now());
    write(terminalId, payload);
    await new Promise<void>((r) => { setTimeout(r, this.terminalTypeDelayMs).unref?.(); });
    if (this.terminals?.has(terminalId)) write(terminalId, '\r');
    this.terminalReady.delete(id); // typed: ready again only on the CLI's next Stop
  }

  /** IDX-1662: the terminal went idle (or its CLI started): type the oldest held message; the next goes when that turn ends. */
  private async deliverToTerminal(id: string): Promise<void> {
    if (this.terminalTyping.has(id)) return;
    const s = this.store.getSession(id);
    const tid = s?.handoff?.terminalId;
    if (!s || !tid || s.kind !== 'claude') return;
    const next = this.store.outboxQueued(id, 'host').find((e) => e.reason === CHAT_SYNC.phoneTerminal.queueMark);
    if (!next || !this.terminalIdle(s, tid)) return;
    const facts = this.terminalFacts(id);
    const why = facts ? terminalSendRefusal(next.text, facts) : null;
    if (why || (this.terminals?.acceptsPaste && !this.terminals.acceptsPaste(tid))) { // the mode or the screen changed while it waited: back to the message box, with the reason
      if (this.store.outboxReturn(next.id, why ?? CHAT_SYNC.phoneTerminal.noPaste)) this.giveBack(id, next.id);
      return;
    }
    this.terminalTyping.add(id);
    try {
      if (!await this.cliRunning(tid) || this.store.getSession(id)?.handoff?.terminalId !== tid || !this.terminalIdle(this.get(id), tid)) return; // held
      if (!this.records.hand(next.id)) return; // taken before typing: at most once
      this.emit(id, { type: 'message_removed', messageId: next.id });
      await this.typeIntoTerminal(id, tid, next.text);
      this.records.drop(next.id);
    } catch (err) {
      this.deps.log(`session ${id}: typing a held phone message into its terminal failed`, err);
      if (this.store.outboxReturn(next.id, CHAT_SYNC.phoneTerminal.notReturned)) this.giveBack(id, next.id);
    } finally { this.terminalTyping.delete(id); }
  }

  /** IDX-1166: the `review_comments` part of a user message that carried line comments (none for any other message). */
  private reviewParts(sessionId: string, messageId: string): Part[] {
    const items = this.review.commentsPart(sessionId, messageId);
    return items.length > 0 ? [{ type: 'review_comments', items }] : [];
  }

  /** IDX-1166: the note went to the agent with this message: it is spent, and the message shows "Told the agent" above the owner's own words. */
  private noteSpent(sessionId: string, messageId: string, note: string, restoreText: string | undefined): void {
    this.review.noteSent(sessionId);
    this.pendingParts.set(messageId, [{ type: 'agent_note', text: note }]);
    this.refreshMessage(sessionId, messageId, restoreText);
  }

  /**
   * IDX-1166: a user message got review parts after it was stored or shown (the note in front of it, the comments it carried): upsert it
   * with them and tell the windows. `restoreText` puts the owner's own words back as the message text (a CLI that cannot take hidden context
   * was sent the note in its text; the chat still shows what the owner typed).
   */
  private refreshMessage(sessionId: string, messageId: string, restoreText?: string): void {
    const row = this.store.getMessage(messageId);
    if (!row) {
      const queued = this.store.outboxGet(messageId);
      if (queued) this.emit(sessionId, { type: 'message', message: this.queuedMessage(queued) });
      return;
    }
    const extra = this.pendingParts.get(messageId);
    let parts: Part[] = row.parts.filter((p) => p.type !== 'review_comments');
    if (extra && !parts.some((p) => p.type === 'agent_note')) parts = [...extra, ...parts];
    if (restoreText !== undefined) {
      let done = false;
      parts = parts.map((p) => (!done && p.type === 'text' ? ((done = true), { ...p, text: restoreText }) : p));
    }
    parts = [...parts, ...this.reviewParts(sessionId, messageId)];
    this.pendingParts.delete(messageId);
    if (JSON.stringify(parts) === JSON.stringify(row.parts)) return;
    this.emit(sessionId, { type: 'message', message: this.saveMessage({ ...row, parts }) });
  }

  /**
   * A carry-on line goes ahead of what is queued, and that waits for the reply to it. A reply that ends before this send returns finds the
   * queue still held and would leave it for good, so it is looked at once more here. Only after a send that went through: a failed one leaves
   * the queue to its own path.
   */
  private async sendAhead<T>(id: string, send: () => Promise<T>): Promise<T> {
    this.noteAhead.add(id);
    this.endedAhead.delete(id);
    let sent: T;
    try { sent = await send(); } finally { this.noteAhead.delete(id); }
    if (this.endedAhead.delete(id)) void this.dispatchHeld(id);
    return sent;
  }

  /** IDX-199: the turn is over: send the next message IDX held, if any. The one after it goes when that turn ends. */
  private async dispatchHeld(id: string): Promise<void> {
    if (this.store.getSession(id)?.handoff) { await this.deliverToTerminal(id); return; } // IDX-1662: the terminal holds the chat
    // A carry-on is coming or going out: it goes first, and what is held follows its turn.
    if (this.noteAhead.has(id)) { this.endedAhead.add(id); return; }
    if (this.dispatching.has(id) || this.holdDispatch.has(id) || this.passing.isWaiting(id)) return;
    const driver = this.usableDriver(id);
    if (this.store.outboxQueued(id, 'host').length === 0 || !driver) return;
    this.dispatching.add(id);
    try {
      // ticket 1915: a message the agent itself held when the engine went is looked up in its transcript first, on every path.
      await this.checkAgentQueue(id);
      const next = this.store.outboxQueued(id, 'host')[0];
      if (!next) return;
      // The row stays until the agent has the message, so a refusal hands it back in its original order.
      this.emit(id, { type: 'message_removed', messageId: next.id });
      try {
        const alone = goesAlone(this.get(id).kind, next.text);
        const shellContext = alone ? null : this.takeShellContext(id, driver);
        // IDX-1166: the note after a revert goes in front of this message, as it would have in front of a direct send.
        const note = alone ? null : this.review.pendingNote(id);
        const noteInContext = note !== null && driver.acceptsContext === true;
        if (this.deps.rules?.due?.(id) === true) this.unbriefed.add(id); // ticket 1936
        const setup = !alone && this.unbriefed.has(id) ? this.setupFor(this.get(id), driver) : undefined;
        const context = [setup?.where, setup?.master, setup?.rules, setup?.memory, alone ? undefined : this.measuredLine(id, driver), shellContext?.text, noteInContext ? note.text : undefined].filter((t): t is string => t !== undefined && t !== '').join('\n\n');
        // Live chat 4 Nov 2026: a held message sent here was never known as IDX's own, so its turn came back as "Updated from terminal".
        this.noteOwnPrompt(id, next.text);
        const sent = await this.records.dispatch(id, next, () => driver.send({ text: note !== null && !noteInContext ? `${note.text}\n\n${next.text}` : next.text, ...(next.images.length > 0 ? { imagePaths: next.images } : {}), ...(context !== '' ? { context: hiddenContext(context) } : {}) }));
        setup?.commit();
        this.review.messageDelivered(id, next.id, sent.messageId);
        if (note !== null) this.noteSpent(id, sent.messageId, note.text, noteInContext ? undefined : next.text);
        else this.refreshMessage(id, sent.messageId);
        this.markDelivered(id, sent.messageId);
        shellContext?.commit();
        this.deps.metrics?.count(`prompts.${this.get(id).kind}`);
      } catch (err) {
        // The agent refused it: it pauses in the chat with the reason, with everything queued behind it.
        this.returnQueued(id, `Send failed: ${errorMessage(err)}`);
      }
    } finally {
      this.dispatching.delete(id);
    }
  }

  /** IDX-739: a message IDX held (an agent that cannot take one mid-turn) is with the agent now: stored and shown with the "Delivered" chip. */
  private markDelivered(sessionId: string, messageId: string): void {
    const row = this.store.listMessages(sessionId, { limit: MID_RUN.recentScan }).find((m) => m.id === messageId);
    if (!row || row.delivered) return;
    this.emit(sessionId, { type: 'message', message: this.saveMessage({ ...row, delivered: true }) });
  }

  /**
   * ticket 1915: what the CLI's own record says it was given. Only Claude's rows carry an id and a time; other CLIs' rows carry neither
   * (`ts` 0), so nothing is proven by them. Null = cannot be read.
   */
  private async seenPrompts(id: string): Promise<SeenPrompt[] | null> {
    const session = this.get(id);
    if (!session.providerSessionId) return null;
    if (session.kind !== 'claude') {
      const read = await this.transcriptMessages(id);
      return read.available ? read.messages.filter((m) => m.role === 'user' && m.queued !== true)
        .map((m) => ({ id: m.id, text: m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'), ts: 0 })) : null;
    }
    const dir = this.cwdFor(session);
    const folder = findTranscriptDir(await this.claudeConfigDirs(session), dir, session.providerSessionId);
    if (folder) return transcriptPrompts(transcriptFilePath(folder, dir, session.providerSessionId));
    const rows = await (await this.transcriptFns(session)).getSessionMessages(session.providerSessionId, { dir });
    return rows.flatMap((r) => seenPrompt(r) ?? []);
  }

  /**
   * Ticket 1382 (review K-6): a message the agent itself had queued when the app stopped may already have been read by it (the crash came
   * before the app saw it). Before anything of it is sent, the agent's own record decides (`promptTaken`): read = it is kept in the chat as
   * sent; not there = it stays queued; cannot tell = paused in the chat for the person. Never dropped, never sent twice.
   */
  private async checkAgentQueue(sessionId: string): Promise<void> {
    const mine = this.store.outboxQueued(sessionId).filter((e) => e.reason === RESTART_RESUME.agentQueueMark);
    if (mine.length === 0) return;
    let prompts: SeenPrompt[] | null = null;
    try { prompts = await this.seenPrompts(sessionId); } catch { /* unreadable: cannot tell */ }
    const used = new Set<SeenPrompt>();
    for (const e of mine) {
      // A record with no prompt at all cannot tell us anything.
      const found = prompts?.length ? promptTaken(prompts, { id: e.id, text: e.text, at: e.createdAt }, used, (id) => this.records.exists(id) && id !== e.id).taken : 'unsure';
      if (found === 'yes') {
        const { queued: _q, queuedAs: _as, heldBy: _by, ...row } = this.queuedMessage(e);
        if (!this.store.outboxRemove(e.id)) continue;
        if (e.clientId) this.records.remember(sessionId, e.clientId, e.id);
        this.emit(sessionId, { type: 'message_removed', messageId: e.id });
        this.emit(sessionId, { type: 'message', message: this.saveMessage({ ...row, parts: row.parts.filter((p) => p.type !== 'notice'), delivered: true }) });
        this.deps.log(`session ${sessionId}: a queued message the agent already read is not sent again`);
      } else if (found === 'unsure' && this.store.outboxReturn(e.id, SENDING.returned.unsure)) {
        this.giveBack(sessionId, e.id);
      }
    }
  }

  /** ticket 1878: tell every window the row is paused, in its place. */
  private giveBack(sessionId: string, messageId: string): void {
    const e = this.store.outboxGet(messageId);
    if (e?.state === 'returned') this.emit(sessionId, { type: 'message', message: this.pausedMessage(e) });
  }

  private pausedMessage(e: OutboxEntry): Message {
    const clientId = e.clientId ?? randomUUID();
    if (!e.clientId) this.store.outboxName(e.id, clientId);
    const reason = (e.reason ?? SENDING.returned.exited).replace(SENDING.paused.oldTail, '');
    const resumeAt = reason === SENDING.returned.limit ? this.deps.limitResume?.list().find((r) => r.sessionId === e.sessionId && r.state === 'waiting')?.at : undefined;
    const { heldBy: _by, queuedAs: _as, ...row } = this.queuedMessage({ ...e, clientId });
    return { ...row, parts: row.parts.filter((p) => p.type !== 'notice'), paused: { reason, ...(resumeAt !== undefined ? { resumeAt } : {}) } };
  }

  /** ticket 1878: a limit reset was set, moved or cancelled: the rows that wait for it say so. */
  repaintPaused(): void {
    for (const e of this.store.outboxPausedBy(SENDING.returned.limit)) this.giveBack(e.sessionId, e.id);
  }

  /** ticket 1878: true when the turn that just ran was refused for a plan limit. */
  atPlanLimit(sessionId: string): boolean {
    const profileId = this.store.getSession(sessionId)?.profileId;
    return profileId !== undefined && this.recentRejectedLimit(sessionId, profileId);
  }

  /** ticket 1878: the plan limit is reached: what still waits for the agent pauses instead of running into it. */
  private async pauseForLimit(sessionId: string): Promise<void> {
    this.returnHeld(sessionId, SENDING.returned.limit);
    const driver = this.usableDriver(sessionId);
    if (driver) await this.returnAgentQueued(sessionId, driver, SENDING.returned.limit);
  }

  /**
   * ticket 1878: the ONE thing that resumes by itself. The chat continues after a limit reset (the person's continue-at-reset), so what was
   * waiting when the limit hit goes after it, oldest first. The first one that does not go stops the rest, so the order holds.
   */
  async resumeLimitPaused(sessionId: string): Promise<void> {
    let went = 0;
    for (const e of this.store.outboxPaused(sessionId).filter((x) => x.reason === SENDING.returned.limit)) {
      if (this.atPlanLimit(sessionId)) return;
      // IDX-1883: these are the person's own messages going at last: one notice is owed (owing again only replaces it).
      if (went === 0) this.deps.finish?.owe(sessionId);
      const { clientId } = this.pausedMessage(e);
      try {
        await this.send(sessionId, { text: e.text, ...(e.images.length > 0 ? { images: e.images } : {}), clientId, resume: true });
      } catch (err) {
        this.deps.log(`session ${sessionId}: a message paused by a limit was not sent at the reset`, err);
        if (went === 0) this.deps.finish?.forget(sessionId);
        return;
      }
      went += 1;
    }
  }

  /** Tickets 1869 / 1956: a steered message the agent never took (the person stopped first) pauses in the chat, queued or already stored. */
  private returnShown(sessionId: string, m: { id: string; text: string; images: string[]; maybeRead?: boolean | undefined }): void {
    if (this.stopping) return; // the app is closing: it stays queued, and the next start decides (carry on, or pause)
    const by = this.stoppers.get(sessionId);
    const reason = m.maybeRead ? SENDING.returned.stoppedUnsure : by !== undefined ? SENDING.returned.stoppedByChat(by) : SENDING.returned.stopped;
    if (!this.store.returnMessage({ id: m.id, sessionId, text: m.text, images: m.images, delivery: 'queue', heldBy: 'cli', state: 'returned', reason, createdAt: this.deps.now() })
      && !this.store.outboxReturn(m.id, reason)) return;
    this.giveBack(sessionId, m.id);
  }

  /** IDX-199: everything still waiting for this chat never arrived (its agent went away): give it all back. */
  private returnQueued(sessionId: string, reason: string, keepHeld = false): void {
    // ticket 1878: a turn that failed on a plan limit pauses for that reason, so a reset can send what waited.
    const why = reason === SENDING.returned.exited && this.atPlanLimit(sessionId) ? SENDING.returned.limit : reason;
    for (const e of this.store.outboxQueued(sessionId)) {
      if (keepHeld && e.heldBy === 'host') continue;
      if (!this.store.outboxReturn(e.id, why)) continue;
      this.giveBack(sessionId, e.id);
    }
  }

  /** IDX-839: only what IDX holds (an agent that cannot read a message mid-turn) goes back; the agent's own queue is the agent's. */
  private returnHeld(sessionId: string, reason: string): void {
    for (const e of this.store.outboxQueued(sessionId, 'host')) {
      if (!this.store.outboxReturn(e.id, reason)) continue;
      this.giveBack(sessionId, e.id);
    }
  }

  /**
   * IDX-948: what the agent holds in its own queue (Claude's next-step queue, Grok's queue) pauses in the chat too (ticket 1878), so a Stop from any
   * caller leaves nothing to run afterwards. A message the agent read meanwhile stays with it.
   */
  private async returnAgentQueued(sessionId: string, driver: SessionDriver, reason: string): Promise<void> {
    const own = driver.takeQueued ? new Set(driver.takeQueued()) : undefined;
    for (const e of this.store.outboxQueued(sessionId)) {
      if (e.heldBy === 'host') continue;
      let gone = own?.has(e.id) === true;
      if (!gone && canQueue(driver)) {
        this.withdrawn.add(e.id);
        try { gone = await driver.cancelQueued(e.id); } finally { this.withdrawn.delete(e.id); }
      }
      if (!gone || !this.store.outboxReturn(e.id, reason)) continue;
      this.giveBack(sessionId, e.id);
    }
  }

  clientClosed(from: number): void { this.records.clientClosed(from); }

  /** ticket 1874: resolves when the messages a dead host left in flight are settled (host start). */
  recordsSettled(): Promise<void> { return this.deadSettled; }
  /** ticket 1933: the programs left running by the last host are watched again, so they can be counted. */
  jobsSettled(): Promise<void> { return this.jobsAdopted; }

  /** ticket 1878: messages the person removed while this host ran (Undo). */
  private readonly removed = new Map<string, OutboxEntry>();

  restorePaused(id: string, messageId: string): { restored: boolean } {
    this.get(id);
    const e = this.removed.get(messageId);
    if (!e || e.sessionId !== id) return { restored: false };
    this.removed.delete(messageId);
    this.store.outboxAdd(e);
    this.giveBack(id, e.id);
    return { restored: true };
  }

  /** IDX-63: withdraw a queued message before Claude takes it. False = already delivered (or nothing to cancel). */
  async cancelQueued(id: string, messageId: string): Promise<{ cancelled: boolean }> {
    this.get(id);
    // IDX-199: a message IDX itself holds is withdrawn here; one inside the agent's queue is withdrawn by the agent.
    const held = this.store.outboxGet(messageId);
    // ticket 1878: Remove on a paused message. Kept in memory for Undo; its id stays known, so no window can send it afterwards.
    if (held?.state === 'returned' && held.sessionId === id) {
      if (held.clientId) this.records.remember(id, held.clientId, messageId);
      this.store.outboxRemove(messageId);
      this.removed.set(messageId, held);
      for (const old of this.removed.keys()) { if (this.removed.size <= SENDING.removedKept) break; this.removed.delete(old); }
      this.emit(id, { type: 'message_removed', messageId });
      return { cancelled: true };
    }
    if (held?.heldBy === 'host' && held.sessionId === id && held.state === 'queued') {
      this.store.outboxRemove(messageId);
      this.emit(id, { type: 'message_removed', messageId });
      return { cancelled: true };
    }
    const driver = this.usableDriver(id);
    if (!driver || !canQueue(driver)) return { cancelled: false };
    this.withdrawn.add(messageId);
    try {
      const cancelled = await driver.cancelQueued(messageId);
      if (cancelled) this.store.outboxRemove(messageId);
      return { cancelled };
    } finally {
      this.withdrawn.delete(messageId);
    }
  }

  /**
   * IDX-689: Send now on one message already queued with Send. Claude reads a 'next' message only when the running tool calls finish (one
   * long shell command = minutes); as 'now' the CLI moves that step to the background (it keeps running) and reads the message in the same
   * turn. Nothing is stopped, so no confirm. `read`: the agent took it meanwhile. An agent that cannot steer refuses, like Send now does.
   */
  async promoteQueued(id: string, messageId: string): Promise<{ state: 'now' | 'read'; messageId: string }> {
    const session = this.get(id);
    const driver = this.usableDriver(id);
    // IDX-2065: every other agent cannot be cut in, so Send now stops the running reply and sends this one in its place (the button says so).
    if (isSendingKind(session.kind) && sendingCopy(session.kind).noNow !== undefined) {
      const held = this.store.outboxGet(messageId);
      if (held?.sessionId !== id || held.state !== 'queued') throw conflict(SENDING.queue.gone);
      const taken = await this.resendQueued(id, messageId);
      return { state: taken.includes(messageId) ? 'now' : 'read', messageId };
    }
    const held = this.store.outboxGet(messageId);
    if (held?.heldBy === 'host' && isSendingKind(session.kind)) throw conflict(sendingCopy(session.kind).nowRefused);
    if (!driver || !canPromote(driver)) throw conflict(isSendingKind(session.kind) ? sendingCopy(session.kind).nowRefused : SENDING.queue.unsupported);
    this.withdrawn.add(messageId);
    try {
      const r = await this.records.replacing(id, () => driver.promoteQueued(messageId));
      if (r === null) throw conflict(SENDING.queue.gone);
      if (r === 'read') return { state: 'read', messageId };
      // The new row came with its own `message` event (outbox row included); the old one goes.
      if (r.id !== messageId) this.store.outboxRemove(messageId);
      return { state: 'now', messageId: r.id };
    } finally {
      this.withdrawn.delete(messageId);
    }
  }

  /**
   * IDX-665: every message still queued for this chat, taken back in order (a message the agent already took stays with it). `redirect` (Esc
   * with messages queued): they go again at once as ONE message that replaces the running turn; a redirect is not a stop, so no "Stopped by
   * you". `stop` (Stop confirmed): the turn stops for real and the messages are returned for the message box, so nothing runs after the Stop.
   */
  async takeQueued(id: string, then: 'redirect' | 'stop'): Promise<{ count: number }> {
    this.get(id);
    // ticket 1878: a Stop pauses what waited, in the chat (`interrupt` does it). Nothing is taken out here.
    if (then === 'stop') {
      const count = this.store.outboxQueued(id).length;
      await this.interrupt(id, false, true);
      return { count };
    }
    return { count: (await this.resendQueued(id)).length };
  }

  /**
   * The `redirect` half of `takeQueued`; answers the rows it sent again. `first` (IDX-2065, Send now on one queued message): that one replaces
   * the running turn. What IDX itself holds stays held behind it; what the agent's queue held follows it in order, because the cut turn drops it.
   */
  private async resendQueued(id: string, first?: string): Promise<string[]> {
    const driver = this.usableDriver(id);
    const own = driver?.takeQueued ? new Set(driver.takeQueued()) : undefined;
    const taken: OutboxEntry[] = [];
    const queued = this.store.outboxQueued(id);
    const order = first === undefined ? queued : [...queued.filter((e) => e.id === first), ...queued.filter((e) => e.id !== first && e.heldBy !== 'host')];
    for (const e of order) {
      const back = e.heldBy !== 'host' && !own?.has(e.id) && driver?.reclaimQueued?.(e.id) === true;
      if (e.id === first && e.heldBy !== 'host' && !own && !back) return []; // the agent read it meanwhile: nothing is stopped
      if (e.heldBy === 'host' || own?.has(e.id) || back) {
        if (!this.records.hand(e.id)) continue;
        this.emit(id, { type: 'message_removed', messageId: e.id });
        taken.push(e);
      } else if ((await this.cancelQueued(id, e.id)).cancelled) {
        this.store.outboxAdd({ ...e, heldBy: 'host', state: 'handed' }); // the agent's own `messageRemoved` took the row away: kept until it is sent again
        taken.push(e);
      }
    }
    const returned = taken.map((e) => ({ text: e.text, images: [...e.images] }));
    const sentAt = taken.map((e) => e.createdAt);
    if (taken.length === 0) return [];
    const busy = (this.get(id).status === 'working' || this.get(id).status === 'needs_you') && (first === undefined || taken[0]!.id === first);
    const live = this.usableDriver(id);
    const asInput = (r: { text: string; images: string[] }, delivery: 'now' | 'redirect' | undefined): UserInput => ({ text: r.text, ...(r.images.length > 0 ? { images: r.images } : {}), ...(delivery !== undefined ? { delivery } : {}) });
    // IDX-1626: the person's messages are never joined. What each agent gets:
    // - takes several messages (Claude, Codex: `midTurnInput`): one `send` each, in order, as Send now (IDX-689: a running shell command or
    //   sub-agent moves to the background instead of being killed by a redirect), each with its own pictures;
    // - queues prompts itself (Grok): the first replaces the running turn, the rest wait in Grok's own queue, one prompt each;
    // - takes one input per turn (Gemini, Cursor over ACP): ONE input with every message bounded and numbered and its pictures inside its own
    //   section (`bundle`), while the thread still gets one row per message.
    // ticket 1874: each re-send takes over the rows it carries, so at no moment is a message in neither place.
    const rows = taken.map((e) => e.id);
    try {
      if (live?.midTurnInput === true && live.reclaimQueued !== undefined) {
        // IDX-2065: reads at its next step but cannot be cut in (Codex, OpenCode): the first replaces the running turn, the rest follow into it.
        for (const [i, r] of returned.entries()) await this.send(id, asInput(r, busy && i === 0 ? 'redirect' : undefined), { replaces: [rows[i]!] });
      } else if (live?.midTurnInput === true) {
        for (const [i, r] of returned.entries()) await this.send(id, asInput(r, busy ? 'now' : undefined), { replaces: [rows[i]!] });
      } else if (live?.queuesMidTurn === true) {
        for (const [i, r] of returned.entries()) await this.send(id, asInput(r, busy && i === 0 ? 'redirect' : undefined), { replaces: [rows[i]!] });
      } else if (returned.length === 1) {
        await this.send(id, asInput(returned[0]!, busy ? 'redirect' : undefined), { replaces: rows });
      } else {
        const bundle = returned.map((r, i) => ({ text: r.text, imagePaths: r.images, ts: sentAt[i] }));
        await this.send(id, { ...asInput(returned[0]!, busy ? 'redirect' : undefined), bundle }, { replaces: rows });
      }
    } catch (err) {
      for (const row of rows) if (this.store.outboxReturn(row, SENDING.returned.exited)) this.giveBack(id, row);
      throw err;
    }
    return rows;
  }

  /**
   * ticket 340: the person put the queued messages of a chat in a new order. Only ever on request. A message IDX holds (an agent that cannot
   * read one mid-turn) is re-timed here; one inside the agent's queue is withdrawn and pushed again in the new order by the driver. A
   * message the agent read meanwhile stays where it is and comes back in `read`.
   */
  async reorderQueued(id: string, order: readonly string[]): Promise<{ order: string[]; read: string[] }> {
    this.get(id);
    const queued = this.store.outboxQueued(id);
    const ids = queued.map((e) => e.id);
    const wanted = [...new Set([...order.filter((x) => ids.includes(x)), ...ids])];
    if (wanted.every((x, i) => x === ids[i])) return { order: ids, read: [] };
    if (new Set(queued.map((e) => e.heldBy)).size > 1) throw conflict(SENDING.queue.mixed);
    if (queued[0]?.heldBy === 'host') {
      if (this.dispatching.has(id)) throw conflict(SENDING.queue.busy);
      this.store.outboxReorder(wanted, this.deps.now());
      for (const x of wanted) this.emit(id, { type: 'message_removed', messageId: x });
      for (const x of wanted) this.emit(id, { type: 'message', message: { ...this.queuedMessage(this.store.outboxGet(x)!) } });
      return { order: wanted, read: [] };
    }
    const driver = this.usableDriver(id);
    if (!driver || !canReorder(driver)) throw conflict(SENDING.queue.unsupported);
    for (const x of ids) this.withdrawn.add(x);
    try {
      const done = await this.records.replacing(id, () => driver.reorderQueued(wanted));
      // The driver pushed the moved ones again under new ids (their outbox rows came with the new `message` events); the old rows go.
      for (const x of ids) if (!done.read.includes(x) && !done.order.includes(x)) this.store.outboxRemove(x);
      return done;
    } finally {
      for (const x of ids) this.withdrawn.delete(x);
    }
  }

  /** IDX-63: phone access of a chat as the running CLI last reported it. */
  phoneState(id: string): PhoneState {
    this.get(id);
    return this.phone.get(id) ?? { status: 'off' };
  }

  /** IDX-63: remember the per-chat choice and apply it (a chat that isn't running is resumed: the phone needs its CLI). */
  async setPhoneAccess(id: string, enabled: boolean): Promise<PhoneState> {
    if (enabled && this.get(id).handoff) throw conflict(CHAT_SYNC.lockedMessage); // IDX-77: before anything is stored
    this.update(id, { phoneAccess: enabled });
    if (enabled && this.needsLaunch(id)) {
      await this.resume(id); // the launch turns phone access on itself (the chat now wants it): don't ask twice
      const inFlight = this.phoneApplying.get(id);
      if (inFlight) return inFlight;
      const now = this.phone.get(id);
      if (now && now.status !== 'error') return now;
    }
    return this.applyPhone(id, enabled);
  }

  /** IDX-63: what the user's Claude settings say (never throws). */
  claudeDefaults(): ClaudeDefaults {
    try {
      return this.deps.claudeDefaults?.() ?? NO_CLAUDE_DEFAULTS;
    } catch (err) {
      this.deps.log('reading Claude settings failed', err);
      return NO_CLAUDE_DEFAULTS;
    }
  }

  /**
   * IDX-63: Claude Code conversations in a project's folder (all IDX projects when none is given), newest first.
   * `recentOnly` = the automatic list (⌘K): touched in the last TERMINAL_CHATS.recentDays and not already in IDX.
   */
  async terminalChats(opts: { projectId?: string | undefined; limit?: number | undefined; recentOnly?: boolean | undefined } = {}): Promise<TerminalChat[]> {
    const projects = opts.projectId ? [this.deps.projects.get(opts.projectId)] : this.deps.projects.list();
    const limit = opts.limit ?? TERMINAL_CHATS.listLimit;
    const since = this.deps.now() - TERMINAL_CHATS.recentDays * DAY_MS;
    const out: TerminalChat[] = [];
    for (const project of projects) {
      let rows: Awaited<ReturnType<typeof listClaudeSessions>>;
      try {
        rows = await listClaudeSessions({ dir: project.path, limit: Math.max(limit, TERMINAL_CHATS.scanLimit) }, this.deps.claudeSessions);
      } catch (err) {
        this.deps.log(`listing terminal chats for ${project.path} failed`, err);
        continue;
      }
      for (const r of rows) {
        const held = this.store.findByProviderSession(r.providerSessionId);
        if (opts.recentOnly && (held !== undefined || r.lastModified < since)) continue;
        out.push({
          providerSessionId: r.providerSessionId, title: cliTitle(r.title)?.title || DEFAULT_SESSION_TITLE, lastModified: r.lastModified, projectId: project.id,
          ...(r.gitBranch ? { gitBranch: r.gitBranch } : {}), ...(r.firstPrompt ? { firstPrompt: r.firstPrompt } : {}),
          ...(held ? { sessionId: held.id } : {}),
        });
      }
    }
    return out.sort((a, b) => b.lastModified - a.lastModified).slice(0, limit);
  }

  /**
   * IDX-63: open a terminal chat in IDX. Its history is read from the transcript; nothing runs until the next send,
   * which resumes the same conversation (no fork). A conversation IDX already holds returns that chat.
   */
  async importTerminal(projectId: string, providerSessionId: string, permissionMode?: PermissionMode | undefined): Promise<Session> {
    const held = this.store.findByProviderSession(providerSessionId);
    if (held) return held.archived ? this.unarchive(held.id) : held;
    const project = this.deps.projects.get(projectId);
    const fns = this.deps.claudeSessions;
    const info = await (fns ?? realSessionFns).getSessionInfo(providerSessionId, { dir: project.path });
    if (info === undefined) throw notFound('terminal chat', providerSessionId);
    const now = this.deps.now();
    const id = newId();
    // Read everything before recording the chat: a failed read leaves nothing behind (a retry imports cleanly).
    const history = await loadClaudeHistory(providerSessionId, id, { dir: project.path, now: () => now, saveImage: this.saveHistoryImage, ...(fns ? { fns } : {}) });
    const mark = await transcriptMark(providerSessionId, { dir: project.path, fns });
    const session: Session = {
      id, projectId: project.id, profileId: DEFAULT_PROFILE_ID, kind: 'claude',
      ...importedTitle(info.customTitle, info.summary), status: 'idle',
      providerSessionId, permissionMode: permissionMode ?? this.claudeDefaults().permissionMode ?? 'ask',
      createdAt: info.createdAt ?? now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    for (const m of history.messages) this.store.upsertMessage({ id: m.id, sessionId: session.id, role: m.role, parts: m.parts, ts: m.ts });
    // IDX-270: the sub-agent runs' steps (the CLI keeps them in their own files) come along, tagged with their Agent call.
    for (const m of history.subagentMessages) this.store.upsertMessage({ id: m.id, sessionId: session.id, role: m.role, parts: m.parts, ts: m.ts, ...(m.parentToolUseId ? { parentToolUseId: m.parentToolUseId } : {}) });
    for (const c of history.checkpoints) this.store.setCheckpoint(c.messageId, c.checkpointId);
    // The mark also tells resume that this conversation exists even if it shows no user text (image-only, commands).
    this.store.setTranscriptMark(session.id, mark ?? { lastModified: info.lastModified, fileSize: info.fileSize ?? 0, leaf: null });
    this.graduateIfMany(project.id, session.kind);
    const out = this.get(session.id);
    this.emit(session.id, { type: 'session', session: out });
    return out;
  }

  /** IDX-716: the IDX chat that holds a CLI conversation under any of the id forms its driver stores (`<id>`, `gemini:<id>`, `agy:<id>`). */
  heldBy(providerSessionIds: readonly string[]): Session | undefined {
    for (const id of providerSessionIds) { const s = this.store.findByProviderSession(id); if (s) return s; }
    return undefined;
  }

  /** IDX-716: a Claude Code conversation's messages, read-only (nothing stored; pasted images are not copied). */
  async readClaudeConversation(projectId: string, providerSessionId: string): Promise<DriverMessage[]> {
    const project = this.deps.projects.get(projectId);
    const fns = this.deps.claudeSessions;
    return (await loadClaudeHistory(providerSessionId, 'outside', { dir: project.path, ...(fns ? { fns } : {}) })).messages;
  }

  /**
   * IDX-716: adopt a Gemini, Grok, Cursor or Antigravity conversation started outside IDX. One chat row on that CLI's own "your setup"
   * account, `providerSessionId` = the CLI's id, the history copied in (read from the CLI's store by the caller), and the store mark,
   * so the next send resumes the same conversation in the same folder (no file moves, no fork). A conversation IDX already holds
   * returns that chat. Nothing runs until the next send (an Antigravity chat opens as its terminal on Resume).
   */
  async adoptOutside(input: {
    projectId: string; kind: 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode'; profileId: string; providerSessionId: string; title: string | undefined; firstPrompt: string | undefined;
    createdAt: number | undefined; lastModified: number; messages: readonly DriverMessage[]; mark: StoreMark | undefined; permissionMode?: PermissionMode | undefined;
  }): Promise<Session> {
    const held = this.store.findByProviderSession(input.providerSessionId);
    if (held) return held.archived ? this.unarchive(held.id) : held;
    if (input.kind === 'codex') this.requireCodex(input.projectId); // IDX-1167: reading a past Codex chat stays read-only; adopting it makes an agent
    const project = this.deps.projects.get(input.projectId);
    this.deps.profiles.get(input.profileId); // the account exists (built in, made at host start)
    const now = this.deps.now();
    const id = newId();
    const session: Session = {
      id, projectId: project.id, profileId: input.profileId, kind: input.kind,
      ...importedTitle(input.title, input.firstPrompt ?? ''), status: 'idle', providerSessionId: input.providerSessionId,
      permissionMode: input.permissionMode ?? 'ask',
      createdAt: input.createdAt ?? input.lastModified, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    for (const m of input.messages) {
      this.store.upsertMessage({ id: m.id, sessionId: id, role: m.role, parts: m.parts, ts: input.lastModified, ...(m.parentToolUseId ? { parentToolUseId: m.parentToolUseId } : {}) });
    }
    // The mark says "this conversation exists" (resume, not a fresh start) and where its store stood, so the first send shows
    // nothing twice behind an "Updated from terminal" marker.
    this.store.setTranscriptMark(id, input.mark ?? { lastModified: input.lastModified, fileSize: 0, leaf: null });
    this.graduateIfMany(project.id, session.kind);
    this.deps.usage?.recordEvent('open', 'chat.adopt', { sessionId: id, projectId: project.id, cli: session.kind });
    const out = this.get(id);
    this.emit(id, { type: 'session', session: out });
    return out;
  }

  /** IDX-221: chats the user stopped (Stop button, ⌘., Esc): the turn's end adds the quiet "Stopped by you" row. A redirect is not a stop. */
  /**
   * IDX-665: counts the prompts each chat's agent started. A CLI that runs its own queue (Grok) starts the next queued prompt right after a
   * cancelled turn without leaving Working, so the Stop guard must tell "the stopped turn never ended" from "a new turn is running".
   */
  private readonly promptSeq = new Map<string, number>();

  /**
   * `keepHelpers` = the person's own Stop on the Mac: background agents run on, each with its own Stop (and Stop chat ends them all).
   * Every other Stop (a limit or time cap, a coordinator, the phone, which has no per-helper Stop) ends them too.
   */
  async interrupt(id: string, redirect = false, keepHelpers = false, byChat?: string): Promise<void> {
    const session = this.get(id);
    // `byChat` = another chat's tool stopped it: the row names that chat, and the person is still owed the "finished" notice.
    if (!redirect) this.noteStopper(id, byChat);
    if (!redirect && byChat === undefined) this.deps.finish?.forget(id); // IDX-1883: the person stopped it: nothing "finished" to tell
    if (!redirect) this.passing.stop(id); // IDX-1899
    // ticket 1959: the person's Stop ends a limit wait too: nothing may send into a chat they stopped.
    if (!redirect) { try { this.deps.limitResume?.forget(id); } catch (e) { this.deps.log(`limit resume hook failed: ${(e as Error).message}`); } }
    if (!redirect) this.deps.orchestration?.cancelQueued?.(id);
    if (!redirect && session.status === 'working') {
      this.apply(id, { type: 'stopAsked' });
      // Ticket 1382 (review K-1): the Stop survives a quit/crash before the turn's end is written, so a restart never carries this chat on.
      this.store.ledgerSet(`${RESTART_RESUME.ledger.stopPrefix}${id}`, String(this.deps.now()));
    }
    // ticket 1889: a Stop while the turn waits on the person is a stop too (nothing may start this chat again on its own).
    if (!redirect && session.status === 'needs_you') this.store.ledgerSet(`${RESTART_RESUME.ledger.stopPrefix}${id}`, String(this.deps.now()));
    // IDX-839: a Stop is a real stop from every caller (the phone and a chat's tools call this directly, not `takeQueued`): what IDX itself
    // holds for an agent that cannot read a message mid-turn pauses in the chat instead of being sent the moment the turn ends.
    // ticket 1962: another chat's Stop ends the turn only. What the person queued stays queued and goes next.
    if (!redirect && byChat === undefined) this.returnHeld(id, SENDING.returned.stopped);
    const driver = this.usableDriver(id);
    const onCard = byChat !== undefined && !redirect && this.waitsOnCard(id);
    // IDX-948: the same for what the agent itself queued (Claude, Grok): without this they ran right after a Stop from the phone or a chat tool.
    if (!redirect && byChat === undefined && driver) await this.returnAgentQueued(id, driver, SENDING.returned.stopped);
    // IDX-839: the window's Redirect is "interrupt (redirect), then send (redirect)". Between the two the turn ends, and what IDX held would go
    // out first, only to be cut by the redirect a moment later. Hold it until the redirect's own send (or a short grace) instead.
    if (redirect && driver && driver.midTurnInput !== true && this.store.outboxQueued(id, 'host').length > 0) this.holdForRedirect(id);
    if (!driver) {
      // IDX-561: Working with no process to cancel (it exited, was stopped, or a terminal's "working" outlived its tab): Stop ends it here.
      if (!redirect && session.status === 'working' && !session.handoff) this.endStuckWorking(id, 'Stop with no process running');
      return;
    }
    if (!redirect) this.apply(id, { type: 'compactionChanged', on: false }); // IDX-1843: a Stop ends the compaction too
    const seq = this.promptSeq.get(id); // IDX-665: before the cancel: a CLI may start its next queued prompt during it
    await (redirect ? driver.interrupt({ redirect: true }) : driver.interrupt());
    // IDX-1935: Claude writes no row of its own when the stop ends a turn that was waiting on a card (the others do, and theirs is named).
    if (onCard && isClaude(driver)) this.noteStopped(id);
    // ticket 1921: the CLI now spares background agents on a Stop (`perTaskStopAffordance`), so a Stop of everything stops them here.
    if (!redirect && !keepHelpers && isClaude(driver)) {
      for (const taskId of this.jobs.agentTasks(id)) await driver.stopTask(taskId).catch((err: unknown) => this.deps.log(`stopping a helper of ${id} failed`, err));
    }
    // IDX-946: Claude too (it was left out because the guard began with Grok): a Stop its CLI never answers cannot leave the chat Working.
    if (!redirect && session.status === 'working' && session.kind !== 'shell') this.armStopGuard(id, seq);
  }

  /**
   * IDX-561: Stop always returns the chat to idle. A CLI that still says Working WORKING_WATCHDOG.stopGraceMs after the cancel
   * (it never answers, or already finished and lost the end) has its process stopped: the conversation is kept and the next message resumes it.
   */
  private armStopGuard(id: string, seq: number | undefined): void {
    const since = this.facts(id).since;
    const t = setTimeout(() => {
      let status: string | undefined;
      try { status = this.store.getSession(id)?.status; } catch { return; } // the host is shutting down (store closed): nothing to guard
      if (status !== 'working' || this.facts(id).since !== since) return; // it ended, a newer turn runs, or the chat is gone
      // IDX-665: the stopped turn did end and the agent went on to the next queued prompt (Grok): that turn is healthy and nobody stopped it.
      // (27 Oct: this guard killed Grok 8 s after "Stop and send", mid-way through the queued message, and labelled it "Stopped by you".)
      if (this.promptSeq.get(id) !== seq || !this.facts(id).stopAsked) return;
      this.deps.log(`session ${id}: still Working ${WORKING_WATCHDOG.stopGraceMs} ms after Stop; stopping its CLI`);
      const stopped = this.live.get(id);
      void this.quietStop(id, 'Stop did not end the turn').catch((err) => this.deps.log(`stop guard for ${id} failed`, err)).finally(() => {
        // IDX-1866: a message sent while the old CLI was ending started a new one: that one's state and queue stand.
        const current = this.live.get(id);
        this.endStuckWorking(id, 'Stop did not end the turn', current !== undefined && current !== stopped);
      });
    }, WORKING_WATCHDOG.stopGraceMs);
    t.unref?.();
  }

  /** IDX-561: the chat is idle now; the turn's "Stopped by you" row is added when the person asked, queued messages pause in the chat. */
  private endStuckWorking(id: string, why: string, newerRunning = false): void {
    this.deps.log(`session ${id}: ${why}; idle`);
    this.apply(id, { type: 'turnLost', newerRunning });
    if (newerRunning) return;
    this.returnQueued(id, SENDING.returned.exited);
  }

  /** IDX-561: starts the sweep that sets a chat Working with nothing running a turn back to idle (host start). Idempotent. */
  startWorkingWatchdog(intervalMs: number = WORKING_WATCHDOG.sweepIntervalMs): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => { this.sweepWorking(); void this.sweepTerminals().catch((err: unknown) => this.deps.log('terminal sweep failed', err)); }, intervalMs);
    this.watchdogTimer.unref?.();
  }

  /**
   * IDX-561: a Grok / Gemini / Cursor chat that is Working while its process is gone, paused, or idle itself (and nothing starts it) cannot
   * stay Working: the turn-end was lost. A chat held by a terminal is skipped (its Working comes from the tab). Returns the chats set to idle.
   */
  sweepWorking(): string[] {
    const now = this.deps.now();
    const out: string[] = [];
    for (const s of this.store.listSessions({ includeArchived: false })) {
      // IDX-1668: Claude too: its driver reports turns exactly, so Working with no live driver running a turn is a lost end.
      if (s.status !== 'working' || s.handoff || (s.kind !== 'grok' && s.kind !== 'gemini' && s.kind !== 'cursor' && s.kind !== 'claude')) continue;
      if (this.launching.has(s.id)) continue;
      if (this.resuming.has(s.id)) continue;
      const since = this.facts(s.id).since;
      if (since === undefined) { this.apply(s.id, { type: 'workingFound' }); continue; } // first sight (host start): the grace begins now
      if (now - since < WORKING_WATCHDOG.idleGraceMs) continue;
      const entry = this.live.get(s.id);
      if (entry && !entry.paused && (entry.driver.status === 'working' || entry.driver.status === 'needs_you')) continue;
      this.deps.log(`session ${s.id}: ${WORKING_WATCHDOG.logNote}`);
      const stopped = this.facts(s.id).stopAsked || entry?.paused === true;
      this.endStuckWorking(s.id, 'sweep');
      if (!stopped) this.guard(s.id, 'lost turn end', () => this.noteLostTurn(s.id));
      out.push(s.id);
    }
    return out;
  }

  /**
   * ticket 1932: a Claude killed or crashed in its tab sends no hook and the shell stays. A tab whose CLI had started and that two sweeps in
   * a row find at a bare prompt has lost it; a held phone message is tried again on the same pass.
   */
  async sweepTerminals(): Promise<void> {
    for (const s of this.store.listSessions({ includeArchived: false })) {
      const tid = s.handoff?.terminalId;
      if (!tid || s.kind !== 'claude' || !this.restart.cliUp(tid) || !this.terminals?.has(tid)) continue;
      if (await this.terminals.atShellPrompt?.(tid) !== true) { this.atPrompt.delete(tid); await this.deliverToTerminal(s.id); continue; }
      if (!this.atPrompt.has(tid)) { this.atPrompt.add(tid); continue; }
      if (this.store.getSession(s.id)?.handoff?.terminalId === tid) this.cliGone(s.id, tid);
    }
  }

  /** ticket 1932: the CLI left its tab: nothing is typed there, and an open turn or question ends with the reason. */
  private cliGone(id: string, terminalId: string): void {
    this.atPrompt.delete(terminalId);
    this.restart.cliGone(terminalId);
    this.terminalReady.delete(id);
    void this.endTerminalAgents(id);
    const status = this.get(id).status;
    if (status === 'working' || status === 'needs_you') this.apply(id, { type: 'terminalSignal', signal: 'error', message: CHAT_SYNC.terminalStopped });
  }

  /**
   * ticket 1921: a turn's end was lost and nobody stopped it. With a reply after the last message and no tool still open it finished
   * (New reply); else it was cut off, which the person must see.
   */
  private noteLostTurn(id: string): void {
    const rows = this.store.listMessages(id, { limit: LIMIT_CARD.resume.tailRows });
    const asked = rows.map((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text')).lastIndexOf(true);
    const replied = rows.slice(asked + 1).some((m) => m.role === 'assistant' && m.parts.some((p) => p.type === 'text' && p.text.trim() !== ''));
    if (replied && !toolStillOpen(rows)) { this.deps.attention.raise(this.get(id), 'done'); return; }
    this.addRow(id, { id: newId(), sessionId: id, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', title: WORKING_WATCHDOG.cutOff }] });
    this.apply(id, { type: 'sendFailed', error: WORKING_WATCHDOG.cutOff });
  }

  /**
   * IDX-665: the agent started a new prompt (a sent message, or the next one in its own queue). A Stop asked for before it belonged to the turn
   * that just ended: that turn gets its row now, placed before the new prompt, and the Stop no longer applies to anything.
   */
  private notePromptStarted(id: string, m: DriverMessage): void {
    if (m.role !== 'user' || m.queued || m.partial) return;
    if (m.parts.some((p) => p.type === 'tool_result') || !m.parts.some((p) => p.type === 'text' || p.type === 'image')) return;
    if (m.parts.some((p) => p.type === 'text' && INTERRUPT.cliNote.test(p.text))) return;
    this.promptSeq.set(id, (this.promptSeq.get(id) ?? 0) + 1);
    if (this.facts(id).stopAsked) this.apply(id, { type: 'nextPromptStarted', rowAt: m.ts - 1 });
  }

  /**
   * IDX-401: the CLI's predicted next messages become chips above the message box. Only a CLI whose stream offers suggestions
   * (`NEXT_STEPS.clis`), only while Labs ▸ Next-step chips is on for the chat's project, at most `maxChips`, each trimmed and
   * unique, none longer than `maxChars`. Never stored, never sent. Fault-isolated: a failure is logged and dropped.
   */
  private noteSuggestions(sessionId: string, list: readonly string[]): void {
    try {
      const row = this.store.getSession(sessionId);
      if (!row || !NEXT_STEPS.clis.includes(row.kind)) return;
      if (!this.deps.labs?.allows(NEXT_STEPS.labId, { projectId: row.projectId })) return;
      const clean = [...new Set(list.map((t) => t.trim()).filter((t) => t !== '' && t.length <= NEXT_STEPS.maxChars))].slice(0, NEXT_STEPS.maxChips);
      if (clean.length > 0) this.emit(sessionId, { type: 'next_steps', suggestions: clean });
    } catch (e) {
      this.deps.log(`next-step chips: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** A rejected limit notice already in the last few rows: a second one in the same turn would run the policy twice. */
  private recentRejectedLimit(sessionId: string, forAccount?: string): boolean {
    // ticket 1648: with an account named, only a notice written for THAT account counts (an older notice has none: it is the account's own reading that speaks then).
    // IDX-1822: the whole current turn (back to the last user message), not a fixed few rows: the rate-limit notice and the continue notices come before the spoken line.
    const rows = this.store.listMessages(sessionId, { limit: LIMIT_CARD.turnScanRows });
    let from = rows.length;
    // Only a real person prompt starts the turn: tool results, queued rows and sub-agent rows are role user too.
    const isPrompt = (m: Message | undefined): boolean => m?.role === 'user' && m.queued !== true && m.parentToolUseId === undefined && !m.parts.some((p) => p.type === 'tool_result');
    while (from > 0 && !isPrompt(rows[from - 1])) from -= 1;
    return rows.slice(from).some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected' && (forAccount === undefined || p.accountId === forAccount)));
  }

  /**
   * ticket 1959: the agent answered or acted in this turn and nothing in it was refused at a limit. Only the turn's own rows count: an
   * older refusal says nothing about it. The spoken refusal is read here too, because its notice is not written twice.
   */
  private turnWentThrough(sessionId: string): boolean {
    if (!this.turnFrom.has(sessionId)) return false;
    const rows = this.store.listMessages(sessionId, { limit: LIMIT_CARD.turnScanRows });
    const from = this.turnFrom.get(sessionId);
    const own = rows.slice(rows.findIndex((m) => m.id === from) + 1).filter((m) => m.parentToolUseId === undefined);
    const claude = this.store.getSession(sessionId)?.kind === 'claude';
    const refused = own.some((m) => m.parts.some((p) => (p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected')
      || (claude && m.role === 'assistant' && p.type === 'text' && detectLimitMessage(p.text, this.deps.now()) !== null)));
    return !refused && own.some((m) => m.role === 'assistant' || m.role === 'tool');
  }

  private limitAccountPart(sessionId: string): { accountId?: string } {
    const accountId = this.limitAccountOf(sessionId);
    return accountId ? { accountId } : {};
  }

  /** ticket 1648: the account a chat's CLI was started with: the one a limit it reports belongs to. */
  private limitAccountOf(sessionId: string): string | undefined {
    return this.live.get(sessionId)?.launchedAs ?? this.store.getSession(sessionId)?.profileId;
  }

  /**
   * An assistant line that is a real usage-limit sentence (the words the agent prints), not a 429 and not a warning.
   * The notice keeps the sentence. A reset time is attached only when the sentence states one.
   */
  private noteSpokenLimit(sessionId: string, message: Message): void {
    try {
      if (!this.deps.labs?.allows(LIMIT_CARD.labId)) return;
      // IDX-1858: only Claude prints its refusal as an assistant line. For every other CLI a limit verdict comes from the CLI's own failure
      // (`noteCliLimit`); the agent's reply text ("disk quota exceeded" on a remote box, a pasted 429) is never read as one.
      if (this.store.getSession(sessionId)?.kind !== 'claude') return;
      const text = message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
      const hit = detectLimitMessage(text, this.deps.now());
      if (!hit) return;
      if (this.recentRejectedLimit(sessionId)) return;
      // ticket 1661: a cap on one model names that model in the title (the card reads it back); the account's other models still work.
      const title = hit.kind === 'extra' ? LIMIT_CONTINUE_COPY.extraTitle : hit.model ? LIMIT_REACHED.copy.modelTitle(hit.model, null) : LIMIT_CARD.noticeTitle;
      const notice: Message = {
        id: `limit:${randomUUID()}`, sessionId, role: 'system', ts: this.deps.now(),
        parts: [{
          type: 'notice', kind: 'limit', title, detail: (hit.excerpt || text).slice(0, LIMIT_CARD.detailChars), tone: 'warning', limitStatus: 'rejected', ...this.limitAccountPart(sessionId),
          ...(hit.kind === 'plan' && typeof hit.resetsAt === 'number' ? { resetsAt: hit.resetsAt } : {}),
        }],
      };
      this.emit(sessionId, { type: 'message', message: this.saveMessage(notice) });
    } catch (e) { this.deps.log(`session ${sessionId}: spoken limit note failed: ${(e as Error).message}`); }
  }

  /**
   * IDX-728: a driver failure whose code means "a limit was reached" (`LIMIT_CARD.codes`, as each driver classifies it) leaves a quiet
   * `limit` notice row, the one the limit card reads (Claude writes its own from `rate_limit_event`). Only while Labs ▸ Limit card is on.
   * No reset time is invented: a clock is kept only when the failure's own words state one. Fault-isolated: a failure here is logged and dropped.
   */
  private noteCliLimit(sessionId: string, f: { message: string; code?: string | undefined }): void {
    try {
      const kind = this.store.getSession(sessionId)?.kind;
      if (!kind || !f.code || !LIMIT_CARD.codes[kind]?.includes(f.code)) return;
      if (!this.deps.labs?.allows(LIMIT_CARD.labId)) return;
      if (this.recentRejectedLimit(sessionId)) return;
      const hit = detectLimitMessage(f.message, this.deps.now());
      const title = hit?.kind === 'extra' ? LIMIT_CONTINUE_COPY.extraTitle : hit?.model ? LIMIT_REACHED.copy.modelTitle(hit.model, null) : LIMIT_CARD.noticeTitle;
      const message: Message = {
        id: `limit:${randomUUID()}`, sessionId, role: 'system', ts: this.deps.now(),
        parts: [{
          type: 'notice', kind: 'limit', title, detail: redactCliOutput(f.message).slice(0, LIMIT_CARD.detailChars), tone: 'warning', limitStatus: 'rejected', ...this.limitAccountPart(sessionId),
          ...(hit?.kind === 'plan' && typeof hit.resetsAt === 'number' ? { resetsAt: hit.resetsAt } : {}),
        }],
      };
      this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
    } catch (e) { this.deps.log(`session ${sessionId}: limit note failed: ${(e as Error).message}`); }
  }

  /** IDX-729: a row another part of the host adds to a chat (the child result card): stored and shown like any other row. */
  addRow(sessionId: string, message: Message): void {
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }

  /** Which chat asked for the stop whose row is not written yet; absent = the person's own. */
  private readonly stoppers = new Map<string, string>();

  private noteStopper(id: string, byChat: string | undefined): void {
    // Only a chat with a turn open has a row to name; a name left behind would sign somebody else's stop.
    const status = this.store.getSession(id)?.status;
    if (byChat === undefined || (status !== 'working' && status !== 'needs_you')) this.stoppers.delete(id);
    else this.stoppers.set(id, this.chatName(byChat));
  }

  /** The name a stop is signed with. */
  private chatName(id: string): string {
    const chat = this.store.getSession(id);
    return chat?.masterName ?? chat?.title ?? id;
  }

  /** The agent itself is waiting on an approval or a question (the app's own questions have no turn to stop). */
  private waitsOnCard(id: string): boolean {
    return this.store.pendingPermissions(id).some((p) => !this.hostAsks.has(p.id));
  }

  /** The stop rows (the driver's or ours) name the chat that asked, when one did. */
  private stopWords<T extends Message['parts']>(id: string, parts: T): T {
    const by = this.stoppers.get(id);
    if (by === undefined || !parts.some((p) => p.type === 'notice' && p.kind === 'stopped')) return parts;
    this.stoppers.delete(id);
    return parts.map((p) => (p.type === 'notice' && p.kind === 'stopped' ? { ...p, title: INTERRUPT.copy.stoppedByChat(by) } : p)) as T;
  }

  /** IDX-221: the turn the user stopped is over: say so in the transcript (everything it did stays above). */
  private noteStopped(id: string, at?: number): void {
    const ts = at ?? this.deps.now();
    // The driver may have written the stop, then a quiet line (how long it ran, which files changed). A second row says Stop twice.
    // Stop looking once the prompt that started this turn is reached, so an older stop does not hide this one.
    const tail = this.store.listMessages(id, { limit: 8 });
    for (let i = tail.length - 1; i >= 0; i--) {
      const m = tail[i]!;
      if (m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped')) return;
      if (m.role === 'user' && !m.queued) break;
    }
    const message: Message = { id: `stopped:${randomUUID()}`, sessionId: id, role: 'system', ts, parts: this.stopWords(id, [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }]) };
    this.emit(id, { type: 'message', message: this.saveMessage(message) });
  }

  /** IDX-62: stop one task (subagent, background shell, monitor) of a running Claude chat. */
  async stopTask(id: string, taskId: string): Promise<void> {
    this.get(id);
    // IDX-398: a detached job is IDX's to stop (its process), any CLI, live or not.
    if (await this.jobs.stop(id, taskId)) return;
    const driver = this.requireLive(id);
    if (!isClaude(driver)) throw conflict('Only Claude chats run tasks');
    await driver.stopTask(taskId);
  }

  /** IDX-399: the last lines of a running background job's output (the host finds and reads the file; see BackgroundJobs.tail). */
  jobTail(id: string, taskId: string, full = false): { lines: string[]; reason?: 'no_file' | 'refused' | 'unreadable'; truncated?: boolean; cpu?: { pct: number; quietMs: number } } {
    this.get(id);
    return this.jobs.tail(id, taskId, full);
  }

  /** ticket 200: send the running foreground task (or all of them) to the background, like Ctrl+B in the terminal. */
  async moveToBackground(id: string, toolUseId?: string): Promise<boolean> {
    this.get(id);
    const driver = this.requireLive(id);
    if (!isClaude(driver)) throw conflict('Only Claude chats run tasks');
    return driver.moveToBackground(toolUseId);
  }

  /**
   * RPC `{ decision, message?, answers?, mode? }` → contract `PermissionAnswer`. `message` is a deny's reason,
   * `answers` an AskUserQuestion reply, `mode` a plan approval's switch (IDX-64): the driver sends it to the SDK
   * with the allow, and the chat's stored mode follows so the picker shows it.
   */
  async answerPermission(id: string, permissionId: string, decision: PermissionDecision, extra: AnswerExtra = {}): Promise<Permission> {
    const permission = this.store.getPermission(permissionId);
    if (!permission || permission.sessionId !== id) throw notFound('permission', permissionId);
    if (permission.resolvedAs !== undefined) throw conflict('Permission already answered');
    if (this.hostAsks.has(permissionId)) {
      const out = this.answerHostAsk(id, permissionId, decision, extra);
      this.carryWords(id, permission, decision, extra, true);
      return out;
    }
    // ticket 1921: a host question whose callback died with the last run of the app: nothing to run, and the card says so.
    if (permissionId.startsWith(HOST_ASK_PREFIX)) {
      const done = this.onPermissionResolved(id, permissionId, 'cancelled')!;
      this.addRow(id, { id: newId(), sessionId: id, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', title: STOPPED_ASK.copy.hostAskLost.title, detail: STOPPED_ASK.copy.hostAskLost.detail }] });
      return done;
    }
    // ticket 1921: the chat's process is gone and a PERSON answered (window or phone): start it again and send the answer as a message.
    if ((extra.via === 'mac' || extra.via === 'phone' || extra.via === 'sidebar') && !this.usableDriver(id)) return this.answerStopped(id, permission, decision, extra);
    const driver = this.requireLive(id);
    this.decisionBy.set(permissionId, extra);
    if (extra.via === 'sidebar') { try { this.deps.approvals?.answeredFromSidebar?.(permissionId); } catch (err) { this.deps.log(`approvals sidebar note failed for ${id}`, err); } }
    if (extra.via === 'away' && extra.answers) this.awayAnswersOf.set(permissionId, extra.answers);
    if (permission.elicitation !== undefined) {
      // IDX-234: accept needs the reply object; decline / cancel close it. Nothing else can answer an elicitation.
      const e = extra.elicitation ?? { action: decision === 'allow' ? 'accept' as const : 'decline' as const };
      driver.answerPermission(permissionId, { decision: 'elicitation', action: e.action, ...(e.content ? { content: e.content } : {}) });
      const done = this.onPermissionResolved(id, permissionId, e.action === 'accept' ? 'allow' : e.action === 'decline' ? 'deny' : 'cancelled');
      this.decisionBy.delete(permissionId);
      if (!done) throw notFound('permission', permissionId);
      return done;
    }
    driver.answerPermission(permissionId, decision === 'deny'
      ? { decision, ...(extra.message ? { message: extra.message } : {}) }
      : decision === 'allow'
        ? { decision, ...(extra.answers ? { answers: extra.answers } : {}), ...(extra.mode ? { mode: extra.mode } : {}) }
        : { decision });
    if (decision === 'always' && this.get(id).kind !== 'claude') rememberAlways(this.store, id, permission);
    if (decision === 'allow' && extra.mode) {
      if (extra.mode === 'bypass' && this.get(id).permissionMode !== 'bypass') this.noteBypassFromPhone(id, extra.via === 'phone' ? extra.phoneName : undefined);
      this.update(id, { permissionMode: extra.mode });
      // ticket 1921: Claude switches itself with the allow; every other CLI has to be told.
      if (this.get(id).kind !== 'claude') await driver.setMode(extra.mode).catch((err: unknown) => this.deps.log(`mode switch after a plan approval failed for ${id}`, err));
    }
    // The driver normally echoes `permissionResolved`; resolve here too in case it does not. The record is written there, once.
    const resolved = this.onPermissionResolved(id, permissionId, decision);
    this.decisionBy.delete(permissionId);
    if (!resolved) throw notFound('permission', permissionId);
    this.carryWords(id, permission, decision, extra, this.get(id).kind === 'claude');
    return resolved;
  }

  /**
   * ticket 1921: words the card took that the agent's own answer channel dropped (only Claude reads a deny's note; Cursor takes option ids
   * only) go as the next message. `heardNote` = the agent got the deny note with the answer.
   */
  private carryWords(id: string, permission: Permission, decision: PermissionDecision, extra: AnswerExtra, heardNote: boolean): void {
    if (extra.rule !== undefined || extra.via === 'away') return;
    const hostAsk = permission.id.startsWith(HOST_ASK_PREFIX);
    const words = decision === 'deny' ? (!heardNote || hostAsk ? fullNoteOf(extra.message) : undefined)
      : !hostAsk && this.get(id).kind === 'cursor' && extra.answers ? typedBesidePicks(permission.input, extra.answers) : undefined;
    if (words === undefined) return;
    if (extra.via !== 'agent') this.expectPerson(id);
    void this.send(id, { text: words, clientId: `card-note:${permission.id}` }).catch((err: unknown) => {
      this.deps.log(`card note for ${id} was not delivered`, err);
      this.addRow(id, { id: newId(), sessionId: id, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', title: STOPPED_ASK.copy.noteLost, detail: words }] });
    });
  }

  /** ticket 1921: requests being answered through a resume: the resume must not close them as dead. */
  private readonly answering = new Set<string>();

  /**
   * ticket 371, on the host since ticket 1921 (so the Mac and both phones share it): the request died with its process. The chat is resumed
   * and the answer goes as the next message with the request quoted. The card stays as it was if the message does not go.
   */
  private async answerStopped(id: string, permission: Permission, decision: PermissionDecision, extra: AnswerExtra): Promise<Permission> {
    const session = this.get(id);
    if (session.archived) throw conflict('Session is archived');
    if (session.handoff) throw conflict(CHAT_SYNC.lockedMessage);
    // Resuming closes every other waiting request: the message names them, so the agent knows they are still open.
    const others = this.store.pendingPermissions(id).filter((p) => p.id !== permission.id && !p.id.startsWith(HOST_ASK_PREFIX));
    const text = [
      stoppedAnswerText(permission, decision, extra, this.askedOf(permission)),
      ...(others.length > 0 ? [STOPPED_ASK.text.stillWaiting(others.map((p) => waitingLine(p, this.askedOf(p))))] : []),
    ].join('\n');
    this.answering.add(permission.id);
    try {
      if (decision === 'allow' && extra.mode) {
        if (extra.mode === 'bypass' && session.permissionMode !== 'bypass') this.noteBypassFromPhone(id, extra.via === 'phone' ? extra.phoneName : undefined);
        this.update(id, { permissionMode: extra.mode });
      }
      this.expectPerson(id);
      await this.send(id, { text, clientId: `card-answer:${permission.id}` });
      this.decisionBy.set(permission.id, extra);
      const resolution = permission.elicitation === undefined ? decision : extra.elicitation?.action === 'accept' ? 'allow' : extra.elicitation?.action === 'cancel' ? 'cancelled' : 'deny';
      const done = this.onPermissionResolved(id, permission.id, resolution);
      this.decisionBy.delete(permission.id);
      if (!done) throw notFound('permission', permission.id);
      return done;
    } finally {
      this.answering.delete(permission.id);
    }
  }

  /** IDX-1546: who answered each request still being answered (set before the CLI can echo the result), read once when it resolves. */
  private readonly decisionBy = new Map<string, AnswerExtra>();

  /**
   * IDX-1183 / IDX-1546: every question, plan, form and approval leaves one quiet record in the thread, at the place it was asked: what was
   * asked, what happened and who did it. It is a stored message (id `decision:<request id>`), so it survives a reload. A question, plan or form
   * always leaves one (answered, skipped, closed by the agent or a restart). An approval leaves one when a person or a rule the person chose
   * answered it (the app's own quiet Bypass answers do not). Best effort: a failure to write it never fails the answer.
   * `by` is absent when the CLI or the host ended the request with nobody pressing.
   */
  private noteDecision(id: string, permission: Permission, resolution: PermissionResolution, by: AnswerExtra | undefined): void {
    try {
      const kind = decisionKind(permission);
      const pressed = by !== undefined && (by.via !== undefined || by.rule !== undefined);
      if (by?.via === 'away') return; // `noteAway` writes the record of an answer the app gave while the person was away
      if (kind === 'approval' && !pressed) return;
      if (kind !== 'approval' && by !== undefined && !pressed) return; // the app's own answer (a plan approved by Run without asking)
      const ts = this.deps.now();
      const who: DecisionWho = by?.rule !== undefined ? 'rule' : by?.via === 'phone' ? 'phone' : by?.via === 'agent' ? 'agent' : pressed ? 'mac' : 'none';
      const phone = who === 'phone' ? this.phoneLabel(by!) : undefined;
      const rule = who === 'rule' ? by!.rule : who === 'agent' ? APPROVAL_CARD.copy.rule.actForMe : undefined;
      const what = this.askedOf(permission);
      const verb = resolution === 'deny' || resolution === 'cancelled' ? 'Denied' : resolution === 'always' ? 'Always allowed' : 'Allowed';
      const approvalTitle = by ? this.decisionTitle(verb, what, by) : `${verb}: ${what}`;
      const { title, decision } = buildDecision({ permission, resolution, who, by: phone ?? rule, at: ts, answers: by?.answers, message: by?.message, asked: what }, approvalTitle);
      const message: Message = {
        id: `decision:${permission.id}`, sessionId: id, role: 'system', ts,
        parts: [{ type: 'notice', kind: 'info', title, tone: 'info', decision }],
      };
      this.emit(id, { type: 'message', message: this.saveMessage(message) });
    } catch (e) { this.deps.log(`session ${id}: decision line failed: ${(e as Error).message}`); }
  }

  /** What a request asked to run, in one line of plain words: the command, else the card's own title, else the tool's summary. */
  private askedOf(permission: Permission): string {
    const cmd = permission.tool === 'Bash' && typeof (permission.input as { command?: unknown } | null)?.command === 'string' ? (permission.input as { command: string }).command : undefined;
    const line = hideSecrets(cmd ?? permission.title ?? summarizeTool(permission.tool, permission.input)).split('\n')[0]!;
    return line.slice(0, APPROVAL_CARD.decisionWhatChars);
  }

  private phoneLabel(by: Pick<AnswerExtra, 'phoneName' | 'phonePath'>): string {
    const path = by.phonePath === 'relay' ? PHONE_RELAY.copy.via : by.phonePath ? PHONE_REMOTE.copy.phonePath[by.phonePath] : undefined;
    return by.phoneName && path ? `${by.phoneName} through ${path}` : by.phoneName ?? 'your phone';
  }

  /**
   * IDX-1113: a phone turned Run without asking on: one quiet line in the chat says which device did it. Best effort: never fails the change.
   * Nothing is written when the Mac itself did it (`phoneName` absent).
   */
  private noteBypassFromPhone(id: string, phoneName: string | undefined): void {
    if (!phoneName) return;
    try {
      const ts = this.deps.now();
      const message: Message = {
        id: `bypass-on:${newId()}`, sessionId: id, role: 'system', ts,
        parts: [{ type: 'notice', kind: 'info', title: PHONE_REMOTE.copy.bypassTurnedOn(phoneName), detail: new Date(ts).toISOString(), tone: 'info' }],
      };
      this.emit(id, { type: 'message', message: this.saveMessage(message) });
    } catch (e) { this.deps.log(`session ${id}: bypass line failed: ${(e as Error).message}`); }
  }

  /** IDX-1183: who answered, in the decision line's words: a rule the person chose, another chat, or the person (Mac / phone). */
  private decisionTitle(verb: string, what: string, by: Pick<AnswerExtra, 'via' | 'rule' | 'phoneName' | 'phonePath'>): string {
    const C = APPROVAL_CARD.copy;
    if (by.rule !== undefined) return C.byRule(verb, by.rule, what);
    if (by.via === 'agent') return C.byRule(verb, C.rule.actForMe, what);
    if (by.via === 'phone') {
      return `${verb} by you from ${this.phoneLabel(by)}: ${what}`;
    }
    if (by.via === 'sidebar') return `${verb} by you from the sidebar: ${what}`;
    return `${verb} by you from your Mac: ${what}`;
  }

  /**
   * ticket 202: effort / fast mode / output style of a Claude chat. Kept on the chat (so a resume starts with them) and applied
   * to the running CLI when there is one; `null` clears one back to the CLI's default. A chat with no CLI yet just records them.
   */
  async setChatOptions(id: string, o: { effort?: EffortId | null | undefined; fastMode?: boolean | null | undefined; outputStyle?: string | null | undefined; autoCompactWindow?: number | null | undefined }): Promise<Session> {
    const session = this.get(id);
    // Ticket 499: Grok chats have the effort option only (fast mode and output style are Claude's).
    const agyEffort = this.agyAgent(session) || EFFORT_ONLY_KINDS.includes(session.kind);
    if (session.kind !== 'claude' && session.kind !== 'grok' && !agyEffort) throw conflict('This chat has no thinking effort setting');
    if ((session.kind === 'grok' || agyEffort) && (o.fastMode !== undefined || o.outputStyle !== undefined)) throw conflict('This chat has a thinking effort only');
    if (session.kind !== 'claude' && o.autoCompactWindow !== undefined) throw conflict('Only Claude chats choose when older messages are summarised');
    const next: ChatOptions = { ...(session.chatOptions ?? {}) };
    if (o.autoCompactWindow !== undefined) { if (o.autoCompactWindow === null) delete next.autoCompactWindow; else next.autoCompactWindow = o.autoCompactWindow; }
    if (o.effort !== undefined) { if (o.effort === null) delete next.effort; else next.effort = o.effort; }
    if (o.fastMode !== undefined) { if (o.fastMode === null || o.fastMode === false) delete next.fastMode; else next.fastMode = true; }
    if (o.outputStyle !== undefined) { if (o.outputStyle === null) delete next.outputStyle; else next.outputStyle = o.outputStyle; }
    const driver = await this.settingsDriver(id);
    if (driver && (isClaude(driver) || ((session.kind === 'grok' || agyEffort) && driver.setChatOptions))) await driver.setChatOptions!(o);
    if (o.effort !== undefined) this.rememberLastUsed(session.kind, { effort: o.effort });
    return this.update(id, { chatOptions: Object.keys(next).length > 0 ? next : undefined });
  }

  /** ticket 202: what the chat's CLI reports about styles and fast mode ({} until it has started). */
  async chatOptionsInfo(id: string): Promise<{ outputStyle?: string | undefined; availableOutputStyles: string[]; fastModeState?: 'off' | 'cooldown' | 'on' | undefined; fastModeDisabledReason?: string | undefined; summariseWaits?: 'phone' | 'task' | 'scheduled' | undefined }> {
    this.get(id);
    const driver = this.usableDriver(id);
    if (!driver || !isClaude(driver)) return { availableOutputStyles: [] };
    const i = await driver.chatOptionsInfo();
    // ticket 2009: what keeps the chosen summarise point from applying with the next message, when it is not plain to see.
    const held = this.summarisePointDue(id) ? this.busyReason(id) : undefined;
    const summariseWaits = held === 'phone access on' ? 'phone' as const : held === 'background task running' ? 'task' as const : held === SCHEDULED_WORK.copy.busy ? 'scheduled' as const : undefined;
    return { ...(summariseWaits ? { summariseWaits } : {}), availableOutputStyles: i.availableOutputStyles, ...(i.outputStyle ? { outputStyle: i.outputStyle } : {}), ...(i.fastModeState ? { fastModeState: i.fastModeState } : {}), ...(i.fastModeDisabledReason ? { fastModeDisabledReason: i.fastModeDisabledReason } : {}) };
  }

  async setModel(id: string, model: string): Promise<Session> {
    const before = this.get(id);
    await (await this.settingsDriver(id))?.setModel(model);
    const after = this.update(id, { model });
    this.modelChangedInIdx.add(id);
    if (!isAgentDefault(model)) this.rememberLastUsed(before.kind, { model });
    return after;
  }

  /**
   * IDX-155: "Switched to Opus · Personal Max", a quiet notice in the transcript when the user changes the chat's
   * model or account after it has turns (never on chat start). Names come from the chat's own model list (never
   * probed for this); an unknown id stays as is. Best effort: never fails the switch.
   */
  private readonly notedSwitch = new Map<string, string>();
  private async noteSwitch(id: string): Promise<void> {
    try {
      const session = this.store.getSession(id);
      if (!session || !this.store.hasUserMessage(id)) return;
      // ticket 187: only the NET change since the last reply counts (three quick chip changes that end where they began
      // say nothing), and the line comes with the next message, once. The baseline is the last reply's own record.
      const last = this.store.lastUsage(id);
      if (!last) return;
      const modelMoved = last.requestedModel !== undefined && !sameModel(session.model, last.requestedModel);
      const accountMoved = last.profileId !== undefined && last.profileId !== session.profileId;
      if (!modelMoved && !accountMoved) return;
      const key = `${session.model ?? ''}|${session.profileId}|${last.ts}`;
      if (this.notedSwitch.get(id) === key) return;
      this.notedSwitch.set(id, key);
      const model = modelName(session.model, await this.knownModels(id));
      const title = MODELS.switched.title(model, this.deps.profiles.get(session.profileId).label);
      const message: Message = {
        id: `${MODELS.switched.idPrefix}${newId()}`, sessionId: id, role: 'system', ts: this.deps.now(),
        parts: [{ type: 'notice', kind: 'info', title, ...(session.model !== undefined && !isAgentDefault(session.model) ? { switchedModel: session.model } : {}), ...(last.model ? { switchedFrom: last.model } : {}) }],
      };
      this.emit(id, { type: 'message', message: this.saveMessage(message) });
      // IDX-1660: a move between two Claude accounts: the next reply rereads the chat. One calm row, and a ledger mark so the cost of the switch can be told apart.
      const fromProfile = accountMoved && last.profileId ? this.deps.profiles.list().find((p) => p.id === last.profileId) : undefined;
      if (session.kind === 'claude' && fromProfile?.provider === 'claude' && this.deps.profiles.get(session.profileId).provider === 'claude') {
        const note: Message = {
          id: `${CROSS_ORG_NOTE.idPrefix}${newId()}`, sessionId: id, role: 'system', ts: this.deps.now(),
          parts: [{ type: 'notice', kind: 'info', title: CROSS_ORG_NOTE.title, detail: CROSS_ORG_NOTE.detail, tone: 'info' }],
        };
        this.emit(id, { type: 'message', message: this.saveMessage(note) });
        this.deps.usage?.recordEvent('switch', CROSS_ORG_NOTE.ledgerFeature, { sessionId: id, projectId: session.projectId, cli: session.kind });
      }
    } catch (err) {
      this.deps.log(`session ${id}: switch notice failed`, err);
    }
  }

  /** IDX-155: the chat's model list without waiting on a probe: its running CLI's, else (Claude) the cached one. */
  private async knownModels(id: string): Promise<ModelInfo[]> {
    const driver = this.usableDriver(id);
    if (driver && hasCatalog(driver)) {
      const live = await driver.supportedModels().then((l) => l.map(toModelInfo), () => []);
      if (live.length > 0) return live;
    }
    return this.get(id).kind === 'claude' ? this.modelCache.read() : [];
  }

  /**
   * `/` menu (subsystem D, IDX-45): the live driver's `supportedCommands()`; while the session is not running (or
   * there is none yet) the last list this project's sessions reported, else the last list seen anywhere.
   */
  async commands(projectId: string | undefined, id: string | undefined, draftKind?: Session['kind']): Promise<SlashCommand[]> {
    const session = id ? this.get(id) : undefined;
    const project = session?.projectId ?? projectId;
    const driver = id ? this.usableDriver(id) : undefined;
    let list: SlashCommand[];
    if (driver && !isClaude(driver) && hasCatalog(driver)) list = toSlashCommands(await driver.supportedCommands());
    else if ((session?.kind ?? draftKind ?? 'claude') !== 'claude') list = []; // the cache holds Claude's commands
    else if (driver && isClaude(driver) && project) {
      const live = toSlashCommands(await driver.supportedCommands());
      this.commandCache.write(project, live);
      list = live.length > 0 ? live : this.commandCache.read(project);
    } else list = this.commandCache.read(project);
    const extra = this.deps.toolboxCommands?.(session?.kind ?? draftKind ?? null, project) ?? [];
    if (extra.length === 0) return list;
    const taken = new Set(list.map((c) => c.name));
    return [...list, ...extra.filter((c) => !taken.has(c.name))];
  }

  /**
   * Model picker + sidebar names: the live driver's `supportedModels()` when the session runs (and the
   * cache is refreshed from it); otherwise the last list any Claude driver reported (IDX-10).
   */
  async models(id: string | undefined, profileId?: string | undefined, opts: { probe?: boolean } = {}): Promise<ModelInfo[]> {
    // IDX-38: a Gemini draft (no chat yet) has no model list until its CLI runs; never offer Claude's aliases.
    if (!id && profileId && this.deps.profiles.get(profileId).provider !== 'claude') return [];
    if (id) {
      const session = this.get(id);
      const driver = this.usableDriver(id);
      // IDX-38: Gemini's models come from its running CLI only; the cache holds Claude's.
      if (session.kind !== 'claude') {
        const list = driver && hasCatalog(driver) ? (await driver.supportedModels()).map(toModelInfo) : [];
        const modes = driver && hasModes(driver) ? await driver.supportedModes() : undefined;
        this.deps.accountSignals?.models(session.profileId, list, 'acp', modes);
        return list;
      }
      if (driver && isClaude(driver)) {
        const live = (await driver.supportedModels()).map(toModelInfo);
        this.deps.accountSignals?.models(this.live.get(id)?.launchedAs ?? session.profileId, live, 'cli');
        // The shared cold-start cache is the default account's list; another account's would mislead it.
        if (session.profileId === this.deps.profiles.defaultFor('claude')) this.modelCache.write(live);
        if (live.length > 0) return live;
      }
    }
    const cached = this.modelCache.read();
    // Nothing ever seen (first launch): wait for the CLI's own list instead of showing only "default".
    return cached.length > 0 || !this.deps.modelProbe || opts.probe === false ? cached : this.probeModels();
  }

  /** Startup: probe the CLI's model list when the cache is missing or older than MODELS.probeMaxAgeMs. Never throws. */
  async refreshModelsIfStale(): Promise<ModelInfo[]> {
    if (!this.deps.modelProbe) return this.modelCache.read();
    // ticket 1864: a list read with another CLI version is old however recent it is.
    const version = await this.deps.claudeVersion?.().catch(() => undefined);
    const changed = version !== undefined && this.modelCache.version() !== version;
    if (!changed && this.modelCache.ageMs() < MODELS.probeMaxAgeMs) return this.modelCache.read();
    return this.probeModels();
  }

  /** One probe at a time; a failure is logged and the cache (possibly empty) stands. */
  private probeModels(): Promise<ModelInfo[]> {
    const probe = this.deps.modelProbe;
    if (!probe) return Promise.resolve(this.modelCache.read());
    // Promise.resolve().then: a probe that throws synchronously, or a cache write that fails (EISDIR, ENOSPC),
    // lands in the catch like any other failure, so this never rejects.
    this.probing ??= Promise.resolve()
      .then(async () => {
        const version = await this.deps.claudeVersion?.().catch(() => undefined);
        this.modelCache.write((await probe()).map(toModelInfo), version);
      })
      .catch((err: unknown) => { this.deps.log('model list probe failed', err); })
      .then(() => this.modelCache.read())
      .finally(() => { this.probing = null; });
    return this.probing;
  }

  /**
   * IDX-625: THE rule for where a chat works. Every launch, terminal, transcript lookup, shell run, job, diff and snapshot of
   * a chat asks this (never `projects.get(...).path` directly), so a later per-chat copy (worktree) only changes this one
   * function. Today it is the project folder for every chat. Throws like `projects.get` for a project that is gone.
   */
  workspaceFor(session: Pick<Session, 'projectId'> & { id?: string | undefined }): Workspace {
    // IDX-597: a Try it N ways run in code mode works in its own git worktree, not in the project folder.
    const copy = session.id === undefined ? null : this.deps.copyWorkspace?.(session.id) ?? null;
    if (copy) return { host: 'local', path: copy };
    const lane = session.id === undefined ? null : this.deps.laneWorkspace?.(session.id) ?? null;
    if (lane) return { host: 'local', path: lane };
    return { host: 'local', path: this.deps.projects.get(session.projectId).path };
  }

  /** IDX-1836: the one plain line that says which project a chat works in (nothing is restricted). Undefined when the project is gone. */
  private projectContext(session: Pick<Session, 'projectId'> & { id?: string | undefined }): string | undefined {
    try {
      const p = this.deps.projects.get(session.projectId);
      return projectContextLine({ name: p.name, path: this.cwdFor(session), kind: p.kind });
    } catch { return undefined; }
  }

  /** `workspaceFor(session).path`: the chat's working directory. */
  cwdFor(session: Pick<Session, 'projectId'> & { id?: string | undefined }): string {
    return this.workspaceFor(session).path;
  }

  /** Where a chat's files live, for the outputs copy. Undefined when the chat is gone. */
  folderOf(sessionId: string): { projectId: string; title: string; roots: string[] } | undefined {
    const s = this.store.getSession(sessionId);
    if (!s) return undefined;
    const roots = new Set<string>();
    try { roots.add(this.cwdFor(s)); } catch { /* the project is gone */ }
    try { const p = this.deps.projects.get(s.projectId).path; if (p) roots.add(p); } catch { /* the project is gone */ }
    return { projectId: s.projectId, title: s.title, roots: [...roots] };
  }

  /** SendUserFile calls waiting for their result, by call id. */
  private readonly sending = new Map<string, readonly string[]>();

  /** ticket 1918: every file the agent sent is kept as an output once the send worked, wherever it lives (a scratch folder too). */
  private noteSentFiles(sessionId: string, message: Message): void {
    for (const p of message.parts) {
      if (p.type === 'tool_use' && p.name === CHAT_LINKS.sendFileTool) {
        const files = (p.input as { files?: unknown } | null | undefined)?.files;
        if (Array.isArray(files)) this.sending.set(p.id, files.filter((f): f is string => typeof f === 'string' && f !== ''));
      } else if (p.type === 'tool_result' && this.sending.has(p.id)) {
        const files = this.sending.get(p.id)!;
        this.sending.delete(p.id);
        if (!p.isError) this.noteOutputs(sessionId, files.map((path) => ({ path, sent: true })));
      }
    }
  }

  private noteOutputs(sessionId: string, files: readonly { path: string; sent?: boolean }[]): void {
    if (!this.keepOutputs || files.length === 0) return;
    const where = this.folderOf(sessionId);
    if (!where) return;
    try { this.keepOutputs(sessionId, where.projectId, where.title, where.roots, files); }
    catch (err) { this.deps.log('output copy failed', err); }
  }

  /** Per-turn unified diffs; `messageId` is the turn summary carrying `files_changed`. */
  async diff(sessionId: string, messageId: string): Promise<FileDiff[]> {
    const session = this.get(sessionId);
    const diffs = await this.snapshots.diff(sessionId, messageId, this.cwdFor(session));
    const summary = this.store.getMessage(messageId);
    const found = summary?.sessionId === sessionId ? await this.review.foundFiles({ id: session.id, projectId: session.projectId, cwd: this.cwdFor(session) }, summary.ts, diffs ?? []) : [];
    if (diffs === null && found.length === 0) throw notFound('diff', messageId);
    return [...(diffs ?? []), ...found];
  }

  /**
   * Revert a file (or one hunk) of a turn to its pre-turn content (audit Later). Never overwrites later edits. IDX-1166: `scope: 'commit'`
   * reverts against the last commit instead; `hunkHash` refuses a diff that changed; the answer carries the token that undoes it.
   */
  async revert(sessionId: string, messageId: string, path: string, hunk?: number, opts: { scope?: 'turn' | 'commit' | undefined; hunkHash?: string | undefined; nowHash?: string | undefined } = {}): Promise<{ path: string; reverted: 'file' | 'hunk'; undoToken: string }> {
    return this.review.revert({ sessionId, messageId, path, hunk, scope: opts.scope, hunkHash: opts.hunkHash, nowHash: opts.nowHash });
  }

  /** IDX-1166: the chat is deleted for good: its turn copies, undo copies, marks, comments and note go. (Chats are only archived today; nothing calls this yet.) */
  removeChatData(id: string): void {
    this.snapshots.removeSession(id);
    this.review.removeSession(id);
    this.deps.ship?.remove(id);
  }

  // ---- IDX-625 P1: turn snapshots ----

  private turnOwner(session: Session): TurnOwner {
    return { sessionId: session.id, projectId: session.projectId, workTree: this.cwdFor(session) };
  }

  /** Before IDX itself changes files: a capped wait; off, failed or slow = go ahead without (never blocks the action). */
  private async snapshotBefore(session: Session, reason: SnapReason): Promise<void> {
    try { await this.turnSnaps.before(session.projectId, this.cwdFor(session), reason, session.id); } catch (err) { this.deps.log(`snapshot before ${reason} failed`, err); }
  }

  /**
   * ticket 1918: how the chat's files stand now, for a hand-off: what still differs from before the chat, what was put back, and what was
   * undone or rewound in it. Lines of plain words; none when there is nothing to say.
   */
  async fileState(sessionId: string): Promise<string[]> {
    const P = CHAT_FORK.copy.pack.state;
    const list = (paths: readonly string[]): string => `${paths.slice(0, CHAT_FORK.filesMax).join(', ')}${paths.length > CHAT_FORK.filesMax ? ` and ${paths.length - CHAT_FORK.filesMax} more` : ''}`;
    const lines: string[] = [];
    let now: { differs: string[]; back: string[] } | null = null;
    try { now = await this.review.againstStart(sessionId); } catch (err) { this.deps.log(`state of the files for ${sessionId} not read`, err); }
    if (now && now.differs.length > 0) lines.push(P.differs(list(now.differs)));
    if (now && now.back.length > 0) lines.push(P.back(list(now.back)));
    const done = this.store.listMessages(sessionId, { limit: LINE_WHY.scanMessages }).flatMap((m) => m.parts.flatMap((p) => (m.role === 'system' && p.type === 'notice' && p.kind === 'rewind' ? [p.title] : [])));
    if (done.length > 0) lines.push(P.done(done.slice(-P.doneMax).join('; ')));
    const note = this.review.pendingNote(sessionId);
    if (note) lines.push(note.text);
    return lines.length > 0 ? [`## ${P.head}`, ...lines] : [];
  }

  /** The prompt as plain words: its text parts, shortened. */
  private quotePrompt(message: Message, chars: number): string {
    const prompt = plainChatText(message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ')).replace(/\s+/g, ' ').trim();
    return prompt.length > chars ? `${prompt.slice(0, chars).trimEnd()}…` : prompt;
  }

  /** A chat's prompts in order (the person's own text messages), for "turn N". */
  private promptsOf(sessionId: string): Message[] {
    return this.store.userRows(sessionId).filter((m) => m.parts.some((p) => p.type === 'text' && p.text.trim() !== ''));
  }

  /**
   * The prompt of a turn. The reply's file chip and end card name the turn's summary row (ticket 1918): it stands for the prompt of the turn
   * it closed, which is what the turn's snapshots are filed under.
   */
  private promptFor(session: Session, messageId: string): Message {
    let message = this.store.getMessage(messageId);
    if (message?.sessionId === session.id && message.role === 'system') {
      const at = message.ts;
      const turn = this.turnSnaps.turnsOf(this.turnOwner(session)).filter((t) => t.startedAt <= at).at(-1);
      message = turn ? this.store.getMessage(turn.messageId) : undefined;
    }
    if (!message || message.sessionId !== session.id || message.role !== 'user') throw notFound('prompt', messageId);
    return message;
  }

  /** ticket 1918: the files the chat's own edit tools reported between this prompt and the next, as paths in its folder. */
  private writtenByTurn(session: Session, prompt: Message): Set<string> {
    const next = this.promptsOf(session.id).find((m) => m.ts > prompt.ts);
    const out = new Set<string>();
    for (const m of this.store.filesChangedMessages(session.id)) {
      if (m.ts < prompt.ts || (next && m.ts >= next.ts)) continue;
      for (const p of m.parts) {
        if (p.type !== 'files_changed' || p.source === 'snapshot') continue;
        for (const f of p.files) if (!f.found) out.add(this.inFolder(session, f.path));
      }
    }
    return out;
  }

  /** A reported path as the snapshots name it (relative to the chat's folder, links resolved). */
  private inFolder(session: Session, path: string): string {
    const root = canonical(this.cwdFor(session));
    return relative(root, canonical(resolve(root, path))).split(sep).join('/');
  }

  /** What "Undo this turn" would change, each file with whether it was changed again since (and by which turn). */
  async snapshotPlan(sessionId: string, messageId: string): Promise<SnapshotPlan> {
    const session = this.get(sessionId);
    const prompt = this.promptFor(session, messageId);
    const written = this.writtenByTurn(session, prompt);
    const plan = await this.turnSnaps.plan(this.turnOwner(session), prompt.id, written);
    // ticket 1934: a file the reply's edit tools wrote that the snapshot does not list (ignored, a secrets file, too big, outside the folder) is left.
    const listed = new Set(plan.files.map((f) => f.path));
    const skipped = plan.available ? [...new Set([...plan.skipped, ...[...written].filter((p) => !listed.has(p))])] : plan.skipped;
    const prompts = new Map<string, Message[]>();
    const files = plan.files.map((f) => {
      const by = f.changedBy;
      if (by?.kind !== 'turn' || !by.sessionId || !by.messageId) return f;
      const list = prompts.get(by.sessionId) ?? this.promptsOf(by.sessionId);
      prompts.set(by.sessionId, list);
      const at = list.findIndex((m) => m.id === by.messageId);
      const other = by.sessionId === sessionId ? undefined : this.store.getSession(by.sessionId)?.title ?? 'another chat';
      return { ...f, changedBy: { ...by, ...(at >= 0 ? { turn: at + 1, prompt: this.quotePrompt(list[at]!, SNAPSHOTS.undo.promptChars) } : {}), ...(other ? { chat: other } : {}) } };
    });
    // The window asked about `messageId` (it may be the summary row): answer under that name.
    return { ...plan, messageId, files, skipped };
  }

  /** What undoing the turn does to one file (a diff; read-only). */
  async snapshotFileDiff(sessionId: string, messageId: string, path: string): Promise<SnapshotFileDiff> {
    const session = this.get(sessionId);
    const prompt = this.promptFor(session, messageId);
    try { return await this.turnSnaps.fileDiff(this.turnOwner(session), prompt.id, this.relativeIn(session, path)); } catch (err) { throw conflict(errorMessage(err)); }
  }

  /** A path as the snapshots know it: relative to the chat's folder (the Diff panel may send an absolute one). Never outside it. */
  private relativeIn(session: Session, path: string): string {
    const root = this.cwdFor(session);
    const rel = isAbsolute(path) ? relative(root, path) : path;
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw invalid('That file is not inside this chat\'s folder');
    return rel;
  }

  async snapshotRestore(sessionId: string, messageId: string, paths: readonly string[]): Promise<SnapshotRestoreResult> {
    const session = this.get(sessionId);
    const message = this.promptFor(session, messageId);
    if (session.status === 'working' || session.status === 'needs_you') throw conflict(SNAPSHOTS.copy.working);
    let r: SnapshotRestoreResult;
    try { r = await this.turnSnaps.restore(this.turnOwner(session), message.id, paths.map((p) => this.relativeIn(session, p))); } catch (err) { throw conflict(errorMessage(err)); }
    if (r.files > 0) {
      const quote = this.quotePrompt(message, REWIND.quoteChars) || 'an earlier prompt';
      this.snapshotNotice(sessionId, SNAPSHOTS.copy.noticeTitle(quote), r.files);
      this.review.noteTurnBack(sessionId, r.undoId, [...r.written, ...r.deleted], quote);
    }
    return { ...r, messageId };
  }

  /** IDX-684: the turn that last changed a line of a turn's diff. Read-only; no model, nothing leaves the Mac. */
  async lineWhy(sessionId: string, messageId: string, path: string, side: 'new' | 'old', line: number): Promise<LineWhy> {
    const session = this.get(sessionId);
    const prompt_ = this.promptFor(session, messageId);
    const none: LineWhy = { kind: 'none', at: null, turn: null, commit: null };
    const rel = this.relativeIn(session, path);
    const raw = await this.turnSnaps.whyLine(this.turnOwner(session), prompt_.id, rel, side, line);
    if (raw.kind === 'off') return { ...none, kind: 'off' };
    if (raw.kind === 'none') return none;
    if (raw.kind === 'outside') return { kind: 'outside', at: raw.at, turn: null, commit: null };
    if (raw.kind === 'predates') {
      const c = await committedBlame(this.cwdFor(session), rel, raw.content, line);
      if (!c) return none;
      if (c === 'uncommitted') return { kind: 'uncommitted', at: null, turn: null, commit: null };
      const summary = c.summary.length > LINE_WHY.summaryChars ? `${c.summary.slice(0, LINE_WHY.summaryChars).trimEnd()}…` : c.summary;
      return { kind: 'committed', at: c.date, turn: null, commit: { id: c.id.slice(0, 8), author: c.author, date: c.date, summary } };
    }
    const owner = this.store.getSession(raw.sessionId);
    const prompts = this.promptsOf(raw.sessionId);
    const at = prompts.findIndex((m) => m.id === raw.messageId);
    const prompt = at >= 0 ? prompts[at]! : this.store.getMessage(raw.messageId);
    if (!owner || !prompt) return none;
    // The agent's own words: the first sentences of its last reply in that turn (between this prompt and the next).
    const next = at >= 0 ? prompts[at + 1] : undefined;
    const rows = this.store.listMessages(raw.sessionId, { limit: LINE_WHY.scanMessages }).filter((m) => m.ts >= prompt.ts && (!next || m.ts < next.ts));
    const reply = rows.filter((m) => m.role === 'assistant' && !m.parentToolUseId).map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim()).filter(Boolean).at(-1);
    const said = spokenSummary(reply);
    const explanation = said && said.length > LINE_WHY.explanationChars ? `${said.slice(0, LINE_WHY.explanationChars).trimEnd()}…` : said ?? null;
    return {
      kind: 'turn', at: raw.at, commit: null,
      turn: { sessionId: raw.sessionId, projectId: owner.projectId, messageId: raw.messageId, ts: prompt.ts, number: at >= 0 ? at + 1 : 1, prompt: this.quotePrompt(prompt, REWIND.panelPromptChars), explanation, chat: raw.sessionId === sessionId ? null : owner.title },
    };
  }

  async snapshotUndo(sessionId: string, messageId: string, undoId: string): Promise<SnapshotRestoreResult> {
    const session = this.get(sessionId);
    if (session.status === 'working' || session.status === 'needs_you') throw conflict(SNAPSHOTS.copy.working);
    let r: SnapshotRestoreResult;
    const prompt = this.promptFor(session, messageId);
    try { r = await this.turnSnaps.undo(this.turnOwner(session), prompt.id, undoId); } catch (err) { throw conflict(errorMessage(err)); }
    this.snapshotNotice(sessionId, SNAPSHOTS.copy.noticeUndoTitle, r.files);
    if (r.files > 0) this.review.noteTurnAgain(sessionId, r.undoId, undoId, [...r.written, ...r.deleted]);
    return { ...r, messageId };
  }

  /** Ticket 625: the setup command's output, as a closed Worked row. */
  recordSetup(sessionId: string, command: string, output: string, failed: boolean, durationMs: number): void {
    const id = `setup:${newId()}`;
    const message: Message = {
      id, sessionId, role: 'system', ts: this.deps.now(),
      parts: [
        { type: 'tool_use', id, name: 'Setup', input: { command } },
        { type: 'tool_result', id, output, isError: failed },
        { type: 'worked', durationMs, toolCount: 1 },
      ],
    };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }

  private snapshotNotice(sessionId: string, title: string, files: number): void {
    const when = new Date(this.deps.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const message: Message = {
      id: `${SNAPSHOTS.noticeIdPrefix}${newId()}`, sessionId, role: 'system', ts: this.deps.now(),
      parts: [{ type: 'notice', kind: 'rewind', title, detail: SNAPSHOTS.copy.noticeDetail(when, files) }],
    };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }

  /** IDX-625 one-writer rule: this chat is about to change files; a second writer in the same folder gets one quiet line. */
  private noteEdit(sessionId: string): void {
    let other: ReturnType<SnapshotService['noteEdit']> = null;
    try { other = this.turnSnaps.noteEdit(sessionId); } catch (err) { this.deps.log('second-writer check failed', err); }
    if (!other) return;
    const title = this.store.getSession(other.otherSessionId)?.title ?? 'another chat';
    const message: Message = {
      id: `${SNAPSHOTS.noticeIdPrefix}${newId()}`, sessionId, role: 'system', ts: this.deps.now(),
      parts: [{ type: 'notice', kind: 'info', title: SNAPSHOTS.copy.secondWriter(title), detail: SNAPSHOTS.copy.secondWriterDetail }],
    };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }

  /** Fire-and-forget after a successful launch: remember the CLI's list for the next cold start. */
  private captureModels(driver: SessionDriver, projectId: string, profileId?: string): void {
    // Ticket 499: a Grok chat's model list (with each model's effort levels) is kept on its account, so a new Grok chat can offer them before it runs.
    if (driver.kind === 'grok' && hasCatalog(driver) && profileId !== undefined) {
      driver.supportedModels().then(
        (list) => { if (list.length > 0) this.deps.accountSignals?.models(profileId, list.map(toModelInfo), 'acp'); },
        (err: unknown) => this.deps.log('grok model list capture failed', err),
      );
      return;
    }
    // IDX-515: a Cursor chat's list (and its modes) is kept on its account too, so a terminal-first chat finds it later.
    // IDX-1270: also DeepSeek Harness, and Gemini-kind chats (Gemini CLI, and Antigravity's chat view, whose account has no other way to learn its plan's list).
    if (((driver.kind === 'cursor' || driver.kind === 'kimi') || driver.kind === 'opencode' || driver.kind === 'codex' || driver.kind === 'dsh' || driver.kind === 'gemini' || driver.kind === 'acp') && hasCatalog(driver) && profileId !== undefined) {
      const modes = hasModes(driver) ? driver.supportedModes() : Promise.resolve(undefined);
      Promise.all([driver.supportedModels(), modes]).then(
        ([list, m]) => { if (list.length > 0) this.deps.accountSignals?.models(profileId, list.map(toModelInfo), 'acp', m); },
        (err: unknown) => this.deps.log('cursor model list capture failed', err),
      );
      return;
    }
    if (!isClaude(driver)) return;
    driver.supportedModels().then(
      (list) => {
        const infos = list.map(toModelInfo);
        if (profileId !== undefined) this.deps.accountSignals?.models(profileId, infos, 'cli');
        // IDX-78: the shared cold-start cache is the default account's; another account's list stays with it.
        if (profileId === undefined || profileId === this.deps.profiles.defaultFor('claude')) this.modelCache.write(infos);
      },
      (err: unknown) => this.deps.log('model list capture failed', err),
    );
    driver.supportedCommands().then(
      (list) => this.commandCache.write(projectId, toSlashCommands(list)),
      (err: unknown) => this.deps.log('command list capture failed', err),
    );
  }

  async setMode(id: string, mode: PermissionMode, phoneName?: string): Promise<Session> {
    const before = this.get(id).permissionMode;
    await (await this.settingsDriver(id))?.setMode(mode);
    if (mode === 'bypass' && before !== 'bypass') this.noteBypassFromPhone(id, phoneName);
    this.rememberLastUsed(this.get(id).kind, { mode });
    return this.update(id, { permissionMode: mode });
  }

  /**
   * Brings a session's driver back. No-op when it is live and healthy. A dead (status `error`) or
   * paused driver is resumed on the same instance. A session that was never prompted has no
   * transcript yet, so it is started fresh. Failure never throws: the session shows
   * "Resume failed" (status `error`) instead of silently becoming something else.
   */
  /**
   * IDX-68 "Continue with another account…": the user moves this chat to another account of the same CLI (never
   * automatic, never a silent fallback). A metered target needs a confirm for the project. The running driver stops;
   * the chat resumes on the new account (its transcript is shared into IDX-made account folders).
   */
  async setAccount(id: string, profileId: string, meteredConsent?: boolean): Promise<Session> {
    const session = this.get(id);
    // IDX-1652: a Claude chat held by its own terminal can move to another Claude account (below); a chat held by another CLI's terminal cannot.
    const inTerminal = session.handoff !== undefined && session.kind === 'claude';
    if (session.handoff && !inTerminal) throw conflict(CHAT_SYNC.lockedMessage); // IDX-77: before anything changes
    const target = this.deps.profiles.get(profileId);
    if (session.kind === 'acp' || target.provider === 'acp') {
      const current = this.deps.profiles.get(session.profileId);
      const a = current.config?.acpAgentId;
      const b = target.config?.acpAgentId;
      if (target.provider !== 'acp' || session.kind !== 'acp' || !a || a !== b) throw conflict(ACP_COPY.otherAgent);
    } else if (session.kind === 'shell' || target.provider !== session.kind) throw conflict(`${target.label} is not a ${session.kind === 'gemini' ? 'Gemini' : session.kind === 'grok' ? 'Grok' : 'Claude'} account`);
    // IDX-275: an Antigravity conversation lives in its account's own folder, and IDX never moves or rotates it.
    const agentOf = (p: { kind?: AccountKindId | undefined; provider: string }): string => (p.kind ? ACCOUNT_KIND_INFO[p.kind].agent : p.provider);
    if (session.profileId !== profileId && (agentOf(this.deps.profiles.get(session.profileId)) === 'antigravity' || agentOf(target) === 'antigravity')) {
      throw conflict('An Antigravity chat stays on its account. Start a new chat to use another. ' + ANTIGRAVITY.copy.noRotation);
    }
    this.deps.profiles.requireConsent(profileId, session.projectId, meteredConsent);
    if (session.profileId === profileId) return session;
    if (inTerminal) return this.setTerminalAccount(session, profileId);
    // Ticket 1647: the account changes FIRST, so a start that begins from now on uses the new sign-in. A start already running
    // was resolved for the old account: wait for it, then stop that CLI. (Before, the account changed after the stop, so a
    // start or resume racing in that gap launched the old account's CLI and the resume below joined it.)
    // Queued for the old account's CLI, which is about to stop: the new one never hears of it, so it goes back now (paused, at a limit).
    this.returnQueued(id, this.atPlanLimit(id) ? SENDING.returned.exited : SENDING.returned.stopped);
    this.live.get(id)?.driver.takeQueued?.();
    this.noteMove(id, profileId);
    this.update(id, { profileId });
    await Promise.allSettled([this.launching.get(id), this.resuming.get(id)]);
    await this.stop(id);
    this.noteMove(id, profileId); // ticket 1865: again, so a last row the old account's CLI wrote while stopping is not taken as the answer
    return this.resume(id); // ticket 187: the switch line is written once, with the next message (net change)
  }

  /** ticket 1865: the person's own move, kept until the new account has answered a turn (the usage rows alone miss an unfinished first turn). */
  private noteMove(id: string, profileId: string): void {
    this.store.ledgerSet(`${ACCOUNT_MOVE_KEY}${id}`, JSON.stringify({ profileId, after: this.store.lastMessageRow(id) }));
  }

  /** True when this chat may continue under its account's sign-in: the person moved it there. IDX never moves a chat's sign-in by itself. */
  private movedByPerson(session: Session): boolean {
    if (this.store.repliedUnderOtherAccount(session.id, session.profileId)) return true;
    const raw = this.store.ledgerGet(`${ACCOUNT_MOVE_KEY}${session.id}`);
    if (raw === undefined) return false;
    try {
      const move = JSON.parse(raw) as { profileId?: unknown; after?: unknown };
      return move.profileId === session.profileId && typeof move.after === 'number' && !this.store.repliedAfter(session.id, move.after);
    } catch { return false; }
  }

  private async terminalMayContinue(session: Session): Promise<boolean> {
    const cli = this.deps.claudeCli;
    if (!cli?.versionOf || !this.movedByPerson(session)) return false;
    try { return cliHasAccountSwitch(cli.versionOf(await cli.ensure())); } catch { return false; }
  }

  /** ticket 1865: this turn produced something: it was not refused, whatever a later error says. */
  private noteTurnRan(sessionId: string): void {
    if (this.lastPrompt.delete(sessionId)) this.store.ledgerSet(`${SIGN_IN_UNSENT_KEY}${sessionId}`, undefined);
  }

  /** ticket 1865: the CLI refused this chat's sign-in: remember which message it did not take, so it can be sent once. */
  private noteSignInRefused(sessionId: string, message: string | undefined): void {
    if (!message || !SIGN_IN_SWITCH.refused.test(message)) return;
    const prompt = this.lastPrompt.get(sessionId);
    if (prompt !== undefined) this.store.ledgerSet(`${SIGN_IN_UNSENT_KEY}${sessionId}`, prompt);
  }

  /**
   * ticket 1865: "Continue on this sign-in" (the person's click after the CLI's refusal). The chat resumes once with the account-switch
   * permission and the message the CLI did not take is sent once. `resent` false = the host held no such message (the window may).
   */
  continueOnSignIn(id: string): Promise<{ session: Session; resent: boolean }> {
    const running = this.signingOn.get(id);
    if (running) return running.then((r) => ({ ...r, resent: false }));
    const p = this.continueOnSignInOnce(id).finally(() => this.signingOn.delete(id));
    this.signingOn.set(id, p);
    return p;
  }

  private async continueOnSignInOnce(id: string): Promise<{ session: Session; resent: boolean }> {
    const session = this.get(id);
    if (session.kind !== 'claude' || session.status !== 'error' || !SIGN_IN_SWITCH.refused.test(session.lastError ?? '')) {
      throw conflict('This chat is not waiting on a sign-in');
    }
    await this.stop(id);
    // The click allows ONE launch. It is not a move of the chat, so nothing is stored.
    this.allowOnce.add(id);
    let resumed: Session;
    try { resumed = await this.resume(id); } finally { this.allowOnce.delete(id); }
    const unsent = this.store.ledgerGet(`${SIGN_IN_UNSENT_KEY}${id}`);
    if (unsent === undefined || this.needsLaunch(id)) return { session: resumed, resent: false };
    const rows = this.store.listMessages(id, { limit: 50 });
    const at = rows.findIndex((m) => m.id === unsent);
    const prompt = at < 0 || rows.slice(at + 1).some(turnRan) ? undefined : rows[at];
    this.store.ledgerSet(`${SIGN_IN_UNSENT_KEY}${id}`, undefined); // consumed before the send: never twice
    if (!prompt) return { session: resumed, resent: false };
    const text = prompt.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
    const images = prompt.parts.flatMap((p) => (p.type === 'image' ? [p.path] : []));
    this.personNext.add(id);
    await this.send(id, { text, ...(images.length > 0 ? { images } : {}) });
    return { session: this.get(id), resent: true };
  }

  /**
   * IDX-1652: a Claude terminal chat continues on another Claude account. Never while a turn runs or the CLI waits on the person. The
   * conversation file is copied (never moved) into the new account's folder when it is not there, the chat's account is set, and the tab's
   * shell is replaced under the new account's env (that ends the old CLI) and `claude --resume <same id>` is typed again.
   */
  private async setTerminalAccount(session: Session, profileId: string): Promise<Session> {
    const id = session.id;
    if (session.status === 'working' || session.status === 'needs_you') throw conflict(CHAT_TERMINAL.accountSwitch.busy);
    const tid = session.handoff?.terminalId;
    if (!tid || !this.terminals?.relaunch || !this.terminals.has(tid)) throw conflict(CHAT_TERMINAL.accountSwitch.noTerminal);
    const cwd = this.cwdFor(session);
    if (session.providerSessionId && !isPlainSessionId(session.providerSessionId)) {
      this.deps.log(`session ${id}: account switch refused: the conversation id is not a plain id`);
      throw conflict(CHAT_TERMINAL.accountSwitch.badId);
    }
    if (session.providerSessionId) {
      const dirs = await this.claudeConfigDirs(session);
      const from = findTranscriptDir(dirs, cwd, session.providerSessionId);
      let to: string | undefined;
      try {
        const r = await this.deps.profiles.resolveLaunch(profileId);
        to = r.env.CLAUDE_CONFIG_DIR ?? (r.unset.includes('CLAUDE_CONFIG_DIR') ? undefined : process.env.CLAUDE_CONFIG_DIR);
      } catch { /* a locked secret store: the default folder below */ }
      to ||= join(this.deps.home ?? homedir(), KEEP_STORES.claudeDefaultConfigDir);
      if (from && from !== to) {
        const dest = transcriptFilePath(to, cwd, session.providerSessionId);
        if (!isInsideDir(to, dest)) {
          this.deps.log(`session ${id}: account switch refused: the copy would land outside the account folder`);
          throw conflict(CHAT_TERMINAL.accountSwitch.badId);
        }
        if (!existsSync(dest)) {
          mkdirSync(dirname(dest), { recursive: true });
          copyFileSync(transcriptFilePath(from, cwd, session.providerSessionId), dest);
        }
      }
    }
    this.noteMove(id, profileId);
    this.update(id, { profileId });
    this.terminalReady.delete(id);
    this.deps.log(`session ${id}: terminal ${tid} continues on another account`);
    await this.terminals.relaunch(tid);
    return this.get(id);
  }

  /**
   * `restart` (IDX-713, the person's Retry): when the chat is on its failed-start screen and an attempt is already running, that attempt
   * is ended and a fresh one starts, so Retry is never swallowed by a start that began before the person fixed anything. Anything else
   * (a send, the eager resume) joins the attempt that is running.
   */
  resume(id: string, opts: { quietIfCliMissing?: boolean; restart?: boolean; /** ticket 1921: nobody asked (eager resume): an error stays on screen. */ automatic?: boolean } = {}): Promise<Session> {
    // Ticket 1916: opening a chat never brings a removed copy back; a send, `!`, a terminal or the person's Retry does.
    if (opts.restart !== true && this.deps.copyRemoved?.(id)) return Promise.resolve(this.get(id));
    const restart = opts.restart === true && this.launching.has(id) && this.store.getSession(id)?.status === 'error';
    const inFlight = this.resuming.get(id);
    if (inFlight && !restart) return inFlight;
    const p = (restart ? this.endRunningAttempt(id, inFlight).then(() => this.resumeOnce(id, opts)) : this.resumeOnce(id, opts))
      .finally(() => { if (this.resuming.get(id) === p) this.resuming.delete(id); });
    this.resuming.set(id, p);
    return p;
  }

  /** ticket 2009: the chat's running Claude CLI was started with another summarise point than the one chosen now. */
  private summarisePointDue(id: string): boolean {
    const s = this.get(id);
    const entry = this.live.get(id);
    return s.kind === 'claude' && !!entry && !this.needsLaunch(id) && entry.compactWindow !== s.chatOptions?.autoCompactWindow;
  }

  /**
   * ticket 2009: stop and resume as ONE resume in flight, set before the old CLI is waited for. A second send in that wait joins it (and goes
   * after the first), instead of finding nothing live and starting, or writing to, a CLI of its own.
   */
  private restartForSummarisePoint(id: string): Promise<Session> {
    // A chat that must first ask which conversation to go on with is left stopped: the send below asks.
    const p: Promise<Session> = this.quietStop(id, 'summarise point changed').then(async () => (await this.asksFirst(this.get(id)) ? this.get(id) : this.resumeOnce(id, {})))
      .finally(() => { if (this.resuming.get(id) === p) this.resuming.delete(id); });
    this.resuming.set(id, p);
    return p;
  }

  /** IDX-713: ends the start that is running for a chat (its CLI stops; the failure it would have shown is not shown) and waits for it to finish. */
  private async endRunningAttempt(id: string, waiting: Promise<Session> | undefined): Promise<void> {
    const running = this.launching.get(id);
    await this.quietStop(id, 'Retry');
    await running?.catch(() => undefined);
    await waiting?.catch(() => undefined); // a resume that was waiting on it has finished with its failure
  }

  private async resumeOnce(id: string, opts: { quietIfCliMissing?: boolean; automatic?: boolean }): Promise<Session> {
    const session = this.get(id);
    if (session.archived) throw conflict('Session is archived');
    // IDX-77: a chat held by a terminal is not started by IDX (eager resume skips it quietly; anything else says why).
    if (session.handoff) {
      if (opts.quietIfCliMissing) return session;
      throw conflict(CHAT_SYNC.lockedMessage);
    }
    // IDX-713: a start is already running (create's, or another Retry): wait for that one; a second CLI is never spawned beside it.
    const running = this.launching.get(id);
    if (running) {
      await running.catch(() => undefined);
      await Promise.resolve(); // the starter's own failure handling (status, message) runs first
      return this.get(id);
    }
    if (!this.needsLaunch(id)) return session;
    const hadPending = this.expirePendingPermissions(id);
    await this.syncFromStore(id);
    // IDX-275: an Antigravity chat never has messages here (IDX does not read the terminal): its captured conversation id is enough.
    const from: LaunchFrom = session.providerSessionId && (this.store.hasUserMessage(id) || this.store.getTranscriptMark(id) !== undefined || this.isAntigravity(session)
      || await this.hasSavedConversation(session))
      && !(await this.clearedUnused(session))
      ? { kind: 'resume', providerSessionId: session.providerSessionId, fork: false }
      : { kind: 'start' };
    // DeepSeek Harness cannot reopen a chat: with its process gone it starts a new one, and the chat says so. A process still running
    // (the last turn failed) is kept, context and all.
    const fresh = from.kind === 'resume' && session.kind === 'dsh' && this.live.get(id)?.driver.running !== true;
    if (fresh && opts.quietIfCliMissing) return session; // no eager start: a send makes it
    try {
      if (await this.clearedUnused(session)) {
        this.store.setTranscriptMark(id, undefined);
        this.store.ledgerSet(`${TERMINAL_CLEARED_KEY}${id}`, undefined);
        this.store.ledgerSet(`${TERMINAL_ASK_KEY}${id}`, '1');
        this.terminalNote(id, `cleared-${session.providerSessionId}`, TERMINAL_CONVERSATION.copy.clearedTitle, TERMINAL_CONVERSATION.copy.clearedDetail);
      } else await this.checkTerminalStart(session);
      await this.launch(session, fresh ? { kind: 'start' } : from);
      if (fresh) this.unbriefed.add(id); // the new conversation knows nothing of this chat: it gets the setup again
      if (fresh) this.addRow(id, { id: randomUUID(), sessionId: id, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', title: ACP_TURN.copy.startsFresh(AGENT_CHOICE_LABEL.dsh), tone: 'warning' }] });
      this.deps.afterLaunch?.(this.get(id));
    } catch (err) {
      // Host start with no Claude Code: the session never ran, so it is not an error to flag on every row (IDX-46).
      if (opts.quietIfCliMissing && isClaudeNotFound(err)) return this.apply(id, { type: 'launchSkipped', why: 'noClaude' }).session;
      // IDX-38: eager resume of a Gemini chat that cannot start (no CLI, not signed in) stays quiet too; a send says why.
      if (opts.quietIfCliMissing && (isGeminiNotFound(err) || isGrokNotFound(err) || session.kind === 'gemini' || session.kind === 'grok')) {
        this.deps.log(`eager resume of gemini chat ${id} skipped: ${errorMessage(err)}`);
        return this.apply(id, { type: 'launchSkipped', why: 'otherCli' }).session;
      }
      // A never-prompted session is started, not resumed: say so (IDX-46).
      return this.apply(id, { type: 'launchFailed', error: launchError(from.kind === 'start' ? 'Start' : 'Resume', err) }).session;
    }
    const entry = this.live.get(id);
    if (entry) { entry.paused = false; this.emitLive(id); }
    if (opts.automatic && session.status === 'error') return this.get(id);
    return this.apply(id, { type: 'chatResumed', was: session.status, hadPending }).session;
  }

  /**
   * One-writer rule (spec §6): pauses the chat driver so a terminal can `claude --resume` the same
   * provider session. A session with no live driver is already safe to hand off. The driver's
   * `paused` event marks the entry paused; `resume()` later brings the chat back on the same instance.
   */
  pauseForHandoff(id: string, terminalId?: string): Promise<HandoffTarget> {
    const prev = this.handoffChain.get(id) ?? Promise.resolve();
    const p = prev.catch(() => undefined).then(() => this.pauseForHandoffLocked(id, terminalId));
    const tail = p.catch(() => undefined).finally(() => { if (this.handoffChain.get(id) === tail) this.handoffChain.delete(id); });
    this.handoffChain.set(id, tail);
    return p;
  }

  private async pauseForHandoffLocked(id: string, terminalId?: string): Promise<HandoffTarget> {
    // IDX-1668: a resume still starting the chat's CLI (Back to chat a moment ago) is finished first. Its entry still read "paused", so the
    // terminal was handed the conversation while the chat's own CLI came up beside it (two writers), and the two disagreed afterwards.
    const starting = this.launching.get(id) ?? this.resuming.get(id);
    if (starting) await starting.then(() => undefined, () => undefined);
    const held = this.get(id).handoff;
    // One terminal per chat: a second tab on a chat another live tab holds would be a second writer.
    if (held?.terminalId && held.terminalId !== terminalId && this.terminals?.has(held.terminalId)) {
      throw conflict('This chat is already open in another terminal tab');
    }
    // ticket 1932: what IDX holds must not go out by itself after the terminal work (before the stop: its idle would send it).
    if (!held) this.returnHeld(id, SENDING.returned.terminal);
    const target = await this.pauseForHandoffOnce(id);
    // A turn IDX was running when the terminal took over: its rows in the store are IDX's own, not the terminal's.
    if (this.sentSinceMark.has(id)) await this.recordMark(id);
    // IDX-77: catch up first (anything written outside since IDX's last turn), so the read-back after the terminal
    // starts from exactly what the chat shows now; then lock the chat until Return to chat.
    await this.syncFromStore(id);
    this.claudeSent.delete(id); // ticket 1932: from here the words come from the terminal
    // No store state known yet (nothing on disk, or a chat from before IDX-77): an empty baseline, so whatever the
    // terminal writes is read back instead of becoming the first sighting.
    if ((this.get(id).kind === 'gemini' || this.get(id).kind === 'grok') && this.store.getTranscriptMark(id) === undefined) {
      this.store.setTranscriptMark(id, { lastModified: 0, fileSize: 0, leaf: null, rows: 0, ids: [] });
    }
    if (!this.get(id).handoff) this.terminalWorked.delete(id);
    const prior = this.get(id).handoff;
    this.store.setHandoff(id, { since: prior?.since ?? this.deps.now(), ...(terminalId ? { terminalId } : {}) });
    if (!prior) this.store.ledgerSet(`${TERMINAL_STAY_KEY}${id}`, JSON.stringify({ since: this.get(id).handoff!.since }));
    this.update(id, {});
    this.startFollow(id);
    this.deps.log(`session ${id}: continuing in terminal${terminalId ? ` ${terminalId}` : ''}`);
    const cur = this.get(id);
    const mode = cur.permissionMode;
    const withMode = mode ? { ...target, permissionMode: mode } : target;
    if (cur.kind !== 'claude') return withMode;
    const allow = !target.fresh && (await this.terminalMayContinue(cur)) ? { allowAccountSwitch: true } : {};
    if (target.fresh) return { ...withMode, ...(cur.model ? { model: cur.model } : {}), ...(cur.chatOptions?.effort ? { effort: cur.chatOptions.effort } : {}) };
    // ticket 1661 / IDX-1665: a resumed terminal starts on the model IDX moved the chat to ("Continue on <model>", the chip), because
    // `claude --resume` alone opens on the CLI's own default, which can be the capped model. When IDX changed nothing, the stored model
    // may be stale (the person used /model inside the terminal): pass no flag and the conversation keeps the model it last ran on.
    // An alias ("default", "auto") means "the CLI picks": no flag.
    const m = cur.model;
    const changed = this.modelChangedInIdx.delete(id);
    return { ...withMode, ...allow, ...(changed && m && !isAgentDefault(m) ? { model: m } : {}) };
  }

  /** IDX-422: Continue on a chat marked "Interrupted by restart" (the note is sent once; see RestartService). */
  continueAfterRestart(id: string): Promise<{ sent: boolean; typed?: 'now' | 'later' | 'no' }> {
    this.get(id);
    return this.restart.continue(id);
  }

  /** IDX-1765: the main chats the last restart cut off and what happened to each. */
  restartCutOff(): ReturnType<RestartService['cutOff']> { return this.restart.cutOff(); }

  /** ticket 1926: what a restart now would do: each working chat, and every command in a terminal tab or behind `!` (it ends). */
  async restartPreview(): Promise<{ chats: ReturnType<RestartService['preview']>; commands: Array<{ id: string; command: string; projectId: string }> }> {
    const held = new Set(this.store.listSessions({ includeArchived: false }).flatMap((s) => (s.handoff?.terminalId ? [s.handoff.terminalId] : [])));
    const tabs = await this.terminals?.runningCommands?.(held) ?? [];
    const shell = this.shellRuns.commands().flatMap((c) => {
      const s = this.store.getSession(c.sessionId);
      return s ? [{ id: c.id, command: c.command, projectId: s.projectId }] : [];
    });
    return { chats: this.restart.preview(), commands: [...tabs, ...shell].map((c) => ({ ...c, command: c.command.slice(0, RESTART_RESUME.cutTasks.nameChars) })) };
  }

  /** IDX-1765: remove one row (or all) from that list. */
  dismissRestartCutOff(sessionId?: string): void { this.restart.dismissCutOff(sessionId); }

  /** IDX-422: drop the mark without sending anything. */
  /**
   * ticket 1921: the person pressed Dismiss on the chat's Needs you row. A chat held after a restart stops asking (its Continue stays), and
   * a dismissed error owes no "finished" notice.
   */
  dismissed(id: string): void {
    this.passing.drop(id); // IDX-1899: the person dealt with the error
    const s = this.store.getSession(id);
    if (!s) return;
    if (s.status === 'error') this.deps.finish?.forget(id);
    if (s.restartInterrupt?.held === undefined || s.restartInterrupt.seen) return;
    if (this.store.setRestartInterrupt(id, { ...s.restartInterrupt, seen: true })) this.emit(id, { type: 'session', session: this.get(id) });
  }

  dismissRestart(id: string): void {
    this.get(id);
    this.restart.dismiss(id);
  }

  /** IDX-422: the run-state snapshot, taken before a quit / restart-to-update. Returns how many chats were marked. */
  snapshotRunState(): number {
    return this.restart.snapshot({ fromTranscript: false });
  }

  /** IDX-77: Return to chat closes the terminal that holds a chat; wired by the host once terminals exist. */
  setHandoffTerminals(t: HandoffTerminals): void {
    this.terminals = t;
    // A relaunch while chats were handed off: they stay locked, and the chat view keeps following their terminal store.
    for (const s of this.store.listSessions({ includeArchived: true })) {
      if (!s.handoff) continue;
      // Held by a terminal since before stays were recorded: taken as used.
      if (!this.terminalStay(s.id)) { this.store.ledgerSet(`${TERMINAL_STAY_KEY}${s.id}`, JSON.stringify({ since: s.handoff.since })); this.store.ledgerSet(`${TERMINAL_SUBMITTED_KEY}${s.id}`, '1'); }
      this.startFollow(s.id);
    }
  }

  /**
   * IDX-77: the end of a terminal handoff (Return to chat, or that terminal tab closed/exited). The lock clears, the
   * terminal (if still running) is closed so it stops writing, the turns it added are read back from the agent's own
   * store behind an "Updated from terminal" marker, and the chat's CLI restarts from that latest state.
   */
  returnToChat(id: string, opts: { terminalClosed?: boolean; noResume?: boolean } = {}): Promise<Session> {
    const running = this.returning.get(id);
    if (running) return running;
    const p = this.returnToChatOnce(id, opts).finally(() => this.returning.delete(id));
    this.returning.set(id, p);
    return p;
  }

  private async returnToChatOnce(id: string, opts: { terminalClosed?: boolean; noResume?: boolean }): Promise<Session> {
    // IDX-1668: a pause still in progress (driver.pause() waits for the interrupt and the turn end) is finished first. Returning before it
    // ended read "no handoff", did nothing, and then the pause locked the chat to a terminal that was already gone.
    const pausing = this.handoffChain.get(id);
    if (pausing) await pausing.catch(() => undefined);
    // Ticket 1977: before the tab closes, ask the CLI in it which conversation it has open (its hook may never have arrived).
    const tab = this.get(id).handoff?.terminalId;
    if (tab && this.get(id).kind === 'claude') await this.followTabConversation(id, opts.terminalClosed ? undefined : tab);
    const session = this.get(id);
    const h = session.handoff;
    const screen = h?.terminalId ? (this.terminals?.text?.(h.terminalId) ?? '') : '';
    if (h) {
      this.stopFollow(id);
      // Unlocked at once (no await before it): the tab is gone or about to be; the read-back follows.
      this.store.setHandoff(id, undefined);
      this.update(id, {});
      if (h.terminalId && !opts.terminalClosed) {
        try { this.terminals?.close(h.terminalId); } catch (err) { this.deps.log(`closing terminal ${h.terminalId} failed`, err); }
      }
      // IDX-1662: phone messages still waiting for the terminal never reached it; they pause in the chat with the reason.
      for (const e of this.store.outboxQueued(id, 'host')) {
        if (e.reason !== CHAT_SYNC.phoneTerminal.queueMark || !this.store.outboxReturn(e.id, CHAT_SYNC.phoneTerminal.notReturned)) continue;
        this.giveBack(id, e.id);
      }
      this.terminalTypedAt.delete(id);
      this.terminalReady.delete(id);
      const timer = this.terminalTimers.get(id);
      if (timer) { clearTimeout(timer); this.terminalTimers.delete(id); }
      this.deps.log(`session ${id}: back from terminal`);
      // ticket 476: a Grok terminal that never stored its conversation leaves an id Grok cannot load: the chat starts fresh instead.
      if (session.kind === 'grok' && session.providerSessionId && !this.store.hasUserMessage(id) && !grokSessionExists(session.providerSessionId)) this.update(id, { providerSessionId: undefined });
    }
    // After the terminal is closed: whatever it flushed on exit (same handoff marker).
    await this.syncFromStore(id, h ? { markerKey: `handoff-${h.since}` } : {});
    if (h) await this.endTerminalAgents(id);
    // IDX-468: Grok / Cursor keep their history in their own store (not read back): one marker says the terminal's turns are not shown.
    // IDX-488: Grok's store is read back above; only a Grok chat whose session folder cannot be found says so, like Cursor (undocumented store).
    if (h && this.terminalWorked.delete(id) && (session.kind === 'cursor' || session.kind === 'kimi' || session.kind === 'opencode' || session.kind === 'codex' || (session.kind === 'grok' && !(await this.grokStoreFile(session))))) {
      this.showSynced(id, [], { count: 0, note: CHAT_SYNC.unseenNote(CHAT_TERMINAL.name[session.kind]!), key: `handoff-${h.since}`, now: this.deps.now() });
    }
    if (h && session.kind === 'claude') {
      await this.endClearedMark(this.get(id));
      await this.warnOtherConversation(id, h.since);
      if (opts.terminalClosed) await this.warnUnseenTab(id, h.since);
    }
    this.followed.delete(id);
    // IDX-561: the terminal's "working" (read from its output) ends with its tab; nothing runs a turn for the chat until the next send.
    if (h) this.apply(id, { type: 'terminalClosed' });
    // IDX-178: after the terminal's "working" is cleared, so a bypass question still on screen can set needs you.
    if (h) await this.adoptTerminalMode(id, screen);
    const after = this.get(id);
    if (after.archived || !h) return after;
    const entry = this.live.get(id);
    // A CLI still running from before the handoff holds the old history: restart it from the store.
    if (entry && !entry.paused) await this.stop(id);
    if (opts.noResume || !eagerResumable(after) || !(this.store.hasUserMessage(id) || this.store.getTranscriptMark(id) !== undefined)) return after;
    return this.resume(id, { quietIfCliMissing: true });
  }

  private terminalStay(id: string): TerminalStay | undefined {
    const raw = this.store.ledgerGet(`${TERMINAL_STAY_KEY}${id}`);
    return raw === undefined ? undefined : JSON.parse(raw) as TerminalStay;
  }

  private noteStay(id: string, add: Partial<TerminalStay>): void {
    const stay = this.terminalStay(id);
    if (stay && Object.entries(add).every(([k, v]) => stay[k as keyof TerminalStay] === v)) return;
    this.store.ledgerSet(`${TERMINAL_STAY_KEY}${id}`, JSON.stringify({ since: this.deps.now(), ...stay, ...add }));
  }

  /** Return was pressed in the chat's tab (no polling): ask the CLI there which conversation it has open, and keep the answer. */
  private async noteTabConversation(id: string, terminalId: string): Promise<void> {
    if (this.noting.has(id)) return;
    this.noting.add(id);
    try {
      const pid = this.terminals?.shellPid?.(terminalId);
      const session = this.get(id);
      if (pid === undefined || session.kind !== 'claude') return;
      const open = await tabConversation(await this.claudeConfigDirs(session), this.cwdFor(session), pid);
      if (open && this.store.getSession(id)?.handoff) this.noteStay(id, { open });
    } catch (err) { this.deps.log(`session ${id}: noting the terminal's conversation failed`, err); } finally { this.noting.delete(id); }
  }

  /** A prompt was submitted in the chat's terminal (the CLI said so; a Return alone is not one). */
  private noteSubmitted(id: string): void {
    if (this.terminalStay(id)?.submitted) return;
    this.noteStay(id, { submitted: true });
    this.store.ledgerSet(`${TERMINAL_SUBMITTED_KEY}${id}`, '1');
  }

  /**
   * A prompt was sent from a terminal of this chat. A chat from before stays were recorded: what the database kept of one (it still holds
   * its terminal, turns were read back from one, or an agent worked in a chat that was never sent a message here).
   */
  private usedTerminal(session: Session): boolean {
    const { id } = session;
    if (this.store.ledgerGet(`${TERMINAL_SUBMITTED_KEY}${id}`) !== undefined) return true;
    if (this.terminalStay(id)) return false;
    const has = (sql: string): boolean => this.deps.db.prepare(sql).get(id) !== undefined;
    return has("SELECT 1 FROM messages WHERE session_id = ? AND id LIKE 'synced:handoff-%' LIMIT 1")
      || (!this.store.hasUserMessage(id) && has("SELECT 1 FROM time_spans WHERE session_id = ? AND kind = 'agent' LIMIT 1"));
  }

  /** Ticket 1977: the agent's own store holds a conversation under the chat's id, whatever this app has read of it. */
  private async hasSavedConversation(session: Session): Promise<boolean> {
    const sid = session.providerSessionId;
    if (!sid) return false;
    if (session.kind === 'grok') return grokSessionExists(sid);
    if (session.kind === 'cursor') return cursorChatIds(this.cwdFor(session)).includes(sid);
    if (session.kind !== 'claude' || !isPlainSessionId(sid)) return false;
    const dir = findTranscriptDir(await this.claudeConfigDirs(session), this.cwdFor(session), sid);
    return dir !== undefined && (await transcriptFileState(dir, this.cwdFor(session), sid)) === 'conversation';
  }

  /** A `/clear` in the terminal that nothing was said after: there is no conversation to resume under that id. */
  private async clearedUnused(session: Session): Promise<boolean> {
    await this.endClearedMark(session);
    return session.kind === 'claude' && session.providerSessionId !== undefined && this.store.ledgerGet(`${TERMINAL_CLEARED_KEY}${session.id}`) === session.providerSessionId;
  }

  /** Rule E: the first thing written after a `/clear` ends the mark. */
  private async endClearedMark(session: Session): Promise<void> {
    const key = `${TERMINAL_CLEARED_KEY}${session.id}`;
    if (this.store.ledgerGet(key) === session.providerSessionId && await this.hasSavedConversation(session)) this.store.ledgerSet(key, undefined);
  }

  /** Rule B: what another chat has, has had, or has open in its terminal tab now. */
  private async conversationsOfOthers(id: string): Promise<Set<string>> {
    const out = this.store.conversationsOfOthers(id);
    for (const s of this.store.listSessions({ includeArchived: false })) {
      const pid = s.id !== id && s.kind === 'claude' && s.handoff?.terminalId ? this.terminals?.shellPid?.(s.handoff.terminalId) : undefined;
      const open = pid === undefined ? undefined : await tabConversation(await this.claudeConfigDirs(s), this.cwdFor(s), pid);
      if (open) out.add(open);
    }
    return out;
  }

  /**
   * What the person may pick from, all of it openable by the chat's own account: its own earlier ones, and others begun since the chat was
   * made or written during its last stay in the terminal.
   */
  private async pickable(session: Session): Promise<{ list: TerminalConversation[]; capped: boolean }> {
    const since = this.terminalStay(session.id)?.since;
    const start = session.createdAt - TERMINAL_CONVERSATION.slackMs;
    const own = await this.claudeConfigDir(session);
    const cwd = this.cwdFor(session);
    const others = await this.conversationsOfOthers(session.id);
    const all = await folderConversations([own], cwd, Math.min(start, since ?? start), others);
    const list = all.list.filter((c) => c.startedAt >= start || (since !== undefined && c.lastAt >= since));
    for (const id of this.store.heldConversations(session.id)) {
      if (list.some((c) => c.id === id) || others.has(id) || !isPlainSessionId(id)) continue;
      const head = await readHead(transcriptFilePath(own, cwd, id), true);
      if (head) list.push(head);
    }
    return { list: list.filter((c) => c.id !== session.providerSessionId), capped: all.capped };
  }

  /** Rule D. */
  private async asksFirst(session: Session): Promise<boolean> {
    if (session.kind !== 'claude' || session.archived || session.handoff || !this.usedTerminal(session)) return false;
    if (await this.hasSavedConversation(session) || await this.clearedUnused(session)) return false;
    const { list, capped } = await this.pickable(session);
    if (list.length === 0 && !capped) return false;
    this.store.ledgerSet(`${TERMINAL_ASK_KEY}${session.id}`, '1');
    return true;
  }

  /** Every start of a chat: it asks, or it says that it starts a new one. */
  private async checkTerminalStart(session: Session): Promise<void> {
    if (await this.asksFirst(session)) throw conflict(TERMINAL_CONVERSATION.copy.chooseFirst);
    if (session.kind === 'claude' && this.usedTerminal(session) && !(await this.hasSavedConversation(session))) {
      this.terminalNote(session.id, 'none', TERMINAL_CONVERSATION.copy.noneTitle, TERMINAL_CONVERSATION.copy.noneDetail);
    }
  }

  private terminalNote(id: string, key: string, title: string, detail: string): void {
    const rowId = `notice:terminal-${key}:${id}`;
    if (this.store.hasMessage(rowId)) return;
    this.addRow(id, { id: rowId, sessionId: id, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', tone: 'warning', title, detail }] });
  }

  /** Rule A: the CLI in the chat's tab has another conversation open than the one stored: the chat continues it and reads it in. */
  private async followTabConversation(id: string, terminalId: string | undefined): Promise<void> {
    try {
      const pid = terminalId === undefined ? undefined : this.terminals?.shellPid?.(terminalId);
      const session = this.get(id);
      const live = pid === undefined ? undefined : await tabConversation(await this.claudeConfigDirs(session), this.cwdFor(session), pid);
      // Nothing runs there now (quit, closed, crashed): the one seen last, unless the stored one was written after it.
      const noted = this.terminalStay(id)?.open;
      const real = live ?? (noted && (await this.writtenAt(session, noted)) >= (await this.writtenAt(session, session.providerSessionId)) ? noted : undefined);
      if (!real || real === session.providerSessionId || (await this.conversationsOfOthers(id)).has(real)) return;
      // Nothing typed in it yet: the stored conversation, which may hold the history, stays.
      if (!(await this.hasSavedConversation({ ...session, providerSessionId: real }))) return;
      this.deps.log(`session ${id}: the terminal had another conversation open; following it`);
      this.store.setTranscriptMark(id, { lastModified: 0, fileSize: 0, leaf: null, rows: 0, ids: [] });
      this.update(id, { providerSessionId: real });
    } catch (err) { this.deps.log(`session ${id}: asking the terminal for its conversation failed`, err); }
  }

  /** When a conversation of the chat's folder was last written; 0 = never. */
  private async writtenAt(session: Session, sid: string | undefined): Promise<number> {
    if (!sid || !isPlainSessionId(sid)) return 0;
    const dir = findTranscriptDir(await this.claudeConfigDirs(session), this.cwdFor(session), sid);
    return dir === undefined ? 0 : (await stat(transcriptFilePath(dir, this.cwdFor(session), sid))).mtimeMs;
  }

  /**
   * A closed tab whose CLI was never seen (no hooks, no note caught), Return pressed there, and the chat has no conversation: what was
   * written there meanwhile is pointed to, never taken.
   */
  private async warnUnseenTab(id: string, since: number): Promise<void> {
    try {
      const session = this.get(id);
      const stay = this.terminalStay(id);
      if (!stay?.entered || stay.open || await this.hasSavedConversation(session)) return;
      const others = (await folderConversations(await this.claudeConfigDirs(session), this.cwdFor(session), since - TERMINAL_CONVERSATION.slackMs, await this.conversationsOfOthers(id))).list;
      if (others.length === 0) return;
      this.store.ledgerSet(`${TERMINAL_ASK_KEY}${id}`, '1');
      this.terminalNote(id, `other-${others[0]!.id}`, TERMINAL_CONVERSATION.copy.otherTitle, TERMINAL_CONVERSATION.copy.otherDetail);
    } catch (err) { this.deps.log(`session ${id}: looking for other terminal conversations failed`, err); }
  }

  /** Rule C: a prompt was sent during this stay, the stored conversation was not written in it, and another one was. */
  private async warnOtherConversation(id: string, since: number): Promise<void> {
    try {
      const session = this.get(id);
      if (!this.terminalStay(id)?.submitted || !(await this.hasSavedConversation(session))) return;
      const dirs = await this.claudeConfigDirs(session);
      const sid = session.providerSessionId!;
      const mine = await stat(transcriptFilePath(findTranscriptDir(dirs, this.cwdFor(session), sid)!, this.cwdFor(session), sid));
      if (mine.mtimeMs >= since - TERMINAL_CONVERSATION.slackMs) return;
      const others = (await folderConversations(dirs, this.cwdFor(session), since, await this.conversationsOfOthers(id))).list.filter((c) => c.id !== sid);
      if (others.length === 0) return;
      this.store.ledgerSet(`${TERMINAL_ASK_KEY}${id}`, '1');
      this.terminalNote(id, `other-${others[0]!.id}`, TERMINAL_CONVERSATION.copy.otherTitle, TERMINAL_CONVERSATION.copy.otherDetail);
    } catch (err) { this.deps.log(`session ${id}: looking for other terminal conversations failed`, err); }
  }

  /**
   * The menu entry and its list: when the person was told to look, when the chat would ask, or (a chat already hit) when its conversation
   * began long after the chat did and one from the chat's start belongs to nobody. `current` = the stored one, which can be kept.
   */
  async terminalConversations(id: string): Promise<{ offer: boolean; current?: string; items: Array<{ id: string; startedAt: number; words: string; bytes: number }> }> {
    const none = { offer: false, items: [] };
    const session = this.get(id);
    if (session.kind !== 'claude' || session.handoff || session.archived) return none;
    const { list } = await this.pickable(session);
    const items = list.sort((a, b) => a.startedAt - b.startedAt).map((c) => ({ id: c.id, startedAt: c.startedAt, words: c.words, bytes: c.bytes }));
    const saved = await this.hasSavedConversation(session);
    let offer = this.store.ledgerGet(`${TERMINAL_ASK_KEY}${id}`) !== undefined || (!saved && items.length > 0 && this.usedTerminal(session));
    if (!offer && saved) {
      const near = (at: number): boolean => at <= session.createdAt + TERMINAL_CONVERSATION.coversStartMs;
      const dir = findTranscriptDir(await this.claudeConfigDirs(session), this.cwdFor(session), session.providerSessionId!)!;
      const mine = await readHead(transcriptFilePath(dir, this.cwdFor(session), session.providerSessionId!), true);
      offer = mine !== undefined && !near(mine.startedAt) && items.some((c) => near(c.startedAt) && c.startedAt >= session.createdAt - TERMINAL_CONVERSATION.slackMs);
    }
    return offer ? { offer, items, ...(saved ? { current: session.providerSessionId! } : {}) } : none;
  }

  /** The person's pick: one of the list, the current one (keep), or none (a new one). Messages stay, and what waited is then sent. */
  async useConversation(id: string, providerSessionId?: string): Promise<Session> {
    const session = this.get(id);
    if (session.handoff) throw conflict(CHAT_SYNC.lockedMessage);
    if (session.status === 'working' || session.status === 'needs_you') throw conflict(CHAT_TERMINAL.accountSwitch.busy);
    const keep = providerSessionId !== undefined && providerSessionId === session.providerSessionId;
    if (!keep && providerSessionId !== undefined && !(await this.terminalConversations(id)).items.some((c) => c.id === providerSessionId)) throw conflict(TERMINAL_CONVERSATION.copy.failed);
    if (!keep) await this.stop(id);
    this.forgetTerminalQuestion(id);
    if (providerSessionId === undefined) {
      this.store.setTranscriptMark(id, undefined);
      this.update(id, { providerSessionId: undefined });
    } else if (!keep) {
      this.store.setTranscriptMark(id, { lastModified: 0, fileSize: 0, leaf: null, rows: 0, ids: [] });
      this.update(id, { providerSessionId });
      await this.syncFromStore(id, { markerKey: `repair-${providerSessionId}` });
    }
    await this.sendHeldForChoice(id);
    return this.get(id);
  }

  /** The person has decided which conversation the chat has: nothing about the terminal holds it back any more. */
  private forgetTerminalQuestion(id: string): void {
    for (const key of [TERMINAL_ASK_KEY, TERMINAL_CLEARED_KEY, TERMINAL_SUBMITTED_KEY]) this.store.ledgerSet(`${key}${id}`, undefined);
    this.store.ledgerSet(`${TERMINAL_STAY_KEY}${id}`, JSON.stringify({ since: this.deps.now() }));
  }

  /**
   * IDX-178: the chat takes the mode its terminal ended in. Claude: the last `permission-mode` line. Gemini: the last
   * mode the CLI reported on the screen or in its session file (`modeFromCliSurface`). A bypass question still on
   * screen needs you and does not change the mode. Never throws.
   */
  private async adoptTerminalMode(id: string, screen: string): Promise<void> {
    try {
      const s = this.get(id);
      const surface = modeFromCliSurface(screen);
      if (surface.bypassPrompt) {
        this.apply(id, { type: 'bypassPromptOnScreen' });
        return;
      }
      let mode = s.kind === 'claude' ? null : surface.mode;
      if (s.kind === 'claude' && s.providerSessionId) {
        mode = await transcriptPermissionMode(await this.claudeConfigDir(s), this.cwdFor(s), s.providerSessionId) ?? surface.mode;
      }
      if (s.kind === 'gemini' && mode === null && s.providerSessionId) {
        const { backend, id: uuid } = decodeProviderId(s.providerSessionId);
        if (backend !== 'agy') {
          const file = await findGeminiSessionFile({ home: await this.storeHome(s, false), cwd: this.cwdFor(s), sessionId: uuid });
          if (file) mode = modeFromCliSurface(await readFile(file, 'utf8')).mode;
        }
      }
      if (mode !== null && mode !== (s.permissionMode ?? 'ask')) {
        this.deps.log(`session ${id}: mode ${s.permissionMode ?? 'ask'} -> ${mode} (read back from the terminal)`);
        this.update(id, { permissionMode: mode });
      }
    } catch (err) { this.deps.log(`mode read-back for ${id} failed`, err); }
  }

  /**
   * IDX-116: what Claude Code running in the terminal tab that holds a chat reported through IDX's hooks. Only real
   * prompts (a permission or a question dialog) make the chat need you; a finished turn is "done" (never urgent).
   * Tabs that hold no chat are ignored here. Never throws.
   */
  terminalSignal(terminalId: string, signal: TerminalClaudeSignal): void {
    try {
      const s = this.store.findByHandoffTerminal(terminalId);
      if (!s || s.archived) return;
      // IDX-1669: any report from Claude Code in the tab means it is up: the chat stops saying "Starting" (or the failure it showed).
      if (s.handoff && s.handoff.agent !== 'started') { const { agentWhy: _why, agentLastLine: _line, ...rest } = s.handoff; this.store.setHandoff(s.id, { ...rest, agent: 'started' }); this.update(s.id, {}); }
      switch (signal.kind) {
        case 'session':
          if (signal.source === 'compact') return; // the same CLI, mid-turn: not a fresh prompt
          const moved = s.kind === 'claude' && signal.providerSessionId !== s.providerSessionId;
          // ticket 1932 / 1977: the tab shows another chat's conversation: nothing is typed there until it is back on this one's.
          if (moved && this.store.conversationsOfOthers(s.id).has(signal.providerSessionId)) { this.restart.cliGone(terminalId); this.terminalReady.delete(s.id); return; }
          if (s.kind === 'claude') this.noteStay(s.id, { open: signal.providerSessionId });
          // IDX-422: the CLI in this tab is up: a pending Continue types its note now.
          this.restart.terminalReady(s.id, terminalId);
          // `/clear` (or a fork) in the terminal starts another conversation: the chat follows it, so a later Resume
          // or Return to chat opens what the terminal shows now, never the stale id (Yantra's resume bug).
          // ticket 1932: `/resume` moves the tab to an existing conversation: followed from where it stands now, so its history is not new.
          if (moved) {
            if (signal.source === 'clear' || signal.source === 'fork') {
              this.store.setTranscriptMark(s.id, { lastModified: 0, fileSize: 0, leaf: null, rows: 0, ids: [] });
              this.store.ledgerSet(`${TERMINAL_CLEARED_KEY}${s.id}`, signal.providerSessionId);
              this.update(s.id, { providerSessionId: signal.providerSessionId });
            } else void this.followResumed(s.id, signal.providerSessionId);
          }
          this.terminalReady.add(s.id); void this.deliverToTerminal(s.id); // IDX-1662: SessionStart = a fresh prompt; a phone message held while the CLI started goes now
          return;
        case 'ended': this.cliGone(s.id, terminalId); return;
        case 'working': case 'permission': case 'question': case 'error':
          if (signal.kind === 'working') { this.noteSubmitted(s.id); this.syncSoon(s.id); } // ticket 1986: the words show at once
          this.terminalReady.delete(s.id);
          this.apply(s.id, { type: 'terminalSignal', signal: signal.kind, ...(signal.kind === 'error' ? { message: signal.message } : {}) });
          return;
        case 'done': this.terminalReady.add(s.id); this.lookForFiles(s.id, this.noteTerminalFiles(s.id)); this.apply(s.id, { type: 'terminalSignal', signal: 'done' }); void this.deliverToTerminal(s.id); return;
        // Typing in the tab: the prompt or finished turn there has been seen (an Esc'd prompt sends no later hook).
        case 'seen': this.terminalReady.delete(s.id); this.apply(s.id, { type: 'terminalSignal', signal: 'seen' }); void this.deliverToTerminal(s.id); return;
        // IDX-416: Esc / Ctrl-C ended the turn and Claude Code sends no Stop for that.
        case 'interrupted': this.terminalReady.add(s.id); this.apply(s.id, { type: 'terminalSignal', signal: 'interrupted' }); void this.deliverToTerminal(s.id); return;
      }
    } catch (err) {
      this.deps.log(`terminal signal ${signal.kind} for ${terminalId} failed`, err);
    }
  }

  /** ticket 1932: in line with the chat's read-backs, so no follow tick reads the new conversation against the old mark. */
  private followResumed(id: string, providerSessionId: string): Promise<void> {
    const prev = this.syncChain.get(id) ?? Promise.resolve();
    const p = prev.catch(() => undefined).then(async () => {
      if ((await this.conversationsOfOthers(id)).has(providerSessionId)) return; // rule B
      const session = { ...this.get(id), providerSessionId };
      let mark: Awaited<ReturnType<typeof transcriptMark>>;
      try { mark = await transcriptMark(providerSessionId, { dir: this.cwdFor(session), fns: await this.transcriptFns(session) }); }
      catch (err) { this.deps.log(`session ${id}: reading the resumed conversation failed`, err); }
      this.store.setTranscriptMark(id, mark ?? undefined);
      this.update(id, { providerSessionId });
    }).catch((err: unknown) => this.deps.log(`session ${id}: following the terminal's /resume failed`, err));
    const tail = p.finally(() => { if (this.syncChain.get(id) === tail) this.syncChain.delete(id); });
    this.syncChain.set(id, tail);
    return p;
  }

  /** IDX-1883: the person pressed Return in the terminal tab that holds a chat: that is their message there. */
  terminalPerson(terminalId: string): void {
    const s = this.store.findByHandoffTerminal(terminalId);
    if (!s || s.archived) return;
    this.deps.finish?.owe(s.id);
    this.noteStay(s.id, { entered: true });
    void this.noteTabConversation(s.id, terminalId);
  }

  /** IDX-1883: a person's click that sends the chat work (review comments, a failing check, Continue) owes a notice like a typed message. */
  personAsked(id: string): void { this.deps.finish?.owe(id); }

  /** IDX-1883: the newest reply's words (the agent's own, never a helper's), for the finished notice. */
  lastReply(sessionId: string): string | null {
    return this.store.listMessages(sessionId, { limit: EMAIL.scanMessages }).filter((m) => m.role === 'assistant' && !m.parentToolUseId)
      .map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim()).filter((t) => t !== '').pop() ?? null;
  }

  /**
   * IDX-416: a hook-less CLI (Gemini CLI, Antigravity agy) in the terminal tab that holds a chat: its state is derived from the tab's
   * output (OutputIdle). Claude chats are ignored here (their hooks are exact). Never throws.
   */
  terminalActivity(terminalId: string, kind: 'working' | 'done' | 'seen' | 'needs'): void {
    try {
      const s = this.store.findByHandoffTerminal(terminalId);
      if (!s || s.archived || !hooklessKind(s.kind)) return;
      if (kind === 'working') {
        if (s.kind !== 'gemini') this.terminalWorked.add(s.id); // IDX-468: Grok / Cursor turns made here are not read back: say so on return
        this.apply(s.id, { type: 'terminalOutput', signal: 'working' });
        return;
      }
      // ticket 476: Grok and Cursor terminals whose quiet screen looks like an approval prompt need you; elsewhere that is just a quiet screen.
      const signal = kind === 'needs' && (s.kind === 'grok' || s.kind === 'cursor' || s.kind === 'gemini') ? 'approvalScreen' : kind === 'seen' ? 'seen' : 'quiet';
      this.apply(s.id, { type: 'terminalOutput', signal });
    } catch (err) {
      this.deps.log(`terminal activity ${kind} for ${terminalId} failed`, err);
    }
  }

  /**
   * IDX-1669: the terminal typed Claude Code's launch line into the tab that holds a chat (only where IDX's hooks run). The chat says
   * "Starting" until a hook reports from that tab; after CHAT_TERMINAL.agentStart.startWaitMs with no report it says the start failed.
   * Never throws.
   */
  terminalAgentTyped(terminalId: string): void {
    try {
      const s = this.store.findByHandoffTerminal(terminalId);
      if (!s?.handoff || s.kind !== 'claude') return;
      { const { agentWhy: _w, agentLastLine: _l, ...fresh } = s.handoff; this.store.setHandoff(s.id, { ...fresh, agent: 'starting' }); }
      this.update(s.id, {});
      const since = s.handoff.since;
      const cfg = CHAT_TERMINAL.agentStart;
      const cli = CHAT_TERMINAL.name.claude ?? 'Claude';
      const startedAt = Date.now();
      let lastScreen = this.terminals?.text?.(terminalId) ?? '';
      // IDX-1847: a CLI whose tab is still printing is alive and slow (loading a long conversation), not failed. Wait on in steps while the
      // screen changes, up to maxWaitMs; fail when the tab ended, went quiet or the cap passed, and say which in the failure text.
      const check = (): void => {
        try {
          const now = this.store.getSession(s.id);
          if (!now?.handoff || now.handoff.terminalId !== terminalId || now.handoff.since !== since || now.handoff.agent !== 'starting') return;
          const elapsed = Date.now() - startedAt;
          const seconds = Math.round(elapsed / 1000);
          const t = this.terminals;
          const alive = t?.has(terminalId) ?? false;
          const screen = alive ? (t?.text?.(terminalId) ?? '') : lastScreen;
          const printing = alive && screen !== lastScreen;
          lastScreen = screen;
          if (printing && elapsed < cfg.maxWaitMs) {
            const next = setTimeout(check, cfg.extendMs);
            next.unref?.();
            return;
          }
          const last = lastScreenLine(screen, cfg.quoteChars);
          const why = t === undefined ? cfg.failed(cli, seconds)
            : !alive ? cfg.failedWhy.closed(cli, seconds)
            : printing ? cfg.failedWhy.slow(cli, seconds)
            : last ? cfg.failedWhy.quiet(cli, seconds)
            : cfg.failedWhy.silent(cli, seconds);
          this.deps.log(`session ${s.id}: claude did not report from terminal ${terminalId} within ${elapsed} ms (${alive ? (printing ? 'still printing at the cap' : 'tab quiet') : 'tab not running'})`);
          // IDX-1846: one incident where the failure is decided; the code is the reason class, never the quoted screen line.
          this.deps.incident?.('terminal-start-timeout', t === undefined ? 'silent' : !alive ? 'closed' : printing ? 'slow-cap' : last ? 'quiet' : 'silent', { sessionId: s.id, projectId: s.projectId });
          { const { agentLastLine: _old, ...base } = now.handoff; this.store.setHandoff(s.id, { ...base, agent: 'failed', agentWhy: why, ...(last ? { agentLastLine: last } : {}) }); }
          this.update(s.id, {});
        } catch (err) { this.deps.log(`terminal start check for ${s.id} failed`, err); }
      };
      const t = setTimeout(check, cfg.startWaitMs);
      t.unref?.();
    } catch (err) {
      this.deps.log(`terminal agent typed for ${terminalId} failed`, err);
    }
  }

  /** IDX-77: a terminal tab closed or its CLI exited: the chat it held (if any) comes back. Never throws. */
  terminalEnded(terminalId: string): void {
    const s = this.store.findByHandoffTerminal(terminalId);
    if (!s) return;
    this.restart.terminalEnded(s.id, terminalId);
    void this.returnToChat(s.id, { terminalClosed: true }).catch((err: unknown) => this.deps.log(`return to chat for ${s.id} failed`, err));
  }

  /**
   * IDX-77: a terminal continued from an earlier point (a fork). Keep the chat's own branch instead: a new chat that
   * forks the conversation at the chat branch's newest entry, with the rows shown above the marker.
   */
  async keepChatBranch(id: string, markerId: string): Promise<Session> {
    const source = this.get(id);
    const marker = this.store.getMessage(markerId);
    const part = marker?.sessionId === id ? marker.parts.find((p) => p.type === 'synced') : undefined;
    if (!part || part.type !== 'synced' || !part.fork || !part.chatLeaf || source.kind !== 'claude' || !source.providerSessionId) {
      throw conflict('This chat has no earlier branch to continue');
    }
    return this.forkFrom(source, { at: part.chatLeaf, before: markerId, title: source.title });
  }

  /**
   * IDX-375 "Start this chat over": the CLI has no conversation for this chat (its transcript is missing or holds only
   * start-up lines), so no resume can ever work. Mint a fresh provider session id for the SAME chat (title, project, mode,
   * model, account and the rows IDX already shows stay); the next start, in the chat or in a terminal, begins a new CLI
   * conversation. Earlier CLI history is not carried over because the CLI has none to carry.
   */
  async startOver(id: string): Promise<Session> {
    const session = this.get(id);
    if (session.kind !== 'claude') throw invalid('Start over is for Claude chats');
    if (session.archived) throw conflict('Session is archived');
    const entry = this.live.get(id);
    if (entry && !entry.paused) { this.returnForStop(id); await this.stop(id); }
    const providerSessionId = randomUUID();
    this.deps.log(`start over: chat ${id} gets a new provider session id (old ${session.providerSessionId ?? 'none'} left unused)`);
    this.store.setTranscriptMark(id, undefined);
    this.forgetTerminalQuestion(id);
    this.startedOver.add(providerSessionId);
    return this.update(id, { providerSessionId });
  }

  /**
   * IDX-1608: a coordinator chat starts a NEW provider conversation inside the same chat (id, title, project, mode, model, account and every stored row stay).
   * Same steps as "Start over" (stop the agent, forget the transcript mark) but the provider id is cleared instead of replaced: this chat has said things, so
   * a resume of a made-up id would find nothing; with no id the next message starts the CLI anew and the CLI's own id is stored when it reports it.
   * Claude only: other agents cannot take a fresh conversation this way and are left as they are.
   */
  async startFresh(id: string): Promise<Session> {
    const session = this.get(id);
    if (session.kind !== 'claude') throw invalid('A fresh start is for Claude chats');
    if (session.archived) throw conflict('Session is archived');
    if (session.status === 'working' || session.status === 'needs_you') throw conflict('The chat is still working');
    const entry = this.live.get(id);
    if (entry && !entry.paused) await this.stop(id);
    this.deps.log(`fresh start: chat ${id} begins a new provider conversation (old ${session.providerSessionId ?? 'none'} left in the CLI's own store)`);
    this.store.setTranscriptMark(id, undefined);
    this.forgetTerminalQuestion(id);
    return this.update(id, { providerSessionId: undefined });
  }

  /** IDX-1540: only a Claude terminal chat. A conversation remembered as Code Mode stays so; a new one joins when the switch is on. */
  private async pauseForHandoffOnce(id: string): Promise<HandoffTarget> {
    const t = await this.pauseForHandoffBase(id);
    if (this.get(id).kind !== 'claude') return t;
    const key = CODE_MODE.chatKey(id);
    const row = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    let codeMode = row?.value === 'true';
    if (!codeMode && t.fresh === true && this.deps.labs?.allows(CODE_MODE.labId, { projectId: this.get(id).projectId }) === true) {
      codeMode = true;
      this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, 'true');
    }
    return codeMode ? { ...t, codeMode } : t;
  }

  private async pauseForHandoffBase(id: string): Promise<HandoffTarget> {
    const session = this.get(id);
    await this.copyGate(session); // ticket 1916: the terminal opens in the chat's own copy, brought back if it was removed
    if (session.kind === 'gemini') return this.stopForGeminiTerminal(id);
    if (session.kind === 'grok' || session.kind === 'cursor' || session.kind === 'kimi' || session.kind === 'opencode' || session.kind === 'codex') return this.stopForAcpTerminal(id, session.kind);
    if (session.kind !== 'claude') throw invalid(`Only Claude, Codex, Gemini, Grok, Cursor, Kimi and OpenCode sessions can be opened in a terminal (this one is ${session.kind})`);
    const cwd = this.cwdFor(session);
    const entry = this.live.get(id);
    if (entry && !entry.paused && isClaudeDriver(entry.driver)) {
      const info = await entry.driver.pause();
      entry.paused = true;
      return { providerSessionId: info.providerSessionId, cwd: info.cwd, profileId: session.profileId };
    }
    if (entry && !entry.paused) await this.stop(id);
    const latest = this.get(id);
    // IDX-115: a chat with nothing said yet starts in the terminal under an id IDX picks (`claude --session-id`), so the
    // chat, its terminal tab and a later Resume all know the conversation from the first keystroke.
    if (!latest.providerSessionId) {
      if (this.store.hasUserMessage(id)) throw conflict('Session has no provider session to open in a terminal yet');
      const providerSessionId = randomUUID();
      this.update(id, { providerSessionId });
      return { providerSessionId, cwd, profileId: latest.profileId, fresh: true };
    }
    // Picked by IDX but never written (nothing typed in the terminal yet): `--resume` would find no conversation.
    if (!this.store.hasUserMessage(id) && this.store.getTranscriptMark(id) === undefined) {
      // IDX-375: a transcript file that holds no conversation (the CLI wrote its start-up lines, nothing was typed) makes
      // the id unusable both ways: `--session-id` says "already in use", `--resume` finds nothing. Burn it, mint another.
      const file = await transcriptFileState(await this.claudeConfigDir(latest), cwd, latest.providerSessionId);
      const decision = decideTerminalLaunch(file, file === 'none' ? await this.transcriptExists(latest, cwd) : false);
      if (decision === 'start-new-id') {
        const providerSessionId = randomUUID();
        this.deps.log(`terminal open: transcript of chat ${id} has no conversation; new provider session id (old ${latest.providerSessionId} left unused)`);
        this.update(id, { providerSessionId });
        return { providerSessionId, cwd, profileId: latest.profileId, fresh: true };
      }
      if (decision === 'start-same-id') return { providerSessionId: latest.providerSessionId, cwd, profileId: latest.profileId, fresh: true };
    }
    if (await this.clearedUnused(latest)) return { providerSessionId: latest.providerSessionId, cwd, profileId: latest.profileId, fresh: true };
    if (this.startedOver.delete(latest.providerSessionId) && (await transcriptFileState(await this.claudeConfigDir(latest), cwd, latest.providerSessionId)) === 'none') {
      return { providerSessionId: latest.providerSessionId, cwd, profileId: latest.profileId, fresh: true };
    }
    return { providerSessionId: latest.providerSessionId, cwd, profileId: latest.profileId };
  }

  private async transcriptExists(session: Session, dir: string): Promise<boolean> {
    try {
      return (await (await this.transcriptFns(session)).getSessionInfo(session.providerSessionId!, { dir })) !== undefined;
    } catch {
      return true; // unknown: resume and let the CLI say so, never start a second conversation under the same id
    }
  }

  /**
   * IDX-38 "Open Gemini in terminal": gemini --acp has no pause, so the chat driver stops (one writer) and the terminal
   * runs `gemini --resume <id>` on the same session file; sending from the chat later reloads it (session/load).
   */
  private async stopForGeminiTerminal(id: string): Promise<HandoffTarget> {
    if (this.live.has(id)) await this.stop(id);
    const latest = this.get(id);
    if (!latest.providerSessionId) throw conflict('Session has no provider session to open in a terminal yet');
    // IDX-77: the terminal runs the binary the chat runs (a login shell's PATH may find another install, whose store differs).
    const agy = latest.providerSessionId.startsWith('agy:');
    let cliPath: string | undefined;
    try { cliPath = agy ? await this.deps.geminiCli?.agyPath?.() : await this.deps.geminiCli?.path?.(); } catch { cliPath = undefined; }
    return { providerSessionId: latest.providerSessionId, cwd: this.cwdFor(latest), profileId: latest.profileId, kind: 'gemini', ...(cliPath ? { cliPath } : {}) };
  }

  /**
   * IDX-468 "Open Grok / Cursor in terminal": the chat's ACP process has no pause, so it stops (one writer) and the terminal runs
   * `grok --resume <id>` / `cursor-agent --resume <chat id>` on the same stored conversation. The provider id is the ACP session id
   * (Grok: the dir name under ~/.grok/sessions, measured; Cursor: the chat id = store dir, bundle). A chat nobody has answered yet has
   * no stored conversation, so it cannot be resumed. Sending from the chat later reloads it (Grok session/load, Cursor --resume).
   */
  private async stopForAcpTerminal(id: string, kind: 'grok' | 'cursor' | 'kimi' | 'opencode' | 'codex'): Promise<HandoffTarget> {
    if (this.live.has(id)) await this.stop(id);
    const latest = this.get(id);
    // ticket 476: a chat nobody has said anything in (no turn in the chat, none read back) started as the CLI's own terminal UI.
    const terminalFirst = kind === 'grok' || kind === 'cursor' ? !this.store.hasUserMessage(id) : false;
    if (!latest.providerSessionId && !terminalFirst) throw conflict('Session has no provider session to open in a terminal yet');
    const svc = kind === 'grok' ? this.deps.grokCli : kind === 'cursor' ? this.deps.cursorCli : kind === 'kimi' ? this.deps.kimiCli : kind === 'codex' ? this.deps.codexCli : this.deps.opencodeCli;
    let cliPath: string | undefined;
    try { cliPath = await svc?.path?.(); } catch { cliPath = undefined; }
    const env = kind === 'grok' ? { ...GROK_CLI.privacyEnv, ...(this.deps.settings?.get().grokUseClaudeSetup === true ? {} : GROK_CLI.leanEnv) } : undefined;
    const cwd = this.cwdFor(latest);
    const base = { cwd, profileId: latest.profileId, kind, ...(cliPath ? { cliPath } : {}), ...(env ? { env } : {}) };
    if (!terminalFirst) return { ...base, providerSessionId: latest.providerSessionId! };
    if (kind === 'grok') {
      // Grok names a new conversation with --session-id <uuid>: IDX picks it, so the chat knows it from the first keystroke. Relaunched
      // with --resume once Grok has stored it; a launch that never got as far as storing it starts the same id again.
      const providerSessionId = latest.providerSessionId ?? randomUUID();
      if (!latest.providerSessionId) this.update(id, { providerSessionId });
      // Ticket 499: a fresh Grok TUI starts on the model and effort the chat was set up with (`-m`, `--reasoning-effort`); a reopened one keeps Grok's own stored settings.
      const fresh = !grokSessionExists(providerSessionId);
      return { ...base, providerSessionId, ...(fresh ? { fresh: true, ...(latest.model && !isAgentDefault(latest.model) ? { model: latest.model } : {}), ...(latest.chatOptions?.effort ? { effort: latest.chatOptions.effort } : {}) } : {}) };
    }
    if (latest.providerSessionId) return { ...base, providerSessionId: latest.providerSessionId, cursorModel: await this.freshCursorModel(latest) };
    // Cursor: it picks the chat id itself. Start on an included model, then read the new id from the chats folder's names.
    const cursorModel = await this.freshCursorModel(latest);
    const before = cursorChatIds(cwd);
    void waitForNewCursorChat(cwd, before, { stillWanted: () => this.stillHeld(id) }).then((chatId) => {
      if (this.stillHeld(id) && this.get(id).providerSessionId === undefined) {
        if (chatId) this.update(id, { providerSessionId: chatId });
        else this.showSynced(id, [], { count: 0, note: TERMINAL_START.copy.notResumable, key: `cursor-id-${this.get(id).handoff?.since ?? this.deps.now()}`, now: this.deps.now() });
      }
    }).catch((err: unknown) => this.deps.log(`reading the Cursor chat id for ${id} failed`, err));
    return { ...base, providerSessionId: '', fresh: true, cursorModel };
  }

  private stillHeld(id: string): boolean {
    try { return this.get(id).handoff !== undefined; } catch { return false; }
  }

  /**
   * ticket 476: the model a fresh Cursor terminal runs on. The chat's own pick wins (a billed one was confirmed in the draft, ticket 472);
   * otherwise an included one of the account's remembered list. Never Cursor's router and never a billed model on IDX's own initiative.
   */
  private async freshCursorModel(s: Session): Promise<string> {
    if (s.model && !isRouterModel(s.model)) return s.model;
    let models = await this.deps.accountModels?.(s.profileId).catch(() => []) ?? [];
    // IDX-515: a Cursor account has no remembered list until an ACP chat has run, and a terminal-first chat never runs one.
    // `cursor-agent models` lists it without a session.
    if (models.length === 0) models = await this.deps.cursorModels?.(s.profileId).catch(() => []) ?? [];
    const pick = pickIncludedModel(models);
    if (!pick) {
      // Never a dead end: say what Cursor does list, billed ones marked, so the user can pick one in the model menu.
      throw conflict(models.length === 0
        ? TERMINAL_START.copy.noModelsListed
        : `${TERMINAL_START.copy.noIncludedModel} ${TERMINAL_START.copy.listedLead} ${listModelsInline(models)}.`);
    }
    return pick;
  }

  async fork(id: string): Promise<Session> {
    const source = this.get(id);
    if (!source.providerSessionId || !this.store.hasUserMessage(id)) throw conflict('Session has no provider history to fork yet');
    return this.forkFrom(source, { title: `${source.title} (fork)` });
  }

  // ---- IDX-227: Rewind ----

  private rewindTarget(id: string, messageId: string): { session: Session; message: Message; prompt: string } {
    const session = this.get(id);
    const message = this.store.getMessage(messageId);
    if (!message || message.sessionId !== id || message.role !== 'user') throw invalid('Rewind needs one of this chat\'s own prompts');
    const prompt = message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    return { session, message, prompt };
  }

  /** What Rewind can do at this prompt. Changes nothing (the file restore is a dry run). */
  async rewindPlan(id: string, messageId: string): Promise<RewindPlan> {
    const { session, message, prompt } = this.rewindTarget(id, messageId);
    const base = { messageId, prompt, promptAt: message.ts, retentionDays: REWIND.retentionDays };
    const none = { filesChanged: [] as string[], insertions: 0, deletions: 0 };
    if (session.kind !== 'claude') {
      const reason = session.kind === 'gemini' ? REWIND.copy.geminiUnavailable : session.kind === 'grok' ? REWIND.copy.grokUnavailable : REWIND.copy.cannot(CLI_MARK.names[session.kind as keyof typeof CLI_MARK.names] ?? session.kind);
      return { ...base, provider: session.kind === 'grok' ? 'grok' : 'gemini', code: { available: false, reason, ...none }, conversation: { available: false, reason }, terminalFallback: session.kind === 'gemini', };
    }
    const conversation = session.providerSessionId ? { available: true } : { available: false, reason: REWIND.copy.noConversation };
    const code = await this.rewindCodePlan(session, message);
    return { ...base, provider: 'claude', code, conversation, terminalFallback: false };
  }

  /** ticket 1918: of `files`, those changed outside this chat since the prompt: by hand or a command between its turns, or by another chat. */
  private async changedOutside(session: Session, message: Message, files: readonly string[]): Promise<string[]> {
    const mine = files.map((f) => this.inFolder(session, f));
    const elsewhere = await this.turnSnaps.changedBetweenTurns(this.turnOwner(session), message.id, (promptId) => {
      const prompt = this.store.getMessage(promptId);
      return prompt ? this.writtenByTurn(session, prompt) : new Set<string>();
    });
    const folder = canonical(this.cwdFor(session));
    for (const other of this.list({ includeArchived: true })) {
      if (other.id === session.id || other.projectId !== session.projectId || other.lastEventAt < message.ts || canonical(this.cwdFor(other)) !== folder) continue;
      for (const m of this.store.filesChangedMessages(other.id)) {
        if (m.ts < message.ts) continue;
        for (const p of m.parts) if (p.type === 'files_changed') for (const f of p.files) if (!f.found && p.source !== 'snapshot') elsewhere.add(this.inFolder(other, f.path));
      }
    }
    return mine.filter((f) => elsewhere.has(f));
  }

  private async rewindCodePlan(session: Session, message: Message): Promise<RewindPlan['code']> {
    const none = { filesChanged: [] as string[], insertions: 0, deletions: 0 };
    const off = (reason: string): RewindPlan['code'] => ({ available: false, reason, ...none });
    if (!message.checkpointId) return off(REWIND.copy.noCheckpoint);
    if (session.handoff) return off(REWIND.copy.terminalHeld);
    if (session.archived) return off(REWIND.copy.archived);
    try {
      if (this.needsLaunch(session.id)) await this.resume(session.id);
      const driver = this.requireLive(session.id) as Partial<ClaudeSessionDriver>;
      if (typeof driver.rewindFiles !== 'function') return off(REWIND.copy.noCheckpoint);
      const r = await driver.rewindFiles(message.checkpointId, { dryRun: true });
      if (!r.canRewind) return off(/no file checkpoint/i.test(r.error ?? '') ? REWIND.copy.swept : (r.error ?? REWIND.copy.swept));
      return { available: true, filesChanged: r.filesChanged, insertions: r.insertions, deletions: r.deletions };
    } catch (err) {
      return off(/no file checkpoint/i.test(errorMessage(err)) ? REWIND.copy.swept : errorMessage(err));
    }
  }

  /** The newest transcript entry before this prompt on the main chain (where the new chat resumes), undefined for the first prompt. */
  private async rewindResumeAt(session: Session, message: Message): Promise<string | undefined> {
    const rows = await (await this.transcriptFns(session)).getSessionMessages(session.providerSessionId!, { dir: this.cwdFor(session) });
    const target = message.checkpointId ?? message.id;
    const at = rows.findIndex((r) => r.uuid === target || r.uuid === message.id);
    if (at < 0) throw conflict(REWIND.copy.gonePrompt);
    for (let i = at - 1; i >= 0; i--) if (rows[i]!.parent_tool_use_id === null) return rows[i]!.uuid;
    return undefined;
  }

  private rewindNotice(sessionId: string, n: { title: string; detail?: string | undefined; link?: { id: string; label: string } | undefined }): void {
    const message: Message = {
      id: `${REWIND.noticeIdPrefix}${newId()}`, sessionId, role: 'system', ts: this.deps.now(),
      parts: [{ type: 'notice', kind: 'rewind', title: n.title, ...(n.detail ? { detail: n.detail } : {}), ...(n.link ? { linkSessionId: n.link.id, linkLabel: n.link.label } : {}) }],
    };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }

  /** Rewind to a prompt: files (Claude's checkpoint), conversation (a new chat forked there; this chat is kept), or both. */
  async rewind(id: string, messageId: string, mode: RewindMode): Promise<RewindResult> {
    const { session, message, prompt } = this.rewindTarget(id, messageId);
    if (session.kind !== 'claude') throw conflict(REWIND.copy.geminiUnavailable);
    if (session.status === 'working') throw conflict(REWIND.copy.working);
    const wantCode = mode !== 'conversation';
    const wantChat = mode !== 'code';
    if (wantChat && !session.providerSessionId) throw conflict(REWIND.copy.noConversation);
    // Files first: if they cannot be restored nothing has changed yet (no half-rewind).
    let filesRestored = 0;
    if (wantCode) {
      const plan = await this.rewindCodePlan(session, message);
      if (!plan.available) throw conflict(plan.reason ?? REWIND.copy.noCheckpoint);
      // ticket 1918: the CLI's restore does not look for newer work, so it is looked for here first.
      const newer = await this.changedOutside(session, message, plan.filesChanged);
      if (newer.length > 0) throw conflict(REWIND.copy.newer(newer));
      let before: string | null = null;
      try { before = (await this.turnSnaps.before(session.projectId, this.cwdFor(session), 'before-rewind', session.id))?.id ?? null; } catch (err) { this.deps.log('snapshot before rewind failed', err); } // IDX-625
      const r = await (this.requireLive(id) as ClaudeSessionDriver).rewindFiles(message.checkpointId!);
      if (!r.canRewind) throw conflict(/no file checkpoint/i.test(r.error ?? '') ? REWIND.copy.swept : (r.error ?? REWIND.copy.swept));
      filesRestored = r.filesChanged.length;
      if (before) {
        try { await this.turnSnaps.recordRestore(this.turnOwner(session), message.id, before, r.filesChanged.map((f) => this.inFolder(session, f))); } catch (err) { this.deps.log('rewind could not be recorded for undo', err); }
      }
      if (!wantChat && filesRestored > 0) this.review.noteTurnBack(id, `rewind:${messageId}`, r.filesChanged, this.quotePrompt(message, REWIND.quoteChars) || 'an earlier prompt');
    }
    const quote = prompt.length > REWIND.quoteChars ? `${prompt.slice(0, REWIND.quoteChars).trimEnd()}…` : prompt || 'an earlier prompt';
    const when = new Date(this.deps.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (!wantChat) {
      this.rewindNotice(id, { title: REWIND.copy.noticeCodeOnly(quote), detail: filesRestored === 0 ? REWIND.copy.noFiles : REWIND.copy.noticeDetail(when, filesRestored) });
      return { mode, session: this.get(id), previousSessionId: id, prompt, filesRestored };
    }
    let fork: Session;
    try {
      const at = await this.rewindResumeAt(session, message);
      // IDX-1183 R3-03: the new chat keeps its own title (the source title, unchanged). The source chat is not renamed.
      fork = await this.forkFrom(session, { title: session.title, before: message.id, ...(at ? { at } : { fresh: true }) });
    } catch (err) {
      if (filesRestored > 0) this.rewindNotice(id, { title: REWIND.copy.noticeCodeOnly(quote), detail: REWIND.copy.noticeDetail(when, filesRestored) });
      throw err;
    }
    this.rewindNotice(fork.id, {
      title: REWIND.copy.notice(quote), detail: REWIND.copy.noticeDetail(when, wantCode ? filesRestored : null),
      link: { id, label: REWIND.copy.noticeFrom(session.title) },
    });
    this.rewindNotice(id, { title: REWIND.copy.noticeContinued, detail: when, link: { id: fork.id, label: fork.title } });
    return { mode, session: this.get(fork.id), previousSessionId: id, prompt, filesRestored };
  }

  private async forkFrom(source: Session, o: { title: string; at?: string | undefined; before?: string | undefined; fresh?: boolean | undefined }): Promise<Session> {
    if (!source.providerSessionId) throw conflict('Session has no provider history to fork yet');
    this.factoryFor(source.kind);
    const now = this.deps.now();
    const session: Session = {
      id: newId(), projectId: source.projectId, profileId: source.profileId, kind: source.kind,
      title: o.title, status: 'idle',
      ...(source.model === undefined ? {} : { model: source.model }),
      ...(source.permissionMode === undefined ? {} : { permissionMode: source.permissionMode }),
      ...(source.chatOptions && ownOptions(source.chatOptions) ? { chatOptions: ownOptions(source.chatOptions) } : {}),
      createdAt: now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    // IDX-227: a rewind to the very first prompt starts the new chat empty (no earlier history to continue from).
    if (!o.fresh) this.store.copyMessages(source.id, session.id, o.before);
    this.graduateIfMany(session.projectId, session.kind);
    // IDX-62 / IDX-1866: the fork's CLI never ran the source's tasks, jobs or `!` commands; copied "running" rows would never end.
    this.store.settleCopiedRuns(TASK_ENDS.notInFork, this.deps.now(), session.id);
    this.emit(session.id, { type: 'session', session: this.get(session.id) });
    try {
      await this.deps.prepareCopy?.(session, { shareFrom: source.id }); // the same folder as the chat it comes from
      await this.launch(session, o.fresh ? { kind: 'start' } : { kind: 'resume', providerSessionId: source.providerSessionId, fork: true, ...(o.at ? { at: o.at } : {}) });
    } catch (err) {
      return this.apply(session.id, { type: 'launchFailed', error: launchError('Fork', err) }).session;
    }
    return this.get(session.id);
  }

  /**
   * Spec §8: on host start the N most recent Claude sessions resume eagerly, at most
   * `concurrency` at a time (each resume spawns a CLI process; all at once spikes startup CPU).
   */
  async resumeRecent(count: number, concurrency: number = PERF.eagerResumeConcurrency, first: readonly string[] = []): Promise<Session[]> {
    const candidates = this.resumeOrder(count, first);
    const out: Session[] = new Array<Session>(candidates.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < candidates.length) {
        const i = next++;
        out[i] = await this.resume(candidates[i]!.id, { quietIfCliMissing: true, automatic: true });
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, candidates.length)) }, worker));
    return out;
  }

  /**
   * Polish A: the eager set in launch order. Chats on screen in a restored window (`first`, in window order) go before
   * the most recent ones, whatever their age; then the N most recent fill the rest. Unknown, archived, non-Claude or
   * never-prompted ids in `first` are skipped (nothing to resume). IDX-430: so is a chat with an open request: resume
   * expires it as deny, so the card would be lost; it stays as the stopped card (Resume and allow), in front or not.
   */
  resumeOrder(count: number, first: readonly string[] = []): Session[] {
    const seen = new Set<string>();
    const out: Session[] = [];
    for (const id of first) {
      const s = this.store.getSession(id);
      if (!s || seen.has(id) || s.archived || s.handoff || !eagerResumable(s) || this.meteredQuiet(s) || this.isAntigravity(s) || this.hasOpenRequest(s.id)) continue;
      seen.add(id);
      out.push(s);
    }
    for (const s of this.store.recentResumable(['claude', 'gemini'], count).filter((x) => !x.handoff && eagerResumable(x) && !this.meteredQuiet(x) && !this.isAntigravity(x) && !this.hasOpenRequest(x.id))) {
      if (out.length >= Math.max(count, seen.size)) break;
      if (!seen.has(s.id)) { seen.add(s.id); out.push(s); }
    }
    return out;
  }

  /**
   * A session stored as `working` with no live driver was cut off by a previous host exit; nothing is
   * running it, so it would pulse "Working…" forever. Settles those to idle (host start). Returns their ids.
   */
  settleOrphans(): string[] {
    // IDX-422: BEFORE the settling below forgets what was running: the chats a restart / crash / host restart cut off are marked.
    try { this.restart.snapshot({ fromTranscript: true }); } catch (err) { this.deps.log('run-state snapshot at launch failed', err); }
    const ids = this.store.listSessions({ includeArchived: true })
      .filter((s) => s.status === 'working' && !this.live.has(s.id)).map((s) => s.id).sort();
    for (const id of ids) this.apply(id, { type: 'hostStarted' });
    // ticket 1874: a message the dead host had not finished handing over is found in the chat, or goes back to the person.
    this.deadSettled = this.records.settleDead((sessionId) => this.seenPrompts(sessionId))
      .catch((err: unknown) => { this.deps.log('messages left in flight were not settled', err); });
    // IDX-199: nothing runs yet, so whatever was still waiting for an agent never arrived: it pauses in the chat.
    // Ticket 1382: except for a chat that may carry on by itself: its queue waits behind the restart note and goes after it, in order.
    // Whatever the carry-on pass does not send pauses at its end (`returnKeptQueue`).
    const settings = this.deps.settings?.get() ?? {};
    const keep = new Set(this.store.listSessions({ includeArchived: false })
      .filter((s) => !s.handoff && mayAutoContinue({ settings, session: s })).map((s) => s.id));
    this.store.outboxReturnAll(SENDING.returned.restart, keep);
    // IDX-93 / IDX-101: chats (Gemini, and Claude since IDX-101) an older IDX left "waiting on you" only because the reply
    // ended with "?" (no card pending) finished their turn: they settle to done, so they no longer count as waiting.
    const questions = new Set(this.deps.attention.list().filter((a) => a.kind === 'question').map((a) => a.sessionId));
    for (const s of this.store.listSessions({ includeArchived: true })) {
      if (s.kind !== 'shell' && s.status === 'needs_you' && questions.has(s.id) && !this.live.has(s.id) && this.store.pendingPermissions(s.id).length === 0) {
        this.apply(s.id, { type: 'replyWasNotAQuestion' });
      }
    }
    // IDX-62: tasks (subagents, background shells) died with the previous host's CLIs.
    for (const m of this.store.stopStaleTasksAtStart(AGENT_RUNS.restartReason, this.deps.now())) {
      if (!this.live.has(m.sessionId)) this.emit(m.sessionId, { type: 'message', message: m });
    }
    // IDX-357: a `!` command that was still running when the host went away did not finish.
    for (const m of this.store.stopStaleShellRuns('IDX closed while it ran', this.deps.now())) this.emit(m.sessionId, { type: 'message', message: m });
    // IDX-398: detached jobs outlive the CLI and IDX: the ones still marked running are watched again (gone ones end now).
    this.jobsAdopted = this.jobs.adopt(this.store.runningJobMessages());
    this.passing.restore(); // ticket 1915
    return ids;
  }

  /** ticket 1905: the rows older than the last start, looked at again in slices once the app is up (an old row can have been marked running again). A chat that runs now is left alone. */
  sweepOldTasks(): void {
    let high = this.store.topRow();
    const started = this.deps.now();
    const step = (): void => {
      if (high <= 0) return;
      const from = Math.max(0, high - TASK_ENDS.sweepRows);
      try {
        for (const m of this.store.stopTasksIn(from, high, AGENT_RUNS.restartReason, started, (id) => this.live.has(id))) this.emit(m.sessionId, { type: 'message', message: m });
      } catch (err) { this.deps.log('old task rows were not looked at', err); return; }
      high = from;
      setTimeout(step, TASK_ENDS.sweepPauseMs).unref?.();
    };
    step();
  }

  /** IDX-1866: once per data folder, rows copied by older forks that still say Running are settled. Run off the start path. */
  settleOldCopiedRuns(): void {
    if (this.store.ledgerGet(TASK_ENDS.copiedSettledKey) !== undefined) return;
    for (const m of this.store.settleCopiedRuns(TASK_ENDS.notInFork, this.deps.now())) this.emit(m.sessionId, { type: 'message', message: m });
    this.store.ledgerSet(TASK_ENDS.copiedSettledKey, String(this.deps.now()));
  }

  async stopProject(projectId: string): Promise<void> {
    const ids = [...this.live.keys()].filter((id) => this.store.getSession(id)?.projectId === projectId);
    await Promise.all(ids.map((id) => this.stop(id)));
  }

  /**
   * IDX-108 Keep as project: the project's folder moved from `from` to `to` (its chats already stopped). Every CLI store
   * a chat of it ran in follows (projects/keep-stores.ts): Claude Code transcripts in each config folder its accounts
   * use, and Gemini CLI's registry in each Gemini home. Antigravity (agy) keeps conversations by id, not by folder.
   */
  async moveSessionStores(projectId: string, from: string, to: string): Promise<{ claude: number; gemini: number }> {
    const chats = this.store.listSessions({ projectId, includeArchived: true }).filter((s) => s.kind !== 'shell');
    // The old folder is gone: its realpath is its parent's realpath plus its name (what the CLI computed when it ran).
    const oldReal = join(realpathSync(dirname(from)), basename(from)).normalize('NFC');
    const newReal = realpathSync(to).normalize('NFC');
    const claudeRoots = new Set<string>();
    const geminiDirs = new Set<string>();
    for (const s of chats) {
      if (s.kind === 'claude') {
        const root = join(await this.claudeConfigDir(s), KEEP_STORES.claudeProjectsDir);
        try { claudeRoots.add(realpathSync(root)); } catch { /* never ran here */ }
      } else if (s.kind === 'gemini' && (!s.providerSessionId || decodeProviderId(s.providerSessionId).backend !== 'agy')) {
        geminiDirs.add(join(await this.storeHome(s, false), CHAT_SYNC.gemini.dir));
      }
    }
    let claude = 0;
    for (const root of claudeRoots) claude += (await moveClaudeStore(root, oldReal, newReal, this.deps.now())).moved.length;
    let gemini = 0;
    for (const dir of geminiDirs) if (await moveGeminiStore(dir, from, to)) gemini++;
    this.deps.log(`keep: moved ${claude} Claude transcript(s) and ${gemini} Gemini registr(y/ies) for ${projectId}`);
    return { claude, gemini };
  }

  /** IDX-108: the Claude Code config folder a chat's account runs with (CLAUDE_CONFIG_DIR of its env, else ~/.claude). */
  private async claudeConfigDir(session: Session): Promise<string> {
    let env: Record<string, string> = {};
    let unset: readonly string[] = [];
    try { ({ env, unset } = await this.deps.profiles.resolveLaunch(session.profileId)); } catch { /* a locked secret store: default */ }
    const own = env.CLAUDE_CONFIG_DIR ?? (unset.includes('CLAUDE_CONFIG_DIR') ? undefined : process.env.CLAUDE_CONFIG_DIR);
    return own || join(this.deps.home ?? homedir(), KEEP_STORES.claudeDefaultConfigDir);
  }

  /** IDX-1667: every Claude config folder IDX knows: the chat's own account first, then the default one and each account folder IDX manages. */
  private async claudeConfigDirs(session: Session): Promise<string[]> {
    const dirs = [await this.claudeConfigDir(session), join(this.deps.home ?? homedir(), KEEP_STORES.claudeDefaultConfigDir)];
    try {
      for (const p of this.deps.profiles.list()) {
        if (p.provider !== 'claude') continue;
        const f = this.deps.profiles.folder(p.id);
        if (f) dirs.push(f);
      }
    } catch { /* unknown accounts: the two above */ }
    return [...new Set(dirs)];
  }

  /**
   * IDX-1667: the transcript readers for a chat, pointed at the folder that really holds its `<id>.jsonl`: the chat's own account folder
   * first; when the file is not there (a terminal whose CLI ran under another sign-in wrote it elsewhere) the other known folders. Read-only.
   */
  private async transcriptFns(session: Session): Promise<SessionStoreFns> {
    const base = this.deps.claudeSessions ?? realSessionFns;
    const dirs = await this.claudeConfigDirs(session);
    const found = session.providerSessionId ? findTranscriptDir(dirs, this.cwdFor(session), session.providerSessionId) : undefined;
    return scopedSessionFns(base, found ?? dirs[0]!);
  }

  async stopAll(): Promise<void> {
    this.passing.dispose(); // IDX-1899
    this.stopping = true; // IDX-1627: from here a background job that ends was ended by the shutdown, not by failing
    // IDX-422: before anything stops (a stop settles statuses), remember which chats were working or waiting.
    try { this.restart.snapshot({ fromTranscript: false }); } catch (err) { this.deps.log('run-state snapshot failed', err); }
    this.restart.dispose(); // IDX-1644
    this.stopLifecycle();
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
    for (const t of this.terminalTimers.values()) clearTimeout(t); // IDX-1662
    this.terminalTimers.clear();
    for (const id of [...this.followTimers.keys()]) this.stopFollow(id);
    for (const t of this.soonTimers.values()) clearTimeout(t);
    this.soonTimers.clear();
    this.stopWakePoll();
    cancelTranscriptReads(); // ticket 1983
    await this.shellRuns.stopSession(); // IDX-357
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
    await this.snapshots.settled(); // IDX-690: no turn-start `git status` still writing into a project's .git after a stop
    // IDX-625: shadow snapshots write only into IDX's data folder; wait a little for them, never long (a first snapshot of a big folder can take a while).
    await Promise.race([this.turnSnaps.settled(), new Promise((done) => setTimeout(done, SNAPSHOTS.stopWaitMs).unref?.())]);
  }

  // ---- IDX-157: chat process lifecycle ----

  /** Starts the idle check (host start). Idempotent. */
  startLifecycle(intervalMs: number = CHAT_PROCESSES.checkIntervalMs): void {
    this.cleanLegacyTitles();
    if (this.lifecycleTimer || !this.deps.lifecycle) return;
    this.lifecycleTimer = setInterval(() => {
      if (this.lifecycleInFlight) return;
      this.lifecycleInFlight = true;
      void this.lifecycleTick().finally(() => { this.lifecycleInFlight = false; });
    }, intervalMs);
    this.lifecycleTimer.unref?.();
  }

  /** Takes the "KEY · " prefix an older build added off every automatic title (a title the person set is never touched). Idempotent. */
  cleanLegacyTitles(): void {
    try { this.labeler.cleanTitles(this.store.listSessions({ includeArchived: true })); } catch (err) { this.deps.log('cleaning old titles failed', err); }
  }

  /** The idle stop and cap in effect (Diagnostics shows them). */
  lifecycleSettings(): ChatLifecycleSettings {
    return this.deps.lifecycle ?? { idleStopMs: () => 0, maxLive: () => CHAT_PROCESSES.budget.ceilingChats };
  }

  /** IDX-702: read the chat's labels now (they are otherwise read shortly after it changes). Never throws. */
  refreshLabels(id: string): Promise<void> { return this.labeler.refresh(id); }

  stopLifecycle(): void {
    if (this.lifecycleTimer) clearInterval(this.lifecycleTimer);
    this.lifecycleTimer = null;
    this.jobs.dispose();
    for (const t of this.failureTimers.values()) clearTimeout(t);
    this.failureTimers.clear();
    this.labeler.dispose();
    this.smartTitles.dispose();
  }

  /** IDX-275: an Antigravity chat has no prompt to name it from (IDX never reads the terminal): folder name and time instead. */
  private antigravityTitle(profileId: string, projectName: string, now: number): string | undefined {
    if (!this.terminalAgy(profileId)) return undefined;
    const d = new Date(now);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `${projectName} · Antigravity ${hm}`;
  }

  /** IDX-275: the chat's account is an Antigravity one (a terminal-only agent). */
  private isAntigravity(x: string | Session): boolean {
    try {
      const s = typeof x === 'string' ? this.get(x) : x;
      return this.terminalAgy(s.profileId);
    } catch { return false; }
  }

  /** An Antigravity account (chat view or terminal). */
  private agyAgent(x: string | Session): boolean {
    try {
      const s = typeof x === 'string' ? this.get(x) : x;
      return ACCOUNT_KIND_INFO[this.deps.profiles.kind(s.profileId)].agent === 'antigravity';
    } catch { return false; }
  }

  /** Whether a chat on this account waits on an answer (an approval or a question): the chat view must not be switched off under it. */
  waitingOnAccount(profileId: string): boolean {
    return this.store.listSessions({ includeArchived: false }).some((s) => s.profileId === profileId && this.hasOpenRequest(s.id));
  }

  /** Ticket 830 / IDX-1230: terminal only when the chat-view switch is off and the account did not opt in. */
  private terminalAgy(profileId: string): boolean {
    if (ACCOUNT_KIND_INFO[this.deps.profiles.kind(profileId)].agent !== 'antigravity') return false;
    return !agyChatDeclared(Object.keys(this.deps.profiles.get(profileId).env));
  }

  private noteStartedWith(id: string): void {
    this.startedWith.delete(id);
    const kind = this.store.getSession(id)?.kind;
    const version = kind ? this.deps.agentVersions?.installed(kind) : undefined;
    if (version) this.startedWith.set(id, { version, at: this.deps.now() });
  }

  /** IDX-1821: this chat was started as a worker (this run's mark, else the worker row). */
  private isWorkerChat(id: string): boolean {
    return this.workerSessions.has(id) || this.deps.orchestration?.isChild?.(id) === true;
  }

  /** IDX-1567: the version this chat's running CLI started with, and the newer one installed since (null = unknown or none). */
  runningVersion(id: string): { agent: string | null; started: string | null; newer: string | null } {
    const kind = this.store.getSession(id)?.kind;
    const entry = this.live.get(id);
    if (!kind || !entry || entry.paused || !this.deps.agentVersions) return { agent: null, started: null, newer: null };
    const st = this.deps.agentVersions.state(kind, this.startedWith.get(id));
    return { agent: AGENT_UPDATES.names[kind as keyof typeof AGENT_UPDATES.names] ?? null, ...st };
  }

  /** Chats whose CLI runs now (not paused for a terminal, not dead), with what keeps each one from stopping. */
  liveChats(): LiveChatState[] {
    const now = this.deps.now();
    const out: LiveChatState[] = [];
    for (const [id, entry] of this.live) {
      if (!processUp(entry)) continue;
      const lastUsed = this.lastUsed.get(id) ?? now;
      out.push({ id, lastUsed, idleMs: Math.max(0, now - lastUsed), busy: this.busyReason(id, true), failed: entry.driver.status === 'error' });
    }
    return out;
  }

  /** IDX-232: the ids of the chats whose CLI runs now (what `liveChats` lists), for `session.liveIds`. */
  liveIds(): string[] {
    return this.liveChats().map((c) => c.id);
  }

  /**
   * IDX-232: tell every window when a chat's CLI starts or ends (the sidebar dims a stopped chat). Only a real change is sent.
   * "Running" is what `liveChats` counts: a CLI that is up (its last turn failed or not), not paused for a terminal and not dead.
   */
  private emitLive(id: string, why?: string): void {
    if (!this.store.getSession(id)) return;
    const entry = this.live.get(id);
    const now = entry !== undefined && processUp(entry);
    if (this.liveShown.get(id) === now) return;
    this.liveShown.set(id, now);
    this.deps.broadcast('session.event', { sessionId: id, event: { type: 'live', live: now, ...(why ? { why } : {}) } });
    // IDX-945: the chat's CLI ended (not paused for a terminal, which keeps its own tasks): the subagents and background shells it ran
    // ended with it. Their rows say so now, so no Background work line counts a dead task as running for hours.
    if (!now && entry?.paused !== true && !this.terminalAgents.has(id)) {
      for (const m of this.store.stopStaleTasks(TASK_ENDS.cliEnded, this.deps.now(), id)) this.emit(id, { type: 'message', message: m });
    }
  }

  /**
   * One idle check: stops chats idle for longer than the setting, then any over the cap (least recently used first).
   * Never one that is busy. Returns the ids it stopped.
   */
  async lifecycleTick(): Promise<string[]> {
    this.watchGuardTick(); // ticket 1480
    await this.archiveEmptyChats().catch(() => []); // ticket 176
    const lc = this.deps.lifecycle;
    if (!lc) return [];
    // IDX-1821: a finished, idle worker's CLI stops after a short grace, whatever the person's idle setting says (never a busy one).
    const doneWorkers = this.liveChats().filter((c) => !c.busy && c.idleMs >= CHAT_PROCESSES.workerIdleStopMs && this.isWorkerChat(c.id)).map((c) => c.id);
    for (const id of doneWorkers) await this.quietStop(id, 'idle');
    const plan = pickStops(this.liveChats(), { idleStopMs: lc.idleStopMs(), maxLive: lc.maxLive() });
    for (const id of plan.idle) await this.quietStop(id, 'idle');
    for (const id of plan.overCap) await this.quietStop(id, 'over the cap');
    return [...doneWorkers, ...plan.idle, ...plan.overCap];
  }

  /** After a start: over the cap, the least recently used idle chat(s) stop (never `keep`, never a busy one). */
  async enforceCap(keep: string): Promise<string[]> {
    const lc = this.deps.lifecycle;
    if (!lc) return [];
    const plan = pickStops(this.liveChats().filter((c) => c.id !== keep), { idleStopMs: 0, maxLive: Math.max(0, lc.maxLive() - 1) });
    for (const id of plan.overCap) await this.quietStop(id, 'over the cap');
    return plan.overCap;
  }

  /** IDX-1446: an agent terminal tab opened: idle chat CLIs over the limit (which now counts that tab) stop at once, never a busy one. */
  async makeRoom(): Promise<string[]> {
    const lc = this.deps.lifecycle;
    if (!lc) return [];
    const plan = pickStops(this.liveChats(), { idleStopMs: 0, maxLive: lc.maxLive() });
    for (const id of plan.overCap) await this.quietStop(id, 'over the cap');
    return plan.overCap;
  }

  /**
   * Settings ▸ Diagnostics "Stop", and a chat closed with ⌘W (`force` false: a busy chat keeps running and stops once
   * idle). The conversation is kept; the next message resumes it.
   */
  async release(id: string, opts: { force?: boolean; byChat?: string } = {}): Promise<{ stopped: boolean; reason?: string | undefined }> {
    this.get(id);
    if (opts.force) this.noteStopper(id, opts.byChat);
    // IDX-1866: Stop chat pauses every waiting message, before the first wait, so nothing held can be sent on its own.
    // ticket 1995: when another chat's tool asked, the paused row says so, never that the person stopped the reply.
    const why = opts.byChat === undefined ? SENDING.returned.stopped : SENDING.returned.stoppedByChat(this.chatName(opts.byChat));
    if (opts.force) this.returnForStop(id, why);
    if (opts.force) this.store.ledgerSet(`${RESTART_RESUME.ledger.stopPrefix}${id}`, String(this.deps.now())); // ticket 1889: the person stopped this chat
    if (opts.force) this.passing.stop(id); // IDX-1899: Stop chat ends the wait; closing a chat or its window does not
    // ticket 1972: and the limit wait: nothing is sent at the reset into a chat that was stopped.
    if (opts.force) { try { this.deps.limitResume?.forget(id); } catch (e) { this.deps.log(`limit resume hook failed: ${(e as Error).message}`); } }
    if (opts.force) this.deps.orchestration?.cancelQueued?.(id);
    await this.shellRuns.stopSession(id); // IDX-357: closing the chat ends the `!` commands it started
    if (opts.force) this.returnForStop(id, why); // what was sent while the commands ended
    if (!this.live.has(id)) return { stopped: false, reason: 'not running' };
    const busy = this.busyReason(id);
    if (busy && !opts.force) return { stopped: false, reason: busy };
    const working = this.get(id).status === 'working';
    const onCard = opts.byChat !== undefined && this.waitsOnCard(id);
    await this.quietStop(id, opts.force ? 'stopped from Diagnostics' : 'chat closed');
    // A message sent while the old CLI was ending started a new one: that one's state stands.
    // ticket 1959: a stopped chat with no card left to answer never stays "Needs you" (a card that is still open keeps it).
    if ((working || onCard || opts.force) && !this.live.has(id) && (this.get(id).status === 'working' || this.store.pendingPermissions(id).length === 0)) this.apply(id, { type: 'chatClosed' });
    if ((working && opts.byChat !== undefined) || onCard) this.noteStopped(id);
    return { stopped: true };
  }

  /** IDX-1866: what IDX and the agent's own queue hold goes back to the message box; the agent's queue is emptied so it cannot start on the way down. */
  private returnForStop(id: string, reason: string = SENDING.returned.stopped): void {
    this.returnQueued(id, reason);
    this.live.get(id)?.driver.takeQueued?.();
  }

  /**
   * IDX-299: a project tab or window closed. Every live chat of those projects stops quietly, exactly as ⌘W on a chat does: a busy chat
   * (working, waiting for you, a background task, phone access, in a terminal, starting) keeps running and is left to the idle stop.
   * Nothing is archived or deleted; the next message resumes the conversation. Returns how many CLIs stopped.
   */
  async releaseProjects(projectIds: readonly string[]): Promise<number> {
    const want = new Set(projectIds);
    let stopped = 0;
    for (const id of this.liveIds()) {
      const s = this.store.getSession(id);
      if (!s || !want.has(s.projectId)) continue;
      try { if ((await this.release(id)).stopped) stopped++; } catch (e) { this.deps.log(`session ${id}: release on close failed: ${(e as Error).message}`); }
    }
    return stopped;
  }

  /**
   * Why a live chat must not be stopped now; undefined when it may. `mayWait` (IDX-1900, the checks that run on their own): a big chat whose history
   * was not read since the start counts as busy until the background read is done; without it (a person closes the chat) it is read now.
   */
  private busyReason(id: string, mayWait = false): string | undefined {
    const s = this.store.getSession(id);
    const entry = this.live.get(id);
    if (!s || !entry) return undefined;
    if (this.resuming.has(id)) return 'starting';
    // IDX-275: the user is typing in that terminal; only an explicit Stop ends it (never the idle stop or the cap).
    if (this.isAntigravity(s)) return 'Antigravity is open in a terminal';
    if (s.status === 'working' || entry.driver.status === 'working') return 'working';
    if (this.store.pendingPermissions(id).length > 0) return 'waiting for you';
    if (mayWait && !this.store.busyReady(id)) return 'reading its history';
    if (this.store.hasRunningTasks(id)) return 'background task running';
    if (this.hasScheduledWork(id)) return SCHEDULED_WORK.copy.busy; // IDX-235: never end a chat that waits for its next fire (always on, no Labs switch)
    if (this.phone.get(id)?.status === 'on') return 'phone access on';
    if (this.followTimers.has(id) || this.handoffChain.has(id)) return 'in a terminal';
    return undefined;
  }

  /** IDX-235: the live Claude CLI holds a job (/loop, CronCreate, ScheduleWakeup) that has not fired yet. */
  private hasScheduledWork(id: string): boolean {
    try { return scheduledJobs(this.store.scheduleMessages(id), this.deps.now(), this.liveSince.get(id) ?? 0).length > 0; } catch { return false; }
  }

  /** IDX-235: the chat's waiting scheduled jobs, for the host's tests and Diagnostics. */
  scheduledWork(id: string): ReturnType<typeof scheduledJobs> {
    return scheduledJobs(this.store.scheduleMessages(id), this.deps.now(), this.liveSince.get(id) ?? 0);
  }

  /** ticket 1480: a chat's watches that ended without the agent saying so (CLI gone, repeating job expired, wake never ran). */
  endedWatchesOf(id: string): EndedWatch[] {
    const s = this.store.getSession(id);
    if (!s) return [];
    const since = this.live.has(id) ? this.liveSince.get(id) ?? 0 : null;
    return endedWatches(this.store.scheduleMessages(id), this.deps.now(), { runningSince: since, lastActivityAt: Math.max(s.lastEventAt, s.lastActivityAt ?? 0) });
  }

  /**
   * ticket 1480: a watch never ends silently. Each tick, every recently active Claude chat whose scheduled job ended without a word becomes
   * Needs you with the plain reason (SCHEDULED_WORK.copy.ended), once per job. A working chat is left (it may arm the next wake itself) and
   * so is one that already waits on you for something else (retried next tick).
   */
  watchGuardTick(): void {
    const now = this.deps.now();
    for (const s of this.store.listSessions({})) {
      try {
        if (s.archived || s.kind !== 'claude' || s.status === 'working' || s.lastEventAt < now - SCHEDULED_WORK.watch.lookbackMs) continue;
        if (!this.store.busyReady(s.id)) continue; // IDX-1900: a big chat is read in the background first; the next tick looks again
        // ticket 1921: a job asks once, also across restarts (a later one in the same chat asks again).
        const raised = new Set((this.store.ledgerGet(`${SCHEDULED_WORK.watch.ledgerPrefix}${s.id}`) ?? '').split('\n').filter(Boolean));
        const ended = this.endedWatchesOf(s.id).filter((e) => !raised.has(e.job.key));
        const first = ended[0];
        if (!first) continue;
        if (!this.deps.attention.raise(s, 'error', SCHEDULED_WORK.copy.ended[first.reason])) continue;
        this.store.ledgerSet(`${SCHEDULED_WORK.watch.ledgerPrefix}${s.id}`, [...raised, ...ended.map((e) => e.job.key)].join('\n'));
        this.deps.log(`session ${s.id}: a scheduled watch ended (${first.reason}); asked the person`);
      } catch (err) { this.deps.log('watch guard failed for one chat', err); }
    }
  }

  /** ticket 1165: every waiting scheduled job across the running chats (the Activity page's Scheduled list), soonest first. A chat that fails to read is skipped. */
  scheduleList(sessionId?: string): Array<{ sessionId: string; projectId: string; job: ReturnType<typeof scheduledJobs>[number] }> {
    const now = this.deps.now();
    const out: Array<{ sessionId: string; projectId: string; job: ReturnType<typeof scheduledJobs>[number] }> = [];
    for (const id of this.live.keys()) {
      if (sessionId !== undefined && id !== sessionId) continue;
      try {
        const s = this.store.getSession(id);
        if (!s) continue;
        for (const job of scheduledJobs(this.store.scheduleMessages(id), now, this.liveSince.get(id) ?? 0)) out.push({ sessionId: id, projectId: s.projectId, job });
      } catch { /* one unreadable chat must not hide the others */ }
    }
    return out.sort((x, y) => (x.job.nextAt ?? Infinity) - (y.job.nextAt ?? Infinity));
  }

  /** ticket 1936: the same, after the big chats' histories have been read in the background: asking never holds the engine for every running chat at once. */
  async scheduleListSettled(sessionId?: string): Promise<ReturnType<SessionService['scheduleList']>> {
    for (const id of [...this.live.keys()]) {
      if (sessionId !== undefined && id !== sessionId) continue;
      while (!this.store.busyReady(id)) await new Promise((r) => setTimeout(r, CHAT_PROCESSES.historyRead.gapMs));
    }
    return this.scheduleList(sessionId);
  }

  private touch(id: string): void { this.lastUsed.set(id, this.deps.now()); }

  /** IDX-232: what the windows were last told about each chat's CLI (see `emitLive`). */
  private readonly liveShown = new Map<string, boolean>();

  /** A lifecycle stop: the whole process group ends, the chat's status and history stay as they are. */
  private async quietStop(id: string, why: string): Promise<void> {
    const entry = this.live.get(id);
    if (!entry) return;
    this.apply(id, { type: 'processRetired' });
    await this.stop(id, why);
    this.deps.log(`session ${id}: CLI stopped (${why}); the next message resumes it`);
  }

  // ---- internals ----

  /** IDX-110: a quick chat that gets a second conversation (⌘T, Fork, a restore, a terminal import) shows under Projects. */
  private graduateIfMany(projectId: string, kind: SessionKind): void {
    if (kind === 'shell') return;
    this.deps.projects.graduateIfMany(projectId);
  }

  /** First prompt: names a default-named sandbox (every window sees it via project.changed) and an untitled session. */
  private titleFromFirstPrompt(id: string, text: string, images?: readonly string[] | undefined): void {
    this.guard(id, 'auto-title', () => {
      const session = this.get(id);
      // ticket 1816: a continued chat (fork or hand-off) opens with the carried conversation: its name comes from what the person typed after it,
      // else from the chat it continues. The carried words are never a title.
      const carried = carriedFirst(text);
      const typed = carried ? carried.ask : text;
      if (carried && typed === '') {
        if (carried.parentTitle !== null && (session.title === DEFAULT_SESSION_TITLE || LEGACY_DEFAULT_SESSION_TITLES.includes(session.title))) {
          this.update(id, { title: CHAT_LINK.copy.continuedTitle(carried.parentTitle), titleSource: 'auto-local' });
        }
        return;
      }
      this.store.setPreview(id, typed);
      this.deps.projects.autoTitle(session.projectId, typed, images);
      const title = shortTitle(typed, { images });
      if (title && (session.title === DEFAULT_SESSION_TITLE || LEGACY_DEFAULT_SESSION_TITLES.includes(session.title))) {
        this.update(id, { title, titleSource: 'auto-local', titleFull: titleParts(typed, { images }).full });
      }
    });
  }

  /**
   * IDX-180: the CLI names its own chats as part of normal operation (Claude Code writes an `ai-title` record to the
   * transcript; Gemini writes a session `summary`). Once it has, that title replaces the locally cleaned one: read from the
   * CLI's store, so it costs nothing and fails soft. A user rename is never replaced. Never throws.
   */
  private scheduleCliTitle(id: string): void {
    void this.refreshCliTitle(id);
    for (const ms of CHAT_TITLE.cliRecheckMs) setTimeout(() => { void this.refreshCliTitle(id); }, ms).unref();
  }

  async refreshCliTitle(id: string): Promise<void> {
    try {
      const session = this.store.getSession(id);
      if (!session?.providerSessionId || session.titleSource === 'user') return;
      let raw: string | undefined;
      if (session.kind === 'claude') {
        const dir = this.cwdFor(session);
        raw = (await (await this.transcriptFns(session)).getSessionInfo(session.providerSessionId, { dir }))?.customTitle;
      } else if (session.kind === 'gemini') {
        const { backend, id: uuid } = decodeProviderId(session.providerSessionId);
        if (backend === 'agy') return;
        const file = await findGeminiSessionFile({ home: await this.storeHome(session, false), cwd: this.cwdFor(session), sessionId: uuid });
        raw = file ? await readGeminiSummary(file) : undefined;
      }
      this.applyCliTitle(id, raw);
    } catch (err) {
      this.deps.log(`reading the CLI title for ${id} failed`, err);
    }
  }

  private applyCliTitle(id: string, raw: string | undefined): void {
    const session = this.store.getSession(id);
    const t = raw ? cliTitle(raw) : undefined;
    if (!session || session.titleSource === 'user' || !t) return;
    if (session.title === t.title && session.titleSource === 'cli' && session.titleFull === t.full) return;
    this.update(id, { title: t.title, titleSource: 'cli', titleFull: t.full });
    this.labeler.schedule(id);
    this.deps.projects.retitleSandbox(session.projectId, session.title, t.title);
  }

  private async ensureCli(kind: SessionKind): Promise<string | undefined> {
    if (kind === 'gemini') { await this.deps.geminiCli?.ensure(); return undefined; }
    if (kind === 'grok') { await this.deps.grokCli?.ensure(); return undefined; }
    if (kind === 'cursor') { await this.deps.cursorCli?.ensure(); return undefined; }
    if (kind === 'kimi') { await this.deps.kimiCli?.ensure(); return undefined; }
    if (kind === 'codex') { await this.deps.codexCli?.ensure(); return undefined; }
    if (kind === 'opencode') { await this.deps.opencodeCli?.ensure(); return undefined; }
    if (kind === 'dsh') { await this.deps.dshCli?.ensure(); return undefined; }
    return kind === 'claude' && this.deps.claudeCli ? this.deps.claudeCli.ensure() : undefined;
  }

  /**
   * IDX-97: a typed model id stays saved on its Gemini account until Gemini rejects it: a failure naming the id as
   * unknown removes it (so the saved list holds ids that worked, or have not been tried yet). Never throws.
   */
  private async forgetRejectedModel(sessionId: string, message: string): Promise<void> {
    try {
      const s = this.store.getSession(sessionId);
      if (!s || s.kind !== 'gemini' || !s.model || !isUnknownModelError(message, s.model)) return;
      const saved = accountCustomModels(this.deps.profiles.get(s.profileId));
      if (!saved.includes(s.model)) return;
      const rest = saved.filter((id) => id !== s.model);
      await this.deps.profiles.update(s.profileId, { config: { models: rest.length > 0 ? rest.join(', ') : null } });
      this.deps.log(`session ${sessionId}: gemini rejected model ${s.model}; removed it from the account's saved ids`);
    } catch (err) {
      this.deps.log(`session ${sessionId}: could not update saved model ids`, err);
    }
  }

  /**
   * ticket 1889: may the app send this lead chat a message of its own now? `never`: the person stopped or archived it (or it is gone, or is a
   * terminal). `busy`: a turn, a question, an error, a restart mark or a start in progress; asked again later.
   */
  leadState(id: string): 'idle' | 'busy' | 'never' {
    const s = this.store.getSession(id);
    if (!s || s.archived || s.kind === 'shell' || this.isAntigravity(id)) return 'never';
    if (this.store.ledgerGet(`${RESTART_RESUME.ledger.stopPrefix}${id}`) !== undefined) return 'never';
    // The workers' own cards are written into this chat after a Stop: they are not what the chat last did.
    if (stoppedByUser(this.messages(id, { limit: ORCHESTRATION.scan.result }).messages.filter((m) => !/^(child-result|worker-needs):/.test(m.id)))) return 'never';
    const free = (s.status === 'idle' || s.status === 'done') && !s.handoff && s.restartInterrupt === undefined && !this.agentOffFor(s)
      && !this.launching.has(id) && !this.resuming.has(id) && !this.handing.has(id) && this.store.outboxQueued(id, 'host').length === 0;
    return free ? 'idle' : 'busy';
  }

  /** Ticket 1384: the chat's agent is known to be missing or broken on this Mac (an added ACP agent is not looked at here). */
  /** Ticket 1387: after a switch, stop the idle processes of switched-off agents (a working turn is left to finish). Returns the ids stopped. */
  async stopSwitchedOff(): Promise<string[]> {
    const stopped: string[] = [];
    for (const id of [...this.live.keys()]) {
      const s = this.store.getSession(id);
      if (!s || !this.agentOffFor(s) || s.status === 'working') continue;
      await this.stop(id).catch(() => undefined);
      stopped.push(id);
    }
    return stopped;
  }

  /** Ticket 1387: the chat's agent is switched off (Settings › Agents and accounts). */
  private agentOffFor(s: Session): string | null {
    if (!this.deps.agentOff || s.kind === 'shell' || s.kind === 'acp') return null;
    const agent = this.agyAgent(s) ? 'antigravity' : s.kind;
    return this.deps.agentOff(agent) ? agent : null;
  }

  private agentGoneFor(s: Session): boolean {
    if (!this.deps.agentGone || s.kind === 'shell' || s.kind === 'acp') return false;
    return this.deps.agentGone(this.agyAgent(s) ? 'antigravity' : s.kind);
  }

  /** IDX-68: a chat on a metered account is never woken by IDX on its own (no eager resume at startup). */
  private meteredQuiet(s: Session): boolean {
    try { return this.deps.profiles.isMetered(s.profileId); } catch { return false; }
  }

  /** IDX-38: a chat follows its profile's provider (a Gemini profile never runs Claude). */
  private kindFor(kind: SessionKind, profileId: string | undefined): SessionKind {
    if (kind !== 'claude') return kind;
    const provider = this.deps.profiles.get(profileId ?? DEFAULT_PROFILE_ID).provider;
    return provider === 'acp' ? 'acp' : provider === 'gemini' ? 'gemini' : provider === 'grok' ? 'grok' : provider === 'cursor' ? 'cursor' : provider === 'kimi' ? 'kimi' : provider === 'codex' ? 'codex' : provider === 'opencode' ? 'opencode' : provider === 'dsh' ? 'dsh' : kind;
  }

  /**
   * IDX-1167: Codex is an agent only while Settings > Chats > Beta features > "Codex as an agent" is on (or Limited to this project). No Labs service = refused:
   * the adapter has never run against a real Codex, so nothing unproven starts by default.
   */
  private requireCodex(projectId: string): void {
    if (this.deps.labs?.allows(CODEX_CLI.labId, { projectId }) !== true) throw invalid(CODEX_CLI.gate.off);
  }

  /** IDX-1411: a driver that answers from its own "Always allow" memory asks the chat's ship hold first (a failing lookup holds, like the Claude path). */
  private withShipHold<D extends SessionDriver>(sessionId: string, driver: D): D {
    driver.setShipHold?.((tool, input) => {
      let held = true;
      try { held = this.deps.ship?.get(sessionId)?.shipHold === true; } catch { /* a failing lookup holds a push rather than letting it through */ }
      return shipHoldReason(held, tool, input) ?? (this.get(sessionId).permissionMode === 'bypass' ? null : this.deps.selfKill?.(tool, input)) ?? null;
    });
    return driver;
  }

  private factoryFor(kind: SessionKind): DriverFactory {
    const factory = this.deps.drivers[kind];
    if (!factory) throw invalid(`No driver registered for ${kind} sessions`);
    return factory;
  }

  /**
   * Starts or resumes the session's driver. An existing live entry (a dead or paused driver) is
   * reused: the contract allows `resume()` on the same instance. A freshly created driver that
   * fails is discarded; a reused one is kept so a later retry can try it again.
   */
  private launch(session: Session, from: LaunchFrom): Promise<void> {
    const inFlight = this.launching.get(session.id); // IDX-713: join, never spawn a second CLI for the same chat
    if (inFlight) return inFlight;
    this.createFailures.delete(session.id); // a new attempt replaces any remembered failure
    const p = this.copyGate(session).then(() => this.launchTracked(session, from)).finally(() => { if (this.launching.get(session.id) === p) this.launching.delete(session.id); });
    this.launching.set(session.id, p);
    return p;
  }

  /** IDX-713: true once, when `create`'s failed start is fresh (inside `START_FAILURE.detect.reuseWindowMs`) and no launch is running. */
  private takeCreateFailure(id: string): boolean {
    const at = this.createFailures.get(id);
    if (at === undefined) return false;
    this.createFailures.delete(id);
    return !this.launching.has(id) && this.deps.now() - at <= START_FAILURE.detect.reuseWindowMs;
  }

  private async launchTracked(session: Session, from: LaunchFrom): Promise<void> {
    try {
      try {
        await this.launchOnce(session, from);
      } catch (err) {
        // IDX-1668: the live driver refused because its own state disagrees with the host's ("Cannot resume: the chat is running" after a
        // terminal handoff raced a turn). That driver is dropped and the chat launches once on a fresh one, instead of failing every send.
        if (!isDriverStateError(err) || !this.live.has(session.id)) throw err;
        this.deps.log(`session ${session.id}: driver state disagreed (${errorMessage(err)}); starting a fresh one`);
        await this.stop(session.id);
        await this.launchOnce(this.store.getSession(session.id) ?? session, from);
      }
      this.launchErrors.delete(session.id);
    } catch (err) {
      const cause = this.deps.claudeCli && session.kind === 'claude' && !isClaudeNotFound(err) && SDK_MISSING_BINARY.test(errorMessage(err))
        ? claudeNotFoundError({ found: false, signedIn: null, tried: [], error: errorMessage(err) })
        : err;
      this.launchErrors.set(session.id, cause);
      throw cause;
    } finally {
      this.allowOnce.delete(session.id);
    }
  }

  /** Notes for this chat. A broken store must not stop the chat. */
  private memoryFor(session: Session): MemoryDelivery | null {
    if (!this.deps.appMemory) return null;
    try { return this.deps.appMemory.delivery(session.projectId, session.kind); }
    catch (err) { this.deps.log(`memory for ${session.id} dropped`, err); return null; }
  }

  private rememberGiven(sessionId: string, agent: string, delivery: MemoryDelivery): void {
    try { this.deps.appMemory?.record(sessionId, agent, delivery); }
    catch (err) { this.deps.log(`memory record for ${sessionId} dropped`, err); }
  }

  /** The last thing said in the chat, as lines the person can choose to keep. Never writes a note by itself. */
  private considerMemory(sessionId: string): void {
    const app = this.deps.appMemory;
    if (!app) return;
    const session = this.store.getSession(sessionId);
    if (!session) return;
    const msgs = this.store.listMessages(sessionId, { limit: 30 });
    let userText = '';
    let assistantText = '';
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]!;
      if (m.parentToolUseId) continue;
      const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
      if (text === '') continue;
      if (assistantText === '' && m.role === 'assistant') assistantText = text;
      else if (userText === '' && m.role === 'user') userText = text;
      if (userText !== '' && assistantText !== '') break;
    }
    app.consider({ sessionId, projectId: session.projectId, agent: session.kind, title: session.title, userText, assistantText });
  }

  /** The options a launch of this chat gets before its account: folder, mode, model and instructions. */
  private baseStartOptions(session: Session) {
    const opts: StartOptions = {
      cwd: this.cwdFor(session),
      mode: session.permissionMode ?? 'ask',
      ...(session.model === undefined ? {} : { model: session.model }),
      ...((session.kind === 'claude' || session.kind === 'grok' || this.agyAgent(session) || EFFORT_ONLY_KINDS.includes(session.kind)) && session.chatOptions ? { chatOptions: session.chatOptions } : {}),
      profileEnv: {},
    };
    // IDX-63: thinking summaries like the terminal (`showThinkingSummaries`; summaries unless turned off).
    if (session.kind === 'claude' && this.claudeDefaults().showThinkingSummaries) opts.thinkingDisplay = CLAUDE_PARITY.defaultThinkingDisplay;
    // IDX-920: Claude chats get the two read-only past-chat tools built in (no extra process; the host answers them).
    if (session.kind === 'claude' && this.pastChats && (this.pastChatsOn?.() ?? false)) opts.pastChats = this.pastChats(session.id);
    // IDX-547: Claude Code takes the Working rules through its system prompt (append), at every launch; the other CLIs get them with the first message (send).
    const claudeRules = session.kind === 'claude' ? this.deps.rules?.pack(session.projectId) : undefined;
    // The same channel carries the notes the app keeps. Rules stay first, so a rules-only launch is unchanged.
    const mem = this.memoryFor(session);
    // IDX-1587: a master chat on Claude loses the edit and shell tools for real (SDK `disallowedTools`) and gets its standing instructions here.
    const master = this.deps.master?.restrictionFor(session.id) ?? null;
    if (master && session.kind === 'claude') opts.disallowedTools = [...master.disallowedTools];
    const append = [session.kind === 'claude' ? this.projectContext(session) ?? '' : '', claudeRules?.text ?? '', mem?.channel === 'system-prompt' ? mem.text : '', master && session.kind === 'claude' ? master.instructions : ''].filter((t) => t !== '').join('\n\n');
    if (append !== '') opts.rulesAppend = append;
    return { opts, claudeRules, mem };
  }

  /** The account's own side of a launch (env, shared servers, the app's server). Secrets are decrypted only here, for the spawn (IDX-34). */
  private async applyAccount(session: Session, opts: StartOptions): Promise<void> {
    const launchEnv = await this.deps.profiles.resolveLaunch(session.profileId);
    opts.profileEnv = launchEnv.env;
    opts.envUnset = launchEnv.unset;
    if (launchEnv.mcpConfig !== undefined) opts.mcpConfig = launchEnv.mcpConfig;
    const own = this.deps.chatLaunch?.(session) ?? null;
    if (own) {
      opts.profileEnv = { ...opts.profileEnv, ...own.env };
      // The agents on the server list, plus any other agent the Toolbox has something for.
      // A worker never gets the server: it would ask to start workers of its own. Antigravity never does (terminal by default).
      const worker = this.workerSessions.has(session.id) || this.deps.orchestration?.isChild?.(session.id) === true;
      const hand = ORCH_MCP.serverAgents.includes(session.kind) || this.deps.toolboxHandsServer?.(session.kind, session.id) === true;
      if (own.idxServer && !worker && hand && !this.agyAgent(session)) opts.idxServer = own.idxServer;
    }
    if (session.kind === 'claude' && this.isWorkerChat(session.id)) opts.lean = leanLaunch({ cwd: opts.cwd, env: { ...process.env, ...opts.profileEnv }, mcpConfig: opts.mcpConfig, task: session.title });
  }

  /** ticket 1887: the running CLI answers; a stopped chat is asked on a throwaway fork launched exactly like a resume, saving nothing. */
  private async sideAnswer(session: Session, input: { question: string; history: readonly SideExchange[]; signal: AbortSignal }): Promise<SideAnswer> {
    const running = this.live.get(session.id)?.driver;
    const off = this.agentOffFor(session);
    if (off) throw invalid(AGENT_PRESENCE.offLine(AGENT_CHOICE_LABEL[off as keyof typeof AGENT_CHOICE_LABEL] ?? off));
    if (!running) { await loginEnvReady(); await this.ensureCli(session.kind); }
    const driver = (running ?? this.factoryFor('claude')(session.id)) as ClaudeSessionDriver;
    const stopped = async () => {
      this.deps.profiles.requireConsent(session.profileId, session.projectId, false);
      const { opts } = this.baseStartOptions(session);
      await this.applyAccount(session, opts);
      if (this.movedByPerson(session)) opts.allowAccountSwitch = true;
      return { ...opts, providerSessionId: session.providerSessionId! };
    };
    if (typeof driver.sideQuestion !== 'function') throw invalid(SIDE_QUESTION.copy.notSupported);
    return procContext.run({ sessionId: session.id, kind: 'claude' }, () => driver.sideQuestion({ ...input, stopped }));
  }

  private async launchOnce(session: Session, from: LaunchFrom): Promise<void> {
    if (session.kind === 'codex') this.requireCodex(session.projectId); // IDX-1167: no Codex process while the switch is Off
    const off = this.agentOffFor(session); // Ticket 1387: no process for an agent the person switched off
    if (off) throw invalid(AGENT_PRESENCE.offLine(AGENT_CHOICE_LABEL[off as keyof typeof AGENT_CHOICE_LABEL] ?? off));
    await loginEnvReady(); // IDX-96: every driver (Claude, Gemini ACP, agy) spawns with the merged login env
    const cliPath = await this.ensureCli(session.kind);
    let existing = this.live.get(session.id);
    if (existing && cliPath !== undefined && existing.cliPath !== cliPath) {
      // The CLI moved (Settings ▸ Claude Code path, or a fresh install): a new driver spawns the new one.
      await this.stop(session.id);
      existing = undefined;
    }
    const entry = existing ?? this.attach(session.id, this.withShipHold(session.id, this.factoryFor(session.kind)(session.id)));
    // Ticket 1875: a driver used again starts another process: what the last one said no longer counts.
    if (existing) { this.apply(session.id, { type: 'processStarted' }); existing.run = this.facts(session.id).run; }
    entry.cliPath = cliPath;
    const { opts, claudeRules, mem } = this.baseStartOptions(session);
    try {
      // IDX-68 defence in depth: every launch (start, resume, fork, eager) re-checks a metered account's confirm.
      this.deps.profiles.requireConsent(session.profileId, session.projectId, false);
      // A locked or unavailable secret store fails the launch.
      entry.launchedAs = session.profileId; // ticket 1647: the same account the env below is resolved for
      await this.applyAccount(session, opts);
      // IDX-157/158: the CLI this spawns is labelled with the chat (Settings ▸ Diagnostics ▸ Running now).
      // IDX-157: make room first, so the cap holds even while this one starts.
      if (!existing) {
        await this.enforceCap(session.id);
        this.deps.lifecycle?.agentStarting?.({ sessionId: session.id }); // IDX-1446: after making room, before the CLI starts; never blocks
      }
      const ctx = { sessionId: session.id, kind: (session.kind === 'acp' ? 'other' : session.kind === 'gemini' ? 'gemini' : session.kind === 'grok' ? 'grok' : session.kind === 'cursor' ? 'cursor' : session.kind === 'kimi' ? 'kimi' : session.kind === 'codex' ? 'codex' : session.kind === 'opencode' ? 'opencode' : session.kind === 'dsh' ? 'dsh' : 'claude') as ChildKind };
      if (from.kind === 'resume' && session.kind === 'claude') {
        // IDX-1519: Claude Code restores the session's earlier spend into a resumed call's totals; the reply's cost is the total minus it.
        const prior = this.store.lastTotalCost(session.id);
        if (prior !== undefined) opts.priorTotalCostUsd = prior;
        // IDX-1736: the person moved this chat to another account (setAccount); Claude Code 2.1.341+ stops such a resume without the flag.
        if (this.movedByPerson(session) || this.allowOnce.has(session.id)) opts.allowAccountSwitch = true;
      }
      if (from.kind === 'resume') await procContext.run(ctx, () => entry.driver.resume({ ...opts, providerSessionId: from.providerSessionId, fork: from.fork, ...(from.at ? { resumeAt: from.at } : {}) }));
      else await procContext.run(ctx, () => entry.driver.start(opts));
      entry.compactWindow = opts.chatOptions?.autoCompactWindow;
      if (claudeRules && claudeRules.text !== '') this.deps.rules?.recordSent(session.id, claudeRules.text, claudeRules.ruleIds);
      if (mem?.channel === 'system-prompt') this.rememberGiven(session.id, session.kind, mem);
      this.touch(session.id);
      try { this.turnSnaps.baseline(this.turnOwner(session)); } catch (err) { this.deps.log('baseline snapshot failed', err); } // IDX-625
      this.captureModels(entry.driver, session.projectId, session.profileId);
      if (this.wantsPhone(this.get(session.id))) void this.applyPhone(session.id, true);
    } catch (err) {
      if (!existing) {
        entry.detach();
        this.live.delete(session.id);
        this.emitLive(session.id);
      }
      throw err;
    }
  }

  /** Subscribes the host to every contract event of a driver; `detach` removes exactly these listeners. */
  private attach(sessionId: string, driver: SessionDriver): LiveDriver {
    const ev = driver.events;
    const deltas = new DeltaBatcher((d) => this.deps.broadcast('session.event', { sessionId, event: d }), PERF.deltaBatchMs);
    this.apply(sessionId, { type: 'processStarted' });
    const entry: LiveDriver = { driver, detach: () => undefined, paused: false, deltas, run: this.facts(sessionId).run };
    const on = <K extends keyof DriverEvents>(name: K, apply: (...args: DriverEvents[K]) => void): (() => void) => {
      const listener = (...args: DriverEvents[K]): void => {
        if (STATUS_EVENTS.has(name) && isStale(this.facts(sessionId), entry.run)) return; // ticket 1875: an older process (IDX-1866)
        this.guard(sessionId, name, () => apply(...args));
      };
      // EventEmitter<T>'s overloads cannot be satisfied through a generic K; the listener type is exact per K.
      ev.on(name, listener as never);
      return () => { ev.off(name, listener as never); };
    };
    const offs = [
      on('message', (m) => { this.touch(sessionId); this.notePromptStarted(sessionId, m); this.onMessage(sessionId, m, entry.launchedAs); }),
      on('delta', (d) => {
        if (d.kind !== 'thinking') this.noteTurnRan(sessionId);
        this.firstToken(sessionId);
        this.turnSnaps.activity(sessionId);
        this.partials.delta(sessionId, d, this.deps.now(), (mid) => this.store.getMessage(mid) !== undefined);
        deltas.push(d);
      }),
      on('permission', (p) => {
        try { this.onPermission(sessionId, p, entry.run); } catch (err) { this.refuseUnsaved(sessionId, driver, p, err); }
      }),
      on('messageReturned', (m) => this.returnShown(sessionId, m)),
      on('permissionResolved', (r) => this.onPermissionResolved(sessionId, r.id, r.resolvedAs)),
      on('status', (st) => {
        this.touch(sessionId);
        const was = this.store.getSession(sessionId)?.status;
        const selfStarted = this.facts(sessionId).origin === undefined;
        if (st.status === 'working' && was !== 'working' && was !== 'needs_you') this.turnFrom.set(sessionId, this.store.listMessages(sessionId, { limit: 1 }).at(-1)?.id);
        if (st.status === 'error') { this.noteAccountRefused(sessionId, entry, st.detail); this.noteSignInRefused(sessionId, st.detail); }
        const { run } = entry;
        // ticket 1972: the wait is registered BEFORE the error is applied, so attention and alerts know the app is handling it.
        // The words are the ones that will be stored (`apply` redacts them), which is what the wait checks again when it ends.
        if (st.status === 'error') this.notePassingError(sessionId, st.stop?.kind, st.detail === undefined ? undefined : redactCliOutput(st.detail));
        this.apply(sessionId,
          st.status === 'working' ? { type: 'turnStarted', run, attention: st.attention }
            : st.status === 'needs_you' ? { type: 'turnBlocked', run, attention: st.attention }
              : st.status === 'error' ? { type: 'turnFailed', run, attention: st.attention, error: st.detail, stop: st.stop }
                : { type: 'turnEnded', run, outcome: st.status, attention: st.attention });
        // IDX-839: a working CLI's own words about a quiet turn ("Still waiting on Gemini. It retries quietly when it is rate-limited") used to
        // stop here (only an error keeps its detail). They reach the chat's live line now, until the CLI's next output.
        if (st.status === 'working' && st.detail !== undefined && st.detail.trim() !== '') this.emit(sessionId, { type: 'activity', activity: { kind: 'note', text: st.detail } });
        // ticket 1959: a turn that stopped at a limit of its own, or ended with no reply, says so in the chat: it never looks simply done.
        if (st.status === 'done' && st.detail?.trim() && (was === 'working' || was === 'needs_you')) {
          this.addRow(sessionId, { id: newId(), sessionId, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', title: st.detail, tone: 'warning' }] });
        }
        // ticket 1959: a turn the agent started by itself that went through: the account has room, so the limit wait has nothing left to do.
        const wentThrough = selfStarted && (st.status === 'done' || st.status === 'idle') && (was === 'working' || was === 'needs_you') && this.turnWentThrough(sessionId);
        if (wentThrough) {
          try { this.deps.limitResume?.turnStarted(sessionId); } catch (e) { this.deps.log(`limit resume hook failed: ${(e as Error).message}`); }
        }
        // IDX-1899: looked at before the queued messages go back to the box (a waiting message of the person's means they decide what is next).
        // Only a turn that ran and ended well starts the count again: a CLI that reports idle while it starts must not.
        if ((st.status === 'done' || st.status === 'idle') && (was === 'working' || was === 'needs_you')) this.passing.reset(sessionId);
        // A late report that did not leave the chat in error leaves no wait behind.
        else if (st.status === 'error' && this.store.getSession(sessionId)?.status !== 'error') this.passing.cancel(sessionId);
        // IDX-199: the turn is over: what IDX held for an agent that cannot take a message mid-turn goes now; a dead agent gives it back.
        // With a carry-on coming, what IDX itself holds stays queued and goes after it.
        if (st.status === 'error') this.returnQueued(sessionId, SENDING.returned.exited, this.passing.isWaiting(sessionId));
        else if (st.status !== 'working' && st.status !== 'needs_you' && !wentThrough && this.atPlanLimit(sessionId)) void this.pauseForLimit(sessionId).catch((err: unknown) => this.deps.log(`messages of ${sessionId} not paused at the limit`, err));
        else if (st.status !== 'working' && st.status !== 'needs_you') void this.dispatchHeld(sessionId);
        // IDX-63: a turn IDX ran is over: remember where the transcript stands (outside changes show as a moved leaf).
        // IDX-625: the turn's end snapshot (every CLI); a wait on a permission is still the same turn.
        if (st.status === 'idle' || st.status === 'done' || st.status === 'error') {
          this.partials.clear(sessionId);
          this.workerBatch.endTurn(sessionId);
          const ended = this.turnSnaps.endTurn(sessionId);
          this.snapshots.drop(sessionId);
          // IDX-1166 (decision 12): a CLI that reported no file edits still gets its turn's files, read from the shadow store.
          if (ended) this.lookForFiles(sessionId, ended.then((r) => (r ? this.noteSnapshotFiles(sessionId, r.messageId) : undefined)));
        }
        // ticket 1915: a permission card is not the end of the turn: nothing is read back until it ends.
        if ((was === 'working' || was === 'needs_you') && st.status !== 'working' && st.status !== 'needs_you') void this.recordMark(sessionId, st.status !== 'error');
        if (was === 'working' && st.status !== 'working') {
          this.scheduleCliTitle(sessionId);
          try { this.deps.memory?.schedule(sessionId); } catch (err) { this.deps.log(`memory record for ${sessionId} dropped`, err); } // IDX-460: after the turn, never in its way
          try { this.considerMemory(sessionId); } catch (err) { this.deps.log(`memory suggestions for ${sessionId} dropped`, err); }
          try { this.deps.contextChanges?.schedule(sessionId, 'turn'); } catch (err) { this.deps.log(`context snapshot for ${sessionId} dropped`, err); }
        }
      }),
      on('messageRemoved', (r) => {
        this.partials.drop(sessionId, r.id);
        this.records.removed(r.id);
        this.emit(sessionId, { type: 'message_removed', messageId: r.id });
        // IDX-199: withdrawn by the user = gone; any other removal means the agent never read it: it comes back, never dropped.
        if (this.withdrawn.has(r.id)) return;
        if (this.store.outboxReturn(r.id, SENDING.returned.exited)) this.giveBack(sessionId, r.id);
      }),
      on('providerSession', (e) => { this.update(sessionId, { providerSessionId: e.providerSessionId }); }),
      on('init', (info) => {
        this.deps.log(`session ${sessionId}: claude ${info.claudeCodeVersion}, model ${info.model}`);
        this.syncGeminiModel(sessionId, info.model);
      }),
      on('checkpoint', (c) => {
        const message = this.store.setCheckpoint(c.messageId, c.checkpointId);
        if (message?.sessionId === sessionId) this.emit(sessionId, { type: 'message', message });
      }),
      on('paused', () => {
        entry.paused = true;
        this.emitLive(sessionId);
        this.apply(sessionId, { type: 'processPaused', run: entry.run });
        this.setPhone(sessionId, { status: 'off' });
      }),
      on('failure', (f) => {
        if (this.store.getSession(sessionId)?.status === 'working') this.diedIdle.delete(sessionId); else this.diedIdle.add(sessionId);
        this.deps.metrics?.count('errors.session');
        this.deps.recordError?.(f.message, sessionId);
        this.deps.incident?.('send-failed', `failure.${failureClassOf(f)}`, { sessionId, projectId: this.store.getSession(sessionId)?.projectId });
        this.noteCliLimit(sessionId, f);
        this.noteAccountRefused(sessionId, entry, f.message);
        this.noteSignInRefused(sessionId, f.message);
        this.apply(sessionId, { type: 'processFailed', run: entry.run, error: f.message });
        this.emitLive(sessionId);
        this.setPhone(sessionId, { status: 'off' }); // the CLI (and its Remote Control link) is gone
        void this.forgetRejectedModel(sessionId, f.message);
      }),
      on('fileWillChange', (e) => { this.snapshots.fileWillChange(sessionId, e.path); this.noteEdit(sessionId); }),
      // IDX-209: a Diagnostics line for every osascript attempt (never the command itself: it may hold private text).
      on('automationAttempt', (e) => { this.deps.log(PERMISSIONS.automationGuard.diagnosticsLine(e.blocked)); }),
      // IDX-916: Claude ran a risky call in Bypass without a card: a line in the chat, and the person is told (phone, email, log).
      // IDX-1729: a kill IDX could not evaluate ran in Bypass: a quiet audit row, the same as the other CLIs write.
      on('selfKillUnsure', (e) => { try { this.deps.approvals?.selfKillUnsure?.(sessionId, { id: e.toolUseId ?? newId(), tool: e.tool, input: e.input }); } catch (err) { this.deps.log(`self-kill audit for ${sessionId} failed`, err); } }),
      on('bypassRan', (e) => { this.noteBypassRan(sessionId, e.toolUseId ?? newId(), e.tool, e.input, e.notices as BypassNotice[]); }),
      on('activity', (activity) => {
        this.apply(sessionId, { type: 'compactionChanged', run: entry.run, on: activity.kind === 'compacting' });
        this.emit(sessionId, { type: 'activity', activity });
      }),
      // IDX-1886: a heartbeat is proof of life for the status line and the Stuck rules. No row.
      on('alive', () => { this.store.updateSession(sessionId, { lastEventAt: this.deps.now() }); this.emit(sessionId, { type: 'alive' }); }),
      on('turnUsage', (usage) => { this.emit(sessionId, { type: 'turn_usage', usage }); }),
      on('apiUsage', (u) => { this.recordApiUsage(sessionId, u); }),
      // IDX-401: the CLI's predicted next messages, shown as chips only while the Labs switch is on for this project (checked now, not at chat start).
      on('suggestions', (list) => { this.noteSuggestions(sessionId, list); }),
      // IDX-78: the chat's account learns its usage / plan from this CLI (never polled).
      // Ticket 1647: saved under the account this CLI was launched with, never the chat's account at the moment the event arrives.
      on('usage', (info) => { this.deps.accountSignals?.usage(entry.launchedAs ?? this.get(sessionId).profileId, info); }),
      on('account', (info) => { this.deps.accountSignals?.account(entry.launchedAs ?? this.get(sessionId).profileId, info); }),
    ];
    entry.detach = () => { for (const off of offs) off(); deltas.flush(); deltas.dispose(); this.partials.clear(sessionId); };
    this.live.set(sessionId, entry);
    this.noteStartedWith(sessionId);
    this.liveSince.set(sessionId, this.deps.now()); // IDX-235: jobs the agent scheduled before this CLI started died with the old one
    this.emitLive(sessionId);
    if (this.store.getSession(sessionId)?.kind === 'grok') this.startWakePoll();
    return entry;
  }

  /** ticket 1874: a user message is stored and its record on the way leaves in one write; a row that could not be written keeps the record. */
  private storeSent(message: Message): Message {
    const written = (): boolean => !this.unsaved.has(message.id);
    return this.records.claim(message.sessionId, message, () => {
      const saved = this.saveMessage(message);
      if (written()) { try { this.store.outboxRemove(message.id); } catch (err) { this.deps.log(`could not clear the queued copy of ${message.id}`, err); } }
      return saved;
    }, written);
  }

  /** `message` events are upserts by id; partial (still streaming) ones are broadcast only. */
  private onMessage(sessionId: string, raw: DriverMessage, launchedAs?: string): void {
    const m: DriverMessage = { ...raw, parts: this.stopWords(sessionId, this.store.hider.parts(raw.parts)) }; // ticket 1909: also for a step still running, which is shown but not stored
    // ticket 823: the prompt this send created says it came from the phone.
    const fromPhone = m.role === 'user' && !m.partial && this.phonePrompt.delete(sessionId);
    // ticket 1758: the person's own words are marked (a queued one keeps the mark when the CLI delivers it).
    if (m.role === 'user' && !m.partial && this.personPrompt.delete(sessionId)) { this.personMsgs.add(m.id); if (this.personMsgs.size > 2000) this.personMsgs.delete(this.personMsgs.values().next().value as string); }
    const fromPerson = m.role === 'user' && this.personMsgs.has(m.id);
    // ticket 1648: a limit notice the CLI wrote (Claude's rate_limit_event) belongs to the account that CLI was started with.
    const limitOwner = launchedAs ?? this.limitAccountOf(sessionId);
    const owned = limitOwner ? m.parts.map((p) => (p.type === 'notice' && p.kind === 'limit' ? { ...p, accountId: (p as { accountId?: string }).accountId ?? limitOwner } : p)) : m.parts;
    const message: Message = {
      id: m.id, sessionId, role: m.role, parts: this.stampUsage(sessionId, m.id, fromPhone || fromPerson ? owned.map((p) => (p.type === 'text' ? { ...p, ...(fromPhone ? { via: 'phone' as const } : {}), by: 'person' as const } : p)) : owned), ts: m.ts,
      ...(m.queued ? { queued: true } : {}),
      ...(m.parentToolUseId ? { parentToolUseId: m.parentToolUseId } : {}),
    };
    // IDX-1166: a user message that waited for its note or carried line comments shows them (they were set before it reached here).
    if (m.role === 'user' && !m.partial) {
      const extra = this.pendingParts.get(m.id);
      const comments = this.reviewParts(sessionId, m.id);
      if (extra) message.parts = [...extra, ...message.parts];
      if (comments.length > 0) message.parts = [...message.parts.filter((p) => p.type !== 'review_comments'), ...comments];
      if (extra && !m.queued) this.pendingParts.delete(m.id);
    }
    // Partial (streaming) and queued (not yet delivered, IDX-63) messages are shown, never stored.
    let unwritten = false;
    if (m.partial && !m.queued) this.partials.set(message); else this.partials.drop(sessionId, m.id);
    if (m.queued) {
      // IDX-199: written down the moment it is accepted, removed the moment the agent has read it.
      const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
      const images = m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : []));
      try {
        this.records.claim(sessionId, m, () => this.store.outboxAdd({ id: m.id, sessionId, text, images, delivery: m.queuedAs === 'now' ? 'now' : 'queue', heldBy: 'cli', state: 'queued', createdAt: this.store.outboxGet(m.id)?.createdAt ?? m.ts }));
      } catch (err) { this.noteUnsaved(m.id, err); unwritten = true; } // ticket 1867: still shown
      message.queuedAs = m.queuedAs ?? 'next';
      message.heldBy = 'cli';
      if (m.queuePosition !== undefined) message.queuePosition = m.queuePosition;
    } else if (!m.partial && m.role === 'user') {
      // IDX-739: it waited in the outbox (sent mid-run) and the agent has it now: the chat says "Delivered".
      try {
        if (this.store.outboxGet(m.id)) message.delivered = true;
      } catch (err) { this.deps.log(`could not read the queued copy of ${m.id}`, err); }
    }
    const out = unwritten ? withNotSaved(message) : m.partial || m.queued ? message : m.role === 'user' ? this.storeSent(message) : this.saveMessage(message);
    if (m.role === 'user' && !m.partial && !m.queued && !m.parentToolUseId) this.lastPrompt.set(sessionId, m.id);
    else if (turnRan(m)) this.noteTurnRan(sessionId);
    // ticket 1867: shown first, so a write that fails below never hides the message.
    this.emit(sessionId, { type: 'message', message: out });
    this.store.updateSession(sessionId, { lastEventAt: this.deps.now() });
    if (!m.partial && !m.queued && m.role === 'assistant' && m.parentToolUseId === undefined && m.limitRuledOut !== true) this.noteSpokenLimit(sessionId, out);
    this.noteStep(sessionId, m);
    // IDX-653: a message you sent or a reply with text is real activity (the sidebar's Activity order); a stream delta, a queued line or a tool step is not.
    if (!m.partial && !m.queued && isActivityMessage(out)) this.update(sessionId, { lastActivityAt: this.deps.now() });
    if (!m.partial && !m.queued) { this.trackTurn(sessionId, out); this.countMessage(sessionId, out); this.ledgerTurn(sessionId, out); this.noteAnswered(sessionId, out); this.jobs.observe(sessionId, out); this.labeler.schedule(sessionId); this.smartTitles.note(sessionId); }
    if (!m.partial && !m.queued && out.parts.some((p) => p.type === 'notice' && p.kind === 'compact')) {
      try { this.deps.contextChanges?.schedule(sessionId, 'compaction'); } catch (err) { this.deps.log(`context snapshot for ${sessionId} dropped`, err); }
      // ticket 1936: Claude has the rules in its system prompt; the others got them in a message the compaction may have dropped.
      const kind = this.store.getSession(sessionId)?.kind;
      if (kind && channelFor(kind) === 'first-turn') this.deps.rules?.markDue?.(sessionId);
    }
  }

  /**
   * IDX-1627: a background job failed. `judgeJobFailure` decides (one place): a restart ends it quietly ("Stopped by restart"); a chat that is
   * working, or has a helper running, or whose agent wakes to read the result handles it itself (quiet "Failed" mark, nothing counted); only an
   * idle chat whose agent did not take the result asks for the person, after `deliveryWaitMs` to let its CLI wake it.
   */
  private jobFailed(sessionId: string, task: Extract<Message['parts'][number], { type: 'task' }>): void {
    if (this.store.getSession(sessionId)?.handoff) return; // ticket 1986: the CLI in the terminal has the result; the row says Failed
    const s = this.store.getSession(sessionId);
    if (!s) return;
    const endedAt = task.endedAt ?? this.deps.now();
    const facts = (cur: Session, waited: boolean): Parameters<typeof judgeJobFailure>[0] => ({
      endedByRestart: this.stopping || cur.restartInterrupt !== undefined || !this.isLive(sessionId) || endedByRestartText(task.error, [AGENT_RUNS.restartReason, TASK_ENDS.cliEnded, 'Claude Code restarted']),
      chatWorking: cur.status === 'working' || cur.status === 'needs_you',
      helperRunning: (this.jobs.runningBySession().get(sessionId)?.helpers ?? 0) > 0,
      agentTookIt: waited && (this.facts(sessionId).began ?? 0) >= endedAt,
      exitKnown: task.detached !== true,
    });
    const first = judgeJobFailure(facts(s, false));
    if (first === 'stopped_by_restart') { this.jobs.stamp(sessionId, task.taskId, { status: 'stopped', error: JOB_FAILURE.copy.stoppedByRestart }); return; }
    if (first !== 'needs_you') return;
    const wait = Number(process.env['IDX_JOB_FAILURE_WAIT_MS']);
    const timer = setTimeout(() => {
      this.failureTimers.delete(task.taskId);
      const cur = this.store.getSession(sessionId);
      if (!cur || cur.archived) return;
      const verdict = judgeJobFailure(facts(cur, true));
      if (verdict === 'stopped_by_restart') { this.jobs.stamp(sessionId, task.taskId, { status: 'stopped', error: JOB_FAILURE.copy.stoppedByRestart }); return; }
      if (verdict !== 'needs_you') return;
      const name = this.jobs.nameOf(sessionId, task);
      if (this.deps.attention.raise(cur, 'error', JOB_FAILURE.line(name), task.taskId, name)) this.jobs.stamp(sessionId, task.taskId, { needsYou: true });
    }, Number.isFinite(wait) && wait >= 0 ? wait : JOB_FAILURE.deliveryWaitMs);
    timer.unref?.();
    this.failureTimers.set(task.taskId, timer);
  }

  /** The newest tool step of a running turn, in words, so a phone's Working row can say what is happening. Sent to phones as the chat's own update, only when the step changed. */
  private noteStep(sessionId: string, m: DriverMessage): void {
    // A step that runs is still `partial` (the agent closes the message when the step's result is there): waiting for the whole one said the last step, never this one.
    if (m.queued || m.role !== 'assistant' || this.facts(sessionId).since === undefined) return;
    const use = [...m.parts].reverse().find((p) => p.type === 'tool_use');
    if (!use || use.type !== 'tool_use') return;
    const step = stepTitleNow(use.name, use.input);
    try {
      const seen = this.apply(sessionId, { type: 'stepSeen', step });
      if (seen.changed) this.emit(sessionId, { type: 'session', session: seen.session });
    } catch { /* the chat is gone: nothing to tell */ }
  }

  /** Ticket 1649: a failed turn whose words say the CLI will not use this account's plan. Saved under the account the CLI was launched with. */
  private noteAccountRefused(sessionId: string, entry: LiveDriver, message: string | undefined): void {
    if (!message || !ACCOUNT_REFUSED.pattern.test(message)) return;
    try { this.deps.accountSignals?.refused?.(entry.launchedAs ?? this.get(sessionId).profileId, redactCliOutput(message)); }
    catch (err) { this.deps.log(`session ${sessionId}: account refusal note failed`, err); }
  }

  /** IDX-370: a finished assistant reply with real text proves the account works: the plan-limit verdict stored before it no longer stands. */
  private noteAnswered(sessionId: string, message: Message): void {
    if (message.role !== 'assistant' || message.parentToolUseId || !this.deps.accountSignals?.answered || !isRealReply(message.parts)) return;
    const session = this.store.getSession(sessionId);
    if (session) this.deps.accountSignals.answered(this.live.get(sessionId)?.launchedAs ?? session.profileId, message.ts);
  }

  /**
   * IDX-155: a turn's usage records the account it ran on and its model: the one the CLI reported, else the chat's
   * explicit model at that turn (an "agent picks" alias is not a model and is left out).
   */
  private stampUsage(sessionId: string, messageId: string, parts: DriverMessage['parts']): DriverMessage['parts'] {
    if (!parts.some((p) => p.type === 'usage' || p.type === 'worked')) return parts;
    const session = this.store.getSession(sessionId);
    if (!session) return parts;
    // ticket 1380: the turn's own start (its chip then), never the chip now: a model picked later must not name this reply.
    const ran = this.turnRanWith.get(sessionId);
    const sentModel = ran ? ran.model : session.model;
    const chatModel = sentModel !== undefined && !isAgentDefault(sentModel) ? sentModel : undefined;
    const up = parts.find((p) => p.type === 'usage');
    const reported = up?.type === 'usage' ? up.model : undefined;
    return parts.map((p) => {
      // ticket 1380: the turn's Worked record names its model too (agents that report no usage, like Cursor, still name the reply).
      if (p.type === 'worked') { const model = p.model ?? reported ?? chatModel; return model === undefined ? p : { ...p, model }; }
      if (p.type !== 'usage') return p;
      const model = p.model ?? chatModel;
      // ticket 166: the request stays beside the real model (the chip's value, an agent-picks alias included).
      const requestedModel = p.requestedModel ?? sentModel ?? (session.kind === 'gemini' ? MODELS.autoAlias : session.kind === 'grok' ? undefined : MODELS.defaultAlias);
      // ticket 202: the turn records the effort / fast mode / output style the chat had (Claude), only when one was chosen.
      // Ticket 499: a Grok turn already carries the effort its driver read back from Grok (own default included), so only Claude is filled in here.
      const co = session.kind === 'claude' ? (ran ? ran.chatOptions : session.chatOptions) : undefined;
      // ticket 1860: only the id the CLI itself reported says which model an alias is; the chat's chip value is no answer.
      const previousModel = session.kind === 'claude' && p.model !== undefined && this.deps.settings
        ? noteModelAlias(this.deps.db, this.deps.settings, { profileId: p.profileId ?? session.profileId, requested: requestedModel, model: p.model, messageId, now: this.deps.now() })
        : undefined;
      return { ...p, profileId: p.profileId ?? session.profileId, ...(model === undefined ? {} : { model }), ...(requestedModel === undefined ? {} : { requestedModel }),
        ...(previousModel === undefined ? {} : { previousModel }),
        ...(co?.effort === undefined || p.effort !== undefined ? {} : { effort: co.effort }),
        ...(co?.fastMode !== true || p.fastMode !== undefined ? {} : { fastMode: true }),
        ...(co?.outputStyle === undefined || co.outputStyle === 'default' || p.outputStyle !== undefined ? {} : { outputStyle: co.outputStyle }) };
    });
  }

  /**
   * ticket 166: a Gemini chat shows the model its CLI really runs. The CLI takes a model by set_model; when it did not
   * take the chat's one (not listed, refused), the chat's model becomes what runs, so the chip never names a model that is
   * not answering. (Claude keeps its alias: the SDK reports a resolved id for it, not a refusal.)
   */
  private syncGeminiModel(sessionId: string, running: string): void {
    const s = this.store.getSession(sessionId);
    // IDX-459: a Cursor chat always shows the model it really runs (IDX switched it off Cursor's router before the first prompt).
    if (s && s.kind === 'cursor' && running !== '' && s.model !== running) {
      this.deps.log(`session ${sessionId}: cursor runs ${running}`);
      this.update(sessionId, { model: running });
      return;
    }
    if (!s || s.kind !== 'gemini' || running === '' || s.model === undefined || isAgentDefault(s.model) || s.model === running) return;
    this.deps.log(`session ${sessionId}: gemini runs ${running}, not ${s.model}; the chat now shows ${running}`);
    this.update(sessionId, { model: running });
  }

  /** IDX-67: send → first streamed token, once per send (a missing delta stream records nothing). */
  private firstToken(sessionId: string): void {
    const t0 = this.sentAt.get(sessionId);
    if (t0 === undefined || !this.deps.metrics) return;
    this.sentAt.delete(sessionId);
    const ms = this.deps.now() - t0;
    if (ms <= OBSERVABILITY.metrics.firstTokenMaxMs) this.deps.metrics.timing('firstToken', ms);
  }

  /** IDX-1595: one streamed reply of the chat's agent goes into the lasting per-reply record (ids and numbers only; a failure is dropped). */
  private recordApiUsage(sessionId: string, u: ApiUsage): void {
    if (!this.deps.usageMessages) return;
    try {
      const session = this.store.getSession(sessionId);
      if (session) this.deps.usageMessages.api({ id: session.id, kind: session.kind, projectId: session.projectId, profileId: session.profileId }, u);
    } catch (err) { this.deps.log('usage record: a reply could not be recorded', err); }
  }

  /** IDX-496: a finished turn's usage part goes into the ledger (idempotent by message id; counts only). */
  private ledgerTurn(sessionId: string, message: Message): void {
    if ((!this.deps.usage && !this.deps.usageMessages) || message.role === 'user') return;
    const part = message.parts.find((p) => p.type === 'usage');
    if (part?.type !== 'usage') return;
    const session = this.store.getSession(sessionId);
    if (session) this.deps.usage?.recordTurn({ id: session.id, kind: session.kind, projectId: session.projectId, profileId: session.profileId, title: session.title }, message.id, part, message.ts);
    if (session) { try { this.deps.usageMessages?.turn({ id: session.id, kind: session.kind, projectId: session.projectId, profileId: session.profileId }, message.id, part, message.ts); } catch (err) { this.deps.log('usage record: a turn could not be recorded', err); } }
  }

  /** IDX-67: tool calls by name, and a turn's tokens and cost by model, from a completed message. Names only. */
  private countMessage(sessionId: string, message: Message): void {
    const metrics = this.deps.metrics;
    if (!metrics || message.role === 'user' || this.counted.has(message.id)) return;
    this.counted.add(message.id);
    if (this.counted.size > OBSERVABILITY.metrics.seenMessagesMax) {
      const oldest = this.counted.values().next().value;
      if (oldest !== undefined) this.counted.delete(oldest);
    }
    const session = this.store.getSession(sessionId);
    for (const part of message.parts) {
      if (part.type === 'tool_use') metrics.count(`tools.${part.name}`);
      else if (part.type === 'usage') {
        // IDX-155: split by the model that answered the turn (stamped above), else the chat's, else the agent's default.
        const model = part.model ?? session?.model ?? MODELS.defaultAlias;
        metrics.count(`turns.${session?.kind ?? 'unknown'}`);
        metrics.count(`tokens.in.${model}`, part.inputTokens);
        metrics.count(`tokens.out.${model}`, part.outputTokens);
        if (part.costUsd !== null) metrics.count(`cost.${model}`, part.costUsd); // IDX-1167: an unknown cost counts nothing (never 0)
      }
    }
  }

  /**
   * IDX-1166: the turn ended and its CLI did not say which files it changed (no `files_changed` part since the prompt): the files come from
   * the shadow store, as a part marked `source: 'snapshot'` on the turn's summary row (or a row of its own). Nothing when snapshots are off.
   */
  private async noteSnapshotFiles(sessionId: string, promptId: string): Promise<void> {
    const session = this.store.getSession(sessionId);
    if (!session || session.archived) return;
    const prompt = this.store.getMessage(promptId);
    const since = prompt?.ts ?? 0;
    const files = await this.review.snapshotFiles(sessionId, promptId);
    if (!files) return;
    if (this.store.getMessage(`turn:snap:${promptId}`)) return;
    // ticket 1918: with another chat (or you) possibly writing in the folder, what the disk shows is not counted as this chat's.
    const shared = this.turnSnaps.alone(this.turnOwner(session), promptId) ? {} : { shared: true };
    // What the CLI reported covers its edit tools only; the rest the folder shows is added to the turn's list, marked `found`.
    const said = this.store.filesChangedMessages(sessionId).filter((m) => m.ts >= since);
    const last = said.at(-1);
    if (last) {
      const cwd = this.cwdFor(session);
      const key = (path: string): string => canonical(resolve(cwd, path));
      const known = new Set(said.flatMap((m) => m.parts.flatMap((p) => (p.type === 'files_changed' ? p.files.map((f) => key(f.path)) : []))));
      const more = files.filter((f) => !known.has(key(f.path))).map((f) => ({ ...f, found: true, ...shared }));
      if (more.length === 0) return;
      const parts = last.parts.map((p) => (p.type === 'files_changed' ? { ...p, files: [...p.files, ...more] } : p));
      this.emit(sessionId, { type: 'message', message: this.saveMessage({ ...last, parts }) });
      this.noteOutputs(sessionId, more.map((f) => ({ path: f.path })));
      return;
    }
    const part: Part = { type: 'files_changed', files: files.map((f) => ({ ...f, ...shared })), source: 'snapshot' };
    const summary = this.store.listMessages(sessionId, { limit: REVIEW.host.summaryScanMessages }).filter((m) => m.role === 'system' && m.ts >= since && !m.parentToolUseId && m.parts.some((p) => p.type === 'worked' || p.type === 'usage') && !m.parts.some((p) => p.type === 'files_changed')).at(-1);
    const message: Message = summary ? { ...summary, parts: [...summary.parts, part] } : { id: `turn:snap:${promptId}`, sessionId, role: 'system', parts: [part], ts: this.deps.now() };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
    this.noteOutputs(sessionId, files.map((f) => ({ path: f.path })));
  }

  /**
   * Per-turn snapshots: a user message opens a turn; the summary's `files_changed` closes it. Once the
   * snapshots are stored the summary is re-emitted with `diff: true` so the UI offers "Open diff".
   */
  private trackTurn(sessionId: string, message: Message): void {
    if (message.role === 'user') {
      const session = this.store.getSession(sessionId);
      // beginTurn keeps a turn that already captured files, so a queued message folded mid-turn doesn't reset it,
      // and a late one (delivered after the previous result) opens its own turn.
      if (session) this.snapshots.beginTurn(sessionId, this.cwdFor(session));
      // IDX-625: the turn-start snapshot (never awaited). A prompt read while the turn runs belongs to that turn.
      if (session && !message.parts.some((p) => p.type === 'tool_result')) {
        try {
          const midTurn = session.status === 'working' || session.status === 'needs_you';
          if (!midTurn) void this.turnSnaps.endTurn(sessionId); // a turn whose end was never seen closes here
          this.turnSnaps.beginTurn(this.turnOwner(session), message.id);
        } catch (err) { this.deps.log(`turn snapshot start for ${sessionId} failed`, err); }
      }
      return;
    }
    this.turnSnaps.activity(sessionId);
    this.noteSentFiles(sessionId, message);
    if (message.role === 'assistant' && message.parts.some((p) => p.type === 'tool_use' && SNAPSHOTS.editTools.includes(p.name))) this.noteEdit(sessionId);
    const part = message.parts.find((p) => p.type === 'files_changed');
    if (!part || part.type !== 'files_changed' || part.diff === true) return;
    this.noteOutputs(sessionId, part.files.map((f) => ({ path: f.path })));
    void this.snapshots.finishTurn(sessionId, message.id, part.files.map((f) => f.path)).then((ok) => {
      if (!ok) return;
      // Read again: the files found on disk may have joined the list since (ticket 1918).
      const current = this.store.getMessage(message.id) ?? message;
      const parts = current.parts.map((p) => (p.type === 'files_changed' ? { ...p, diff: true } : p));
      const updated = this.store.upsertMessage({ ...current, parts });
      this.emit(sessionId, { type: 'message', message: updated });
    }).catch((err: unknown) => this.deps.log(`turn diff for ${sessionId} failed`, err));
  }

  /** Phase 2: an approval request for one of the app's own read tools, from a chat the app handed its server (by name only). */
  private idxReadTool(sessionId: string, tool: string): string | null {
    if (!this.deps.chatLaunch) return null;
    let session: Session;
    try { session = this.get(sessionId); } catch { return null; }
    const worker = this.workerSessions.has(session.id) || this.deps.orchestration?.isChild?.(session.id) === true;
    const hand = ORCH_MCP.serverAgents.includes(session.kind) || this.deps.toolboxHandsServer?.(session.kind, session.id) === true;
    if (worker || !hand || this.agyAgent(session)) return null;
    const spec = this.deps.chatLaunch(session);
    if (!spec?.idxServer) return null;
    return idxReadToolOf(tool, CLI_BRIDGE.serverName, spec.idxServer.readTools);
  }

  /** ticket 1959: a request that could not be stored (a full disk) would never get a card: it is refused, in words, so the turn ends. */
  private refuseUnsaved(sessionId: string, driver: SessionDriver, p: DriverPermission, err: unknown): void {
    if (this.store.getPermission(p.id)) throw err; // stored: the card is there to answer
    this.deps.log(`session ${sessionId}: a request was not saved and is refused`, err);
    this.deps.onWriteFailed?.();
    // The answer first: on a full disk the row below may not be written either, and the agent must not wait for ever.
    driver.answerPermission(p.id, p.elicitation === undefined ? { decision: 'deny', message: APPROVALS.copy.unsavedDetail } : { decision: 'elicitation', action: 'cancel' });
    try {
      this.addRow(sessionId, { id: newId(), sessionId, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', tone: 'error', title: APPROVALS.copy.unsavedTitle, detail: APPROVALS.copy.unsavedDetail }] });
    } catch (e) { this.deps.log(`session ${sessionId}: the refusal was not written in the chat`, e); }
  }

  private onPermission(sessionId: string, p: DriverPermission, run: number): void {
    const permission: Permission = {
      id: p.id, sessionId, tool: p.tool, input: p.input, suggestions: p.suggestions, ts: this.deps.now(),
      toolUseId: p.toolUseId, allowAlways: p.allowAlways, defaultToNo: p.defaultToNo, isQuestion: p.isQuestion,
      ...(p.title === undefined ? {} : { title: p.title }),
      ...(p.description === undefined ? {} : { description: p.description }),
      ...(p.displayName === undefined ? {} : { displayName: p.displayName }),
      ...(p.blockedPath === undefined ? {} : { blockedPath: p.blockedPath }),
      ...(p.decisionReason === undefined ? {} : { decisionReason: p.decisionReason }),
      ...(p.elicitation === undefined ? {} : { elicitation: p.elicitation }),
      ...(p.autoModeUnchecked === true ? { autoModeUnchecked: true } : {}),
      ...(p.worker ? { worker: p.worker } : {}),
    };
    // ticket 1956: no "Always allow Edit" on a card that deletes or moves. A card held in Run without asking keeps its own held key.
    if (permission.allowAlways && moreThanAnEdit(permission.tool, permission.input) && this.get(sessionId).permissionMode !== 'bypass') permission.allowAlways = false;
    const earlier = this.store.getPermission(permission.id);
    if (earlier) { this.onPermissionRevised(sessionId, earlier, p); return; }
    if (permission.elicitation === undefined && isWorkerStartTool(permission.tool)) {
      const seen = this.workerBatch.see(sessionId, permission.id);
      if (seen === 'allow') {
        this.store.insertPermission(permission);
        void this.answerPermission(sessionId, permission.id, 'allow').catch((err) => this.deps.log(`worker batch allow failed for ${sessionId}`, err));
        return;
      }
      if (seen === 'fold') {
        this.store.insertPermission(permission);
        return;
      }
      permission.description = permission.description ? `${permission.description}\n${LEAD.batchCard}` : LEAD.batchCard;
    }
    this.store.insertPermission(permission);
    // The app's own reading tools never get a card, in any mode; the decision line names which rule allowed it:
    // IDX-920 past chats (each read already shows as its own line; Settings switch), and IDX-1271 the app's agent server read tools
    // (only for chats the app handed the server; every call is in Settings > Connections > Agent activity; Claude's SDK pre-allows the same).
    const ownRead = permission.elicitation !== undefined ? null
      : isRecallTool(permission.tool, CLI_BRIDGE.serverName) && (this.pastChatsOn?.() ?? false) ? APPROVAL_CARD.copy.rule.pastChats
      : ((t) => (t ? `${CLI_BRIDGE.serverName}: ${t}` : null))(this.idxReadTool(sessionId, permission.tool));
    if (ownRead) {
      void this.answerPermission(sessionId, permission.id, 'allow', { rule: ownRead }).catch((err) => this.deps.log(`own read tool allow failed for ${sessionId}`, err));
      return;
    }
    // An answers-only run: a safe read is allowed, a write is refused with a line in the answer, before Run without asking can allow it.
    // A question, or a read that is not safe, falls through to the chat's own mode. Nothing here draws a card.
    let answers: 'allow' | 'refuse' | 'ask' | null = null;
    try { answers = this.deps.answersOnly?.(sessionId, permission.tool, permission.input) ?? null; } catch (err) { this.deps.log(`answers-only check failed for ${sessionId}`, err); answers = 'refuse'; }
    const answersAct = answers ? answersOnlyAction(answers) : 'next';
    if (answersAct === 'allow') {
      void this.answerPermission(sessionId, permission.id, 'allow', { rule: TRY_N_WAYS.copy.answersOnlyRule }).catch((err) => this.deps.log(`answers-only allow failed for ${sessionId}`, err));
      return;
    }
    if (answersAct === 'deny') {
      void this.answerPermission(sessionId, permission.id, 'deny', { rule: TRY_N_WAYS.copy.answersOnlyRule }).catch((err) => this.deps.log(`answers-only refuse failed for ${sessionId}`, err));
      this.addRow(sessionId, {
        id: `answers-only-${permission.id}`, sessionId, role: 'assistant', ts: this.deps.now(),
        parts: [{ type: 'text', text: TRY_N_WAYS.copy.writeRefused }],
      });
      return;
    }
    // IDX-660 / IDX-739: a Bypass chat's request is answered Allow once here, with no card, unless it is on the held list (then the
    // card below waits for the person and says why). A quiet line in the turn names what was allowed (not for plain reads and edits).
    let bypass: false | 'quiet' | 'noted' = false;
    try { bypass = permission.elicitation === undefined ? (this.deps.approvals?.bypassAllows?.(sessionId, permission) ?? false) : false; } catch (err) { this.deps.log(`approvals bypass check failed for ${sessionId}`, err); }
    if (bypass) {
      let notices: BypassNotice[] | undefined;
      try { notices = this.deps.approvals?.noticesOf?.(permission.id); } catch { notices = undefined; }
      if (bypass === 'noted') this.emitBypassLine(sessionId, permission, notices);
      // IDX-916: a plan approved by Bypass leaves plan mode straight back into Bypass.
      // IDX-1183: a noted Bypass answer has its Bypass line above; a quiet one (a routine command) stays without a row (IDX-941), its record is in the approvals log.
      const extra = permission.tool === APPROVALS.planTool ? { mode: 'bypass' as const } : undefined;
      void this.answerPermission(sessionId, permission.id, 'allow', extra).catch((err) => this.deps.log(`bypass allow failed for ${sessionId}`, err));
      return;
    }
    // ticket 1956: what the person said to always allow in this chat is answered Allow once here. No card, no row.
    if (this.allowedBefore(sessionId, permission)) {
      void this.answerPermission(sessionId, permission.id, 'allow').catch((err) => this.deps.log(`always-allow answer failed for ${sessionId}`, err));
      return;
    }
    // ticket 190: the judge decides whether this waits, counts down or is answered at once; a failure never blocks the card.
    let plan: { autoAllowAt?: number } = {};
    // IDX-234: an MCP elicitation is never judged, timed out or auto-answered: only the person answers it.
    try { if (permission.elicitation === undefined) plan = this.deps.approvals?.plan(sessionId, permission) ?? {}; } catch (err) { this.deps.log(`approvals plan failed for ${sessionId}`, err); }
    this.askedInput.set(permission.id, permission.input);
    this.emit(sessionId, { type: 'permission', permission: { ...this.withRisk(permission), ...(plan.autoAllowAt === undefined ? {} : { autoAllowAt: plan.autoAllowAt }) } });
    this.apply(sessionId, { type: 'permissionAsked', run });
    // IDX-742: a non-critical question or plan may be answered with its recommended option while the person is away (Labs switch); never a form, a tool approval or a held request.
    try { if (permission.elicitation === undefined) this.deps.approvals?.watchAway?.(sessionId, permission); } catch (err) { this.deps.log(`approvals away watch failed for ${sessionId}`, err); }
  }

  /** ticket 1956. Claude keeps its own rules; a question, plan or form is never answered from memory. Any failure shows the card. */
  private allowedBefore(sessionId: string, permission: Permission): boolean {
    if (!permission.allowAlways || permission.isQuestion === true || permission.elicitation !== undefined) return false;
    try {
      const session = this.get(sessionId);
      if (session.kind === 'claude') return false;
      if (this.deps.approvals?.mayRepeat?.(sessionId, permission.tool, permission.input) === false) return false;
      return alwaysAllowed(this.store, sessionId, session.kind, this.cwdFor(session), permission);
    } catch (err) {
      this.deps.log(`always-allow check failed for ${sessionId}`, err);
      return false;
    }
  }

  /**
   * IDX-1002: the same request again, now with the real command. A still-open card is updated. One Bypass already answered
   * is not asked again; a destructive command raises the usual Bypass notice and the audit row is rewritten.
   */
  private onPermissionRevised(sessionId: string, earlier: Permission, next: DriverPermission): void {
    const stored = this.store.replacePermissionInput(next.id, next.input);
    const wasPending = earlier.input !== null && typeof earlier.input === 'object' && (earlier.input as { commandPending?: unknown }).commandPending === true;
    if (earlier.resolvedAs !== undefined) {
      if (!wasPending) return;
      let notices: BypassNotice[] | undefined;
      try { notices = this.deps.approvals?.revealCommand?.(sessionId, next.id, next.tool, next.input); } catch (err) { this.deps.log(`approvals reveal failed for ${sessionId}`, err); }
      if (notices && notices.length > 0) this.emitBypassLine(sessionId, { ...stored, input: next.input }, notices);
      return;
    }
    try { this.deps.approvals?.rejudge?.(sessionId, next.id, next.tool, next.input); } catch (err) { this.deps.log(`approvals rejudge failed for ${sessionId}`, err); }
    this.askedInput.set(next.id, next.input);
    this.emit(sessionId, { type: 'permission', permission: this.withRisk({ ...stored, ...(next.title === undefined ? {} : { title: next.title }) }) });
  }

  /**
   * IDX-916: the line in the chat after a Bypass request ran: "Allowed by Bypass", or "Ran in Bypass: <kinds>" with how to undo it when
   * it did something risky (the person is also told by phone and email; that is the approval service's job).
   */
  private emitBypassLine(sessionId: string, permission: Permission, notices: readonly BypassNotice[] | undefined): void {
    const kinds = [...new Set((notices ?? []).map((n) => n.category))];
    const labels = kinds.map((k) => BYPASS_HELD.categories[k].label);
    const undo = [...new Set(kinds.map((k) => BYPASS_HELD.undo[k]).filter((u) => u !== ''))].join(' ');
    const fact = this.approvalFact(sessionId, permission);
    const message: Message = {
      id: `${APPROVALS.bypassNoticePrefix}${newId()}`, sessionId, role: 'system', ts: this.deps.now(),
      parts: [{
        type: 'notice', kind: 'info', title: kinds.length > 0 ? BYPASS_HELD.copy.ranTitle(labels.join(', ')) : APPROVALS.copy.bypassAllowed, detail: summarizeTool(permission.tool, permission.input),
        ...(kinds.length > 0 ? { tone: 'warning' as const, bypassRan: { kinds, ...(undo === '' ? {} : { undo }) } } : {}),
        // A risky request's row always says why, even when the judge's own verdict for it was milder.
        ...(kinds.length > 0 && fact.approval ? { approval: { ...fact.approval, level: 'serious' as const, reason: notices![0]!.reason.slice(0, APPROVALS.copy.reasonMax), ruleId: notices![0]!.ruleId } } : fact),
      }],
    };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }

  /** IDX-916: Claude ran a risky call in Bypass (its PreToolUse callback saw it and let it run): log, tell the person, and the chat line. */
  private noteBypassRan(sessionId: string, id: string, tool: string, input: unknown, notices: readonly BypassNotice[]): void {
    try {
      this.deps.approvals?.ranInBypass?.(sessionId, { id, tool, input, notices });
      this.emitBypassLine(sessionId, { id, sessionId, tool, input, ts: this.deps.now() } as Permission, notices);
    } catch (err) { this.deps.log(`bypass notice for ${sessionId} failed`, err); }
  }

  /** ticket 824: the whole command and the verdict the app recorded for this request, for the "Allowed by Bypass" row. Never a failure for the row. */
  private approvalFact(sessionId: string, p: Permission): { approval?: { command: string; level: 'safe' | 'caution' | 'serious'; reason: string; ruleId?: string } } {
    const risk = this.riskOf(p);
    if (!risk) return {};
    const cmd = typeof (p.input as { command?: unknown } | null)?.command === 'string' ? (p.input as { command: string }).command : summarizeTool(p.tool, p.input);
    return { approval: { command: hideSecrets(cmd).slice(0, APPROVALS.copy.commandMax), level: risk.level, reason: risk.reason.slice(0, APPROVALS.copy.reasonMax), ...(risk.ruleId ? { ruleId: risk.ruleId } : {}) } };
  }

  /** IDX-742 / IDX-1546: the record after IDX answered a question or plan while the person was away: the same row as every other outcome, with Change. */
  noteAway(sessionId: string, permissionId: string, what: string): void {
    const permission = this.store.getPermission(permissionId);
    const ts = this.deps.now();
    const base = { type: 'notice' as const, kind: 'info' as const, title: AWAY_ANSWER.copy.note(what), detail: AWAY_ANSWER.copy.noteReason, awayChoice: { chose: what } };
    let part: NoticePart = base;
    try {
      if (permission) {
        const awayAnswers = this.awayAnswersOf.get(permissionId);
        const built = buildDecision({ permission, resolution: 'allow', who: 'away', at: ts, answers: awayAnswers, asked: what }, base.title);
        part = { ...base, decision: built.decision };
      }
    } catch (e) { this.deps.log(`session ${sessionId}: away record failed: ${(e as Error).message}`); }
    this.awayAnswersOf.delete(permissionId);
    const message: Message = { id: `${AWAY_ANSWER.noticePrefix}${permissionId}`, sessionId, role: 'system', ts, parts: [part] };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }
  /** The answers IDX gave for the person while away, kept until its note is written (so the record can mark the chosen option). */
  private readonly awayAnswersOf = new Map<string, Record<string, string | string[]>>();

  /** Ticket 1909: what a waiting request really asks, for the judge only: the stored and shown copies have passwords hidden. In memory, gone once answered. */
  private readonly askedInput = new Map<string, unknown>();

  /** IDX-585: the judge's verdict for a request, never a failure for the card. */
  private riskOf(p: Permission): PermissionRisk | undefined {
    try { return this.deps.approvals?.riskOf?.(p.sessionId, this.askedInput.has(p.id) ? { ...p, input: this.askedInput.get(p.id) } : p); } catch (err) { this.deps.log(`approvals risk failed for ${p.sessionId}`, err); return undefined; }
  }
  private withRisk(p: Permission): Permission {
    const risk = this.riskOf(p);
    const held = this.heldOf(p);
    let judgeCwd: string | undefined;
    try { const s = this.store.getSession(p.sessionId); if (s) judgeCwd = judgeCwdForWire(this.cwdFor(s), this.deps.home ?? homedir()); } catch { /* a request with no chat still shows */ }
    return { ...hidePermission(p, p.resolvedAs === undefined), ...(risk ? { risk } : {}), ...(held ? { held } : {}), ...(judgeCwd ? { judgeCwd, judgeHome: JUDGE_HOME_MARKER } : {}) };
  }
  /** IDX-739: why Bypass held this request (the card's "Held in Bypass: …" line). */
  private heldOf(p: Permission): Permission['held'] {
    try { return this.deps.approvals?.heldOf?.(p.id); } catch (err) { this.deps.log(`approvals held lookup failed for ${p.sessionId}`, err); return undefined; }
  }

  /** IDX-739: the person answered "Stop asking for <kind> in this project?": store it, and the row shows the answer instead of the buttons. */
  answerBypassOffer(sessionId: string, messageId: string, accept: boolean): boolean {
    const found = this.store.getMessage(messageId);
    const m = found?.sessionId === sessionId ? found : undefined;
    const part = m?.parts.find((x) => x.type === 'notice' && x.bypassOffer !== undefined);
    if (!m || !part || part.type !== 'notice' || !part.bypassOffer || part.bypassOffer.answer !== undefined) return false;
    this.deps.approvals?.answerOffer?.(part.bypassOffer.projectId, part.bypassOffer.key, accept);
    const parts = m.parts.map((x) => (x === part ? { ...part, bypassOffer: { ...part.bypassOffer!, answer: accept ? 'yes' as const : 'no' as const } } : x));
    this.emit(sessionId, { type: 'message', message: this.saveMessage({ ...m, parts }) });
    return true;
  }

  /** Resolves a pending row once; returns the stored permission (resolved or not). */
  private onPermissionResolved(sessionId: string, permissionId: string, resolution: PermissionResolution): Permission | undefined {
    const current = this.store.getPermission(permissionId);
    if (!current || current.sessionId !== sessionId) return undefined;
    if (current.resolvedAs !== undefined) return current;
    const resolved = this.store.resolvePermission(permissionId, resolution);
    this.askedInput.delete(permissionId);
    this.noteDecision(sessionId, current, resolution, this.decisionBy.get(permissionId));
    if (isWorkerStartTool(current.tool)) {
      const extras = this.workerBatch.takeFolded(sessionId, permissionId);
      const allow = resolution === 'allow' || resolution === 'always';
      if (allow) this.workerBatch.grantTurn(sessionId);
      else this.workerBatch.revoke(sessionId);
      for (const id of extras) {
        void this.answerPermission(sessionId, id, allow ? 'allow' : 'deny').catch((err) => this.deps.log(`worker batch answer failed for ${sessionId}`, err));
      }
    }
    const offer = this.deps.approvals?.resolved(permissionId, resolution);
    // IDX-739: the third Allow of one held kind in this project: offer once, quietly, in the chat.
    if (offer) this.guard(sessionId, 'bypass offer', () => {
      let project = offer.projectId;
      try { project = this.deps.projects.get(offer.projectId).name; } catch { /* name unknown: the id */ }
      const message: Message = {
        id: `bypass-offer:${newId()}`, sessionId, role: 'system', ts: this.deps.now(),
        parts: [{ type: 'notice', kind: 'info', title: BYPASS_HELD.copy.offer(offer.label, project), detail: BYPASS_HELD.copy.offerHint, bypassOffer: { ...offer, project } }],
      };
      this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
    });
    if (resolution === 'deny') this.deps.metrics?.count('denials');
    else if (resolution !== 'cancelled') this.deps.metrics?.count('approvals');
    this.emit(sessionId, { type: 'permission', permission: resolved });
    // ticket 838: reconcile. A request answered (by Bypass inside the driver's own emit, or by the person) leaves nothing to wait on: a
    // needs_you left behind with no pending request and a live, running turn goes back to working at once.
    queueMicrotask(() => this.guard(sessionId, 'needs_you reconcile', () => this.reconcileNeedsYou(sessionId)));
    return resolved;
  }

  /** ticket 838: needs_you with no unresolved request, while the chat's CLI is live and mid-turn, is a stale flag: back to working. */
  private reconcileNeedsYou(id: string): void {
    const s = this.store.getSession(id);
    if (!s || s.status !== 'needs_you' || s.kind === 'shell') return;
    const entry = this.live.get(id);
    this.apply(id, { type: 'requestsSettled', agentWorking: !!entry && !entry.paused && entry.driver.status === 'working', pending: this.store.pendingPermissions(id).length });
  }

  /** ticket 1867: messages whose row could not be written (cleared when a later write of the same row works). */
  private readonly unsaved = new Set<string>();

  private noteUnsaved(messageId: string, err: unknown): void {
    this.unsaved.add(messageId);
    this.deps.log(`message ${messageId} was not saved`, err);
    this.deps.onWriteFailed?.();
  }

  /** ticket 1867: store a row for the window. A write that fails (disk full) still gives the window the message, marked "not saved". */
  private saveMessage(message: Message): Message {
    try {
      const saved = this.store.upsertMessage(message);
      this.unsaved.delete(message.id);
      return saved;
    } catch (err) {
      this.noteUnsaved(message.id, err);
      return withNotSaved(message);
    }
  }

  /** A driver event that fails to apply is logged and never crashes the host. */
  private guard(sessionId: string, event: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log(`failed to apply ${event} for session ${sessionId}`, err);
    }
  }

  /** Not live, paused for a terminal, or dead (the contract driver reports `error` once its process is gone). */
  private needsLaunch(id: string): boolean {
    const entry = this.live.get(id);
    // ticket 275: an Antigravity terminal that exited (`done`) is relaunched by Resume, on the user's click only.
    return !entry || entry.paused || entry.driver.status === 'error' || (entry.driver.status === 'done' && this.isAntigravity(id));
  }

  /** IDX-430: an approval or question still waiting for an answer. */
  private hasOpenRequest(id: string): boolean { return this.store.pendingPermissions(id).length > 0; }

  /** Resolves every still-pending permission as `deny` (they died with the old process). Returns whether any existed. */
  private expirePendingPermissions(id: string): boolean {
    const pending = this.store.pendingPermissions(id);
    for (const p of pending) {
      // ticket 1921: a host question belongs to the app, not to the old process; an answer being sent right now is closed by its sender.
      if (this.hostAsks.has(p.id) || this.answering.has(p.id)) continue;
      this.askedInput.delete(p.id);
      this.emit(id, { type: 'permission', permission: this.store.resolvePermission(p.id, 'deny') });
      this.noteDecision(id, p, 'cancelled', undefined);
    }
    return pending.length > 0;
  }

  /** ticket 1915: the chat's CLI when its process is up, a failed turn or not: what a setting change goes to. */
  private upDriver(id: string): SessionDriver | undefined {
    const entry = this.live.get(id);
    return entry && processUp(entry) ? entry.driver : undefined;
  }

  /** A start under way is waited for, so a change made meanwhile is not lost between its launch options and the running CLI. */
  private async settingsDriver(id: string): Promise<SessionDriver | undefined> {
    await (this.launching.get(id) ?? this.resuming.get(id))?.then(() => undefined, () => undefined);
    return this.upDriver(id);
  }

  /** The live driver when it can take commands (not paused, not dead). */
  private usableDriver(id: string): SessionDriver | undefined {
    return this.needsLaunch(id) ? undefined : this.live.get(id)?.driver;
  }

  private requireLive(id: string): SessionDriver {
    const driver = this.usableDriver(id);
    if (!driver) throw conflict('Session is not running; resume it first');
    return driver;
  }

  private async stop(id: string, why?: string): Promise<void> {
    this.side.cancelChat(id);
    const entry = this.live.get(id);
    if (!entry) return;
    this.live.delete(id);
    this.startedWith.delete(id);
    this.apply(id, { type: 'processStopped' }); // IDX-1843: the process is gone, so is its compaction
    this.setPhone(id, { status: 'off' });
    // Still attached while it stops, so its last messages (tasks it marks stopped, a flushed reply) are persisted.
    // A stop that never finishes is let go at the deadline; detach still runs.
    const stopping = entry.driver.stop().catch((err: unknown) => { this.deps.log(`driver stop failed for ${id}`, err); });
    try {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, CHAT_PROCESSES.driverStopWaitMs);
        timer.unref?.();
        void stopping.then(() => { clearTimeout(timer); resolve(); });
      });
    } finally {
      entry.detach(); // flushes the last deltas first, so "live: false" comes after them
      this.emitLive(id, why);
    }
  }

  /** IDX-63: per-chat choice, else Settings ▸ phone access default (`follow-claude` = `remoteControlAtStartup`). */
  private wantsPhone(session: Session): boolean {
    if (session.kind !== 'claude') return false;
    if (session.phoneAccess !== undefined) return session.phoneAccess;
    const choice = this.deps.settings?.get().phoneAccessDefault ?? PHONE_ACCESS.defaultChoice;
    return choice === 'on' || (choice === 'follow-claude' && this.claudeDefaults().remoteControlAtStartup);
  }

  private applyPhone(id: string, enabled: boolean): Promise<PhoneState> {
    const p = this.applyPhoneOnce(id, enabled).finally(() => { if (this.phoneApplying.get(id) === p) this.phoneApplying.delete(id); });
    this.phoneApplying.set(id, p);
    return p;
  }

  private async applyPhoneOnce(id: string, enabled: boolean): Promise<PhoneState> {
    const driver = this.usableDriver(id);
    if (!driver || !canPhone(driver)) {
      return this.setPhone(id, enabled ? { status: 'error', error: 'Phone access needs a running Claude chat' } : { status: 'off' });
    }
    if (enabled) this.setPhone(id, { status: 'connecting' });
    try {
      const r = await driver.setRemoteControl(enabled, enabled ? this.phoneName(id) : undefined);
      return this.setPhone(id, r.enabled ? { status: 'on', ...(r.sessionUrl ? { url: r.sessionUrl } : {}) } : { status: 'off' });
    } catch (err) {
      this.deps.log(`phone access for ${id} failed`, err);
      return this.setPhone(id, { status: 'error', error: errorMessage(err) });
    }
  }

  /** Remote session title: `<project> — <chat title>`. An untitled chat gets none, so the CLI names it from the prompt instead of a junk label. */
  private phoneName(id: string): string | undefined {
    const s = this.get(id);
    const title = s.title.trim();
    if (!title || title === DEFAULT_SESSION_TITLE || LEGACY_DEFAULT_SESSION_TITLES.includes(title)) return undefined;
    let project = '';
    try { project = this.deps.projects.get(s.projectId).name.trim(); } catch { /* title alone */ }
    return project && project !== title ? `${project}${PHONE_ACCESS.nameSeparator}${title}` : title;
  }

  private setPhone(id: string, state: PhoneState): PhoneState {
    const before = this.phone.get(id) ?? { status: 'off' };
    if (state.status === 'off') this.phone.delete(id);
    else this.phone.set(id, state);
    if (before.status !== state.status || before.url !== state.url || before.error !== state.error) {
      if (this.store.getSession(id)) this.emit(id, { type: 'phone', phone: state });
    }
    return state;
  }

  /** IDX-63/77: remember where the chat's store stands now (after IDX wrote to it). Never throws. */
  private recordMark(id: string, turnOk = false): Promise<void> {
    const prev = this.marking.get(id) ?? Promise.resolve();
    const p = prev.then(() => this.recordMarkOnce(id, turnOk)).finally(() => { if (this.marking.get(id) === p) this.marking.delete(id); });
    this.marking.set(id, p);
    return p;
  }

  private async recordMarkOnce(id: string, turnOk: boolean): Promise<void> {
    const session = this.store.getSession(id);
    if (!session?.providerSessionId) return;
    if (session.kind === 'gemini') {
      // IDX-77: never adopt rows another writer added during IDX's turn into the mark silently: IDX's own prompts
      // (and the replies after them) are its turn; anything else is read back like a terminal turn.
      const own = this.sentSinceMark.get(id) ?? [];
      this.sentSinceMark.delete(id);
      try {
        if (this.store.getTranscriptMark(id) !== undefined) await this.syncFromGemini(id, { ownPrompts: own, atTurnEnd: true });
        else {
          const now = await this.geminiStoreState(session);
          if (now) this.store.setTranscriptMark(id, now.mark);
        }
      } catch (err) {
        this.deps.log(`store mark for ${id} failed`, err);
      }
      return;
    }
    if (session.kind === 'grok') {
      // IDX-488: like Gemini: IDX's own prompts (and the replies after them) are its turn; anything else is read back.
      const own = this.sentSinceMark.get(id) ?? [];
      this.sentSinceMark.delete(id);
      try {
        if (this.store.getTranscriptMark(id) !== undefined) await this.syncFromGrok(id, { ownPrompts: own, atTurnEnd: true });
        else {
          const file = await this.grokStoreFile(session);
          const snap = file ? await readGrokSnapshot(file) : undefined;
          if (snap) this.store.setTranscriptMark(id, snap.mark);
        }
      } catch (err) {
        this.deps.log(`store mark for ${id} failed`, err);
      }
      return;
    }
    if (session.kind !== 'claude') return;
    try {
      // IDX-77: a turn IDX ran is over. Rows another writer added meanwhile are read back, never folded into the mark.
      const before = this.store.getTranscriptMark(id);
      if (before !== undefined) {
        await this.syncFromTranscript(id, { atTurnEnd: true });
        if (this.store.getTranscriptMark(id) !== before) return;
      }
      const dir = this.cwdFor(session);
      const mark = await transcriptMark(session.providerSessionId, { dir, known: this.store.getTranscriptMark(id), fns: await this.transcriptFns(session) });
      if (mark) this.store.setTranscriptMark(id, mark);
      // Rahul (13 Oct): nothing is ever silently not saved. A finished turn with no transcript on disk = Claude Code
      // is not persisting this chat: say so in the chat, once.
      else if (turnOk && this.deps.checkTranscripts === true) this.warnNotSaved(id, session.providerSessionId);
    } catch (err) {
      this.deps.log(`transcript mark for ${id} failed`, err);
    }
  }

  private warnNotSaved(id: string, providerSessionId: string): void {
    const msgId = `notice:not-saved:${providerSessionId}`;
    if (this.store.hasMessage(msgId)) return;
    const message: Message = {
      id: msgId, sessionId: id, role: 'system', ts: this.deps.now(),
      parts: [{ type: 'notice', kind: 'info', tone: 'error', title: TRANSCRIPT_CHECK.notSavedTitle, detail: TRANSCRIPT_CHECK.notSavedDetail }],
    };
    this.deps.log(`session ${id}: Claude Code wrote no transcript for ${providerSessionId}`);
    this.emit(id, { type: 'message', message: this.saveMessage(message) });
  }

  /**
   * IDX-63 one-writer safety: before IDX resumes or sends, check whether the chat's transcript moved since IDX last
   * wrote to it (a terminal `claude --resume` added turns). If so, show those turns after an "Updated from terminal"
   * marker and stop a still-running CLI (it holds the old history in memory), so the next launch resumes from the
   * transcript instead of forking it. Returns whether anything was added. Never throws.
   */
  private syncFromStore(id: string, o: SyncOpts = {}): Promise<boolean> {
    const prev = this.syncChain.get(id) ?? Promise.resolve();
    const p = prev.catch(() => undefined).then(() => this.syncFromStoreOnce(id, o));
    const tail = p.catch(() => undefined).finally(() => { if (this.syncChain.get(id) === tail) this.syncChain.delete(id); });
    this.syncChain.set(id, tail);
    return p;
  }

  /** Ticket 1998: every tool step of every helper raises a hook: the first one reads back at once, the rest of a burst share one later read. */
  private syncSoon(id: string): void {
    if (this.soonTimers.has(id)) { this.syncAgain.add(id); return; }
    void this.syncFromStore(id);
    const t = setTimeout(() => { this.soonTimers.delete(id); if (this.syncAgain.delete(id)) this.syncSoon(id); }, CHAT_SYNC.followPollMs);
    t.unref?.();
    this.soonTimers.set(id, t);
  }

  private async syncFromStoreOnce(id: string, o: SyncOpts = {}): Promise<boolean> {
    await this.marking.get(id);
    const s = this.get(id);
    if (this.isAntigravity(s)) return false; // IDX-275: nothing of an Antigravity terminal is read back into a transcript
    // While (or right after) a terminal holds the chat, everything it added goes under one marker for that handoff.
    const opts: SyncOpts = { ...o, ...(o.markerKey === undefined && s.handoff ? { markerKey: `handoff-${s.handoff.since}` } : {}) };
    if (s.kind === 'claude') return this.syncFromTranscript(id, opts);
    if (s.kind === 'gemini' && s.providerSessionId) return this.syncFromGemini(id, opts);
    if (s.kind === 'grok' && s.providerSessionId) return this.syncFromGrok(id, opts);
    return false;
  }

  /**
   * IDX-304: the chat's turns read straight from the CLI's own saved transcript, now. Read-only: nothing is stored, no marker
   * or notice is added, no process is stopped; so it is safe while a terminal holds the chat, and complete even when the
   * follow poll has not caught up (or never had a baseline, e.g. a chat started in a terminal). Never throws.
   */
  async transcriptMessages(id: string): Promise<{ available: boolean; messages: Message[] }> {
    const none = { available: false, messages: [] as Message[] };
    const session = this.get(id);
    if (!session.providerSessionId || this.isAntigravity(session)) return none;
    try {
      const dir = this.cwdFor(session);
      const now = this.deps.now();
      if (session.kind === 'claude') {
        const h = await loadClaudeHistory(session.providerSessionId, id, { dir, now: () => now, saveImage: this.saveHistoryImage, fns: await this.transcriptFns(session) });
        return { available: true, messages: h.messages };
      }
      if (session.kind === 'grok') {
        const file = await this.grokStoreFile(session);
        const snap = file ? await readGrokSnapshot(file, undefined) : undefined;
        return snap ? { available: true, messages: grokRecordsToMessages(snap.records, id, now) } : none;
      }
      if (session.kind === 'gemini') {
        const { id: uuid } = decodeProviderId(session.providerSessionId);
        const file = await findGeminiSessionFile({ home: await this.storeHome(session, false), cwd: dir, sessionId: uuid });
        const snap = file ? await readGeminiSnapshot(file, undefined) : null;
        return snap ? { available: true, messages: geminiRecordsToMessages(snap.records, id, now) } : none;
      }
    } catch (err) { this.deps.log(`transcript read for ${id} failed`, err); }
    return none;
  }

  /**
   * IDX-77 live follow: while a terminal holds the chat, its turns appear in the chat view (read-only) as they land.
   * A cheap poll of the agent's own store (mtime/size first; content only when it changed), applied only once the
   * store has been quiet for CHAT_SYNC.followDebounceMs so a turn mid-write is never shown half-parsed.
   */
  private startFollow(id: string): void {
    if (this.followTimers.has(id)) return;
    const t = setInterval(() => { void this.followTick(id); }, CHAT_SYNC.followPollMs);
    t.unref?.();
    this.followTimers.set(id, t);
    this.watchUsage(id);
  }

  private taskRow(id: string, task: TaskPart): Message {
    const messageId = `task:${task.taskId}`;
    return { id: messageId, sessionId: id, role: 'system', parts: [task], ts: this.store.getMessage(messageId)?.ts ?? this.deps.now() };
  }

  /** Ticket 1986: the same task row a chat-view chat stores, so it is listed and counted the same way. */
  private putTerminalTask(id: string, task: TaskPart): void {
    const message = this.taskRow(id, task);
    this.emit(id, { type: 'message', message: this.saveMessage(message) });
    this.jobs.observe(id, message);
  }

  /** Ticket 1986: the chat's folder was written while it is in its terminal. */
  async readTerminalAgents(id: string, folder: string, conversation: string): Promise<void> {
    const s = this.store.getSession(id);
    if (!s?.handoff) return;
    await this.terminalAgents.read(id, folder, conversation, Math.max(s.handoff.since, this.startedAt));
    // Still running and something was just written: seen alive, without storing the row again.
    for (const task of this.terminalAgents.running(id)) this.jobs.observe(id, this.taskRow(id, task));
  }

  private endTerminalAgents(id: string): Promise<void> {
    return this.terminalAgents.end(id, TASK_ENDS.cliEnded).catch((err: unknown) => this.deps.log(`ending the terminal's agents of ${id} failed`, err));
  }

  /**
   * Ticket 1986: a turn in the terminal ended: its changed files show like a chat-view turn's: what its edit tools wrote, then whatever
   * else the folder shows.
   */
  private async noteTerminalFiles(id: string): Promise<void> {
    await this.syncFromStore(id);
    const prompt = this.promptsOf(id).at(-1);
    if (!prompt) return;
    const parts = this.store.listMessages(id, { limit: CHAT_SYNC.turnFilesScanRows }).filter((m) => m.ts >= prompt.ts).flatMap((m) => m.parts);
    const ok = new Set(parts.flatMap((p) => (p.type === 'tool_result' && !p.isError ? [p.id] : [])));
    const files = aggregateChanges(parts.flatMap((p) => (p.type === 'tool_use' && isFileTool(p.name) && ok.has(p.id) ? [changeFor(p.name, p.input, undefined)] : [])).filter((f) => f !== undefined));
    if (files.length > 0) {
      const messageId = `turn:term:${prompt.id}`;
      const message: Message = { id: messageId, sessionId: id, role: 'system', parts: [{ type: 'files_changed', files }], ts: this.store.getMessage(messageId)?.ts ?? this.deps.now() };
      this.emit(id, { type: 'message', message: this.saveMessage(message) });
      this.noteOutputs(id, files.map((f) => ({ path: f.path })));
    }
    const ended = await this.turnSnaps.endTurn(id);
    if (ended) await this.noteSnapshotFiles(id, ended.messageId);
  }

  private watchUsage(id: string): void {
    const s = this.store.getSession(id);
    if (s?.kind !== 'claude' || !this.deps.terminalUsage || this.deps.terminalUsage.watched(id)) return;
    void this.deps.terminalUsage.watch(id, async () => {
      const sid = s.providerSessionId;
      const held = sid ? findTranscriptDir(await this.claudeConfigDirs(s), this.cwdFor(s), sid) : undefined; // whichever sign-in holds it
      return dirname(transcriptFilePath(held ?? await this.claudeConfigDir(s), this.cwdFor(s), 'x'));
    }, () => this.store.getSession(id)?.providerSessionId);
  }

  private stopFollow(id: string): void {
    const t = this.followTimers.get(id);
    if (t) clearInterval(t);
    this.followTimers.delete(id);
    this.deps.terminalUsage?.unwatch(id);
  }

  private async followTick(id: string): Promise<void> {
    if (this.following.has(id)) return;
    const s = this.store.getSession(id);
    if (!s?.handoff) { this.stopFollow(id); return; }
    // IDX-117: a chat whose terminal tab has not started since a relaunch cannot change: no reads for it (100+ tabs).
    if (s.handoff.terminalId && this.terminals && !this.terminals.has(s.handoff.terminalId)) return;
    this.watchUsage(id); // its folder may not have been there when the stay began
    this.following.add(id);
    try {
      await this.syncFromStore(id, { minQuietMs: CHAT_SYNC.followDebounceMs });
    } finally {
      this.following.delete(id);
    }
  }

  /** IDX-77: rows to refresh in place (shown during this handoff, possibly half-written then). */
  private followSet(id: string): Map<string, string> {
    let set = this.followed.get(id);
    if (!set) { set = new Map(); this.followed.set(id, set); }
    return set;
  }

  /** ticket 1932: rewrites and sends a followed row only when what the CLI's store holds for it changed. */
  private refreshFollowed(id: string, m: { id: string; role: Message['role']; parts: Message['parts'] }, now: number): void {
    const rows = this.followSet(id);
    const seen = createHash('sha1').update(JSON.stringify(m.parts)).digest('base64');
    if (rows.get(m.id) === seen) return;
    // Ticket 1998: a read that started inside this reply holds less of it than the chat does: rows only grow.
    if ((this.store.getMessage(m.id)?.parts.length ?? 0) > m.parts.length) return;
    rows.set(m.id, seen);
    this.emit(id, { type: 'message', message: this.saveMessage({ id: m.id, sessionId: id, role: m.role, parts: m.parts, ts: this.store.getMessage(m.id)?.ts ?? now }) });
  }

  /** IDX-77: where a Gemini chat's store lives for this chat's account (GEMINI_CLI_HOME / HOME of its env). */
  private async storeHome(session: Session, agy: boolean): Promise<string> {
    let env: Record<string, string> = {};
    let unset: readonly string[] = [];
    try { ({ env, unset } = await this.deps.profiles.resolveLaunch(session.profileId)); } catch { /* a locked secret store: default home */ }
    // Same precedence the CLI sees: the account's env, else what it inherits from IDX (unless the account removes it).
    const inherited = (k: string): string | undefined => (unset.includes(k) ? undefined : process.env[k]);
    const keys = agy ? ['HOME'] : [GEMINI_CLI.homeEnv, 'HOME'];
    for (const k of keys) if (env[k]) return env[k]!;
    if (this.deps.home) return this.deps.home;
    for (const k of keys) { const v = inherited(k); if (v) return v; }
    return homedir();
  }

  /** IDX-488: the chat's `chat_history.jsonl` in Grok's own session store (`$GROK_HOME` or `<home>/.grok`), or undefined. */
  private async grokStoreFile(session: Session): Promise<string | undefined> {
    if (!session.providerSessionId) return undefined;
    return findGrokSessionFile({ home: this.grokHome(), cwd: this.cwdFor(session), sessionId: session.providerSessionId });
  }

  /** IDX-488: Grok's home (`$GROK_HOME` or `<home>/.grok`). */
  private grokHome(): string {
    return process.env[GROK_CLI.homeEnv] || join(this.deps.home ?? homedir(), GROK_CLI.homeDir);
  }

  /**
   * IDX-650: Grok can wake itself between messages (a /loop or scheduler_create timer, a background command, subagent or
   * monitor finishing) and run a whole turn that IDX never asked for. Grok writes those turns to its store, so while a Grok
   * chat is running and idle, IDX checks the store (a stat; content only when it changed) and shows them as they land,
   * instead of only when Rahul next sends.
   */
  private startWakePoll(): void {
    if (this.wakeTimer) return;
    this.wakeTimer = setInterval(() => { void this.wakeTick(); }, CHAT_SYNC.wakePollMs);
    this.wakeTimer.unref?.();
  }

  private stopWakePoll(): void {
    if (this.wakeTimer) clearInterval(this.wakeTimer);
    this.wakeTimer = null;
  }

  private async wakeTick(): Promise<void> {
    const ids = [...this.live.keys()].filter((id) => this.store.getSession(id)?.kind === 'grok');
    if (ids.length === 0) { this.stopWakePoll(); return; }
    await Promise.all(ids.map((id) => this.wakeCheck(id)));
  }

  /** One chat: only when IDX's own Grok is running, idle, not in a terminal, and IDX's last turn is already marked. */
  private async wakeCheck(id: string): Promise<void> {
    const s = this.store.getSession(id);
    const entry = this.live.get(id);
    if (!s || s.archived || s.handoff || !s.providerSessionId || !entry || entry.paused) return;
    if (this.store.getTranscriptMark(id) === undefined) return; // no baseline yet: the first turn end sets it
    if (s.status === 'working' || s.status === 'needs_you' || entry.driver.status === 'working' || entry.driver.status === 'needs_you') return;
    if (this.waking.has(id) || this.marking.has(id) || this.sentSinceMark.has(id) || this.following.has(id)) return;
    this.waking.add(id);
    try {
      await this.syncFromStore(id, { minQuietMs: CHAT_SYNC.followDebounceMs });
    } finally {
      this.waking.delete(id);
    }
  }

  /**
   * IDX-488: one-writer safety for Grok chats, like syncFromGemini: turns a terminal `grok --resume` wrote to the session store
   * are shown behind the "Updated from terminal" marker, and a Grok process holding the old history is stopped so the next
   * launch (session/load) reads the latest. Never throws.
   */
  private async syncFromGrok(id: string, o: SyncOpts = {}): Promise<boolean> {
    const session = this.get(id);
    const entry = this.live.get(id);
    // IDX-826: the turn end hands over the prompts IDX sent (its caller has already cleared them); keep them until the store shows each one,
    // also when this read cannot run now (live chat 4 Nov 2026: dropping them here made IDX's own turns come back as "from terminal").
    this.keepOwn(id, o.ownPrompts);
    if (this.cliBusy(entry)) return false;
    try {
      const known = this.store.getTranscriptMark(id) as StoreMark | undefined;
      const now = this.deps.now();
      const file = await this.grokStoreFile(session);
      if (!file) return false;
      const snap = await readGrokSnapshot(file, known);
      if (!snap || snap.mark === known) return false;
      if (o.minQuietMs !== undefined && Date.now() - snap.mark.lastModified < o.minQuietMs) return false; // mid-write: next tick
      if (this.cliBusy(entry)) return false; // IDX's next turn began while the store was read: read again when it ends
      let { fresh, fork } = newGrokRecords(snap.records, known, this.store.countUserMessages(id));
      const own = [...(this.unseenOwn.get(id) ?? []), ...(o.ownPrompts ? [] : this.sentSinceMark.get(id) ?? [])];
      if (own.length > 0) {
        const unmatched: string[] = [];
        fresh = withoutOwnTurn(fresh, own, unmatched);
        this.unseenOwn.set(id, unmatched.slice(-UNSEEN_OWN_MAX));
      }
      this.store.setTranscriptMark(id, snap.mark);
      // Prompts sent after the turn end handed its own over belong to the next turn: kept for its mark.
      if (!o.ownPrompts) this.sentSinceMark.delete(id);
      // Rows shown earlier in this handoff that the terminal has since finished (a longer reply, a tool result).
      const followed = this.followed.get(id);
      const refresh = followed ? grokRecordsToMessages(snap.records.filter((r) => followed.has(r.type === 'tool' ? `tool:${r.callId}` : `grok-file:${r.id}`) && !fresh.includes(r)), id, now) : [];
      for (const m of refresh) this.refreshFollowed(id, m, now);
      if (fresh.length === 0 && !fork) return refresh.length > 0;
      const rows = grokRecordsToMessages(fresh, id, now);
      const count = fresh.filter((r) => r.type === 'user' || r.type === 'assistant').length;
      // IDX-650: IDX's own Grok is running and no terminal holds the session: the new rows are turns that Grok ran on its own
      // (a /loop or scheduler timer, a background job finishing). Its memory is current: show them, never restart it (that
      // would also drop its timers).
      if (!fork && entry && !entry.paused && !session.handoff && !(await grokTerminalHolds({ home: this.grokHome(), sessionId: session.providerSessionId! }))) {
        let key = this.wakeKeys.get(id);
        if (!key) { key = `self:${snap.mark.leaf ?? String(now)}`; this.wakeKeys.set(id, key); }
        // IDX-662: the divider counts what the person sees (a prompt or a reply with text), not the raw rows behind each fold (tool steps).
        const seen = Math.max(1, fresh.filter((r) => r.type === 'user' || (r.type === 'assistant' && r.content.trim() !== '')).length);
        // IDX-662: IDX's clock for those turns (the store has no times), so they read "Worked for 3m 10s · 5 steps" like any other turn.
        const wake = entry.driver.takeWakeTime?.();
        const steps = fresh.reduce((n, r) => n + (r.type === 'assistant' ? r.toolCalls.length : 0), 0);
        const summary = wake ? [{ id: `turn:${key}:${snap.mark.leaf ?? String(now)}`, role: 'system' as const, parts: [{ type: 'worked' as const, durationMs: Math.round(wake.ms), toolCount: steps }] }] : [];
        this.showSynced(id, [...rows, ...summary], { count: seen, key, now, source: 'self' });
        this.deps.log(`session ${id}: ${rows.length} message(s) from turns Grok ran on its own${wake ? `, ${wake.turns} turn(s) over ${wake.ms} ms` : ''}`);
        return true;
      }
      this.showSynced(id, rows, { count, fork, key: o.markerKey ?? snap.mark.leaf ?? String(now), now });
      logDebug(this.deps.log, `session ${id}: ${rows.length} message(s) added outside IDX${fork ? ' (from an earlier point)' : ''}; reloaded before continuing`);
      if (entry && !entry.paused) await this.stop(id);
      return true;
    } catch (err) {
      this.deps.log(`store check for ${id} failed`, err);
      return false;
    }
  }

  /**
   * IDX-77: the store state of a Gemini chat. gemini CLI: the session JSONL (records + mark); agy: its encrypted
   * conversation file and step count (mark only). Undefined = nothing on disk yet.
   */
  private async geminiStoreState(session: Session): Promise<{ mark: StoreMark } | undefined> {
    if (!session.providerSessionId) return undefined;
    const { backend, id: uuid } = decodeProviderId(session.providerSessionId);
    const home = await this.storeHome(session, backend === 'agy');
    if (backend === 'agy') {
      const mark = await agyConversationMark(home, uuid);
      return mark ? { mark } : undefined;
    }
    const file = await findGeminiSessionFile({ home, cwd: this.cwdFor(session), sessionId: uuid });
    if (!file) return undefined;
    const snap = await readGeminiSnapshot(file);
    return snap ? { mark: snap.mark } : undefined;
  }

  /** IDX-77: a prompt IDX hands to a Gemini or Grok CLI: its record (and the reply after it) is IDX's own turn when the store is read back. */
  private noteOwnPrompt(id: string, text: string): void {
    const kind = this.store.getSession(id)?.kind;
    if (kind === 'claude') this.claudeSent.set(id, [...(this.claudeSent.get(id) ?? []), text.trim()].slice(-CHAT_SYNC.ownCommandLookBack));
    if (kind === 'gemini' || kind === 'grok') this.sentSinceMark.set(id, [...(this.sentSinceMark.get(id) ?? []), text]);
  }

  /** IDX-826: prompts a turn end handed over, kept (bounded) until a store read shows each one. */
  private keepOwn(id: string, prompts: readonly string[] | undefined): void {
    if (prompts && prompts.length > 0) this.unseenOwn.set(id, [...(this.unseenOwn.get(id) ?? []), ...prompts].slice(-UNSEEN_OWN_MAX));
  }

  /** The chat's own CLI is running a turn (or waiting on the person) right now: its store is mid-write and it must not be stopped. */
  private cliBusy(entry: LiveDriver | undefined): boolean {
    return !!entry && !entry.paused && (entry.driver.status === 'working' || entry.driver.status === 'needs_you');
  }

  /**
   * IDX-77 one-writer safety for Gemini chats (gemini CLI and agy), like Claude's below: before IDX resumes or sends,
   * and on Return to chat, compare the CLI's own store with where it stood after IDX's last turn. Turns written
   * elsewhere (a terminal, another app) are shown behind the "Updated from terminal" marker and a CLI holding the old
   * history is stopped, so the next launch loads the latest state instead of forking it. Never throws.
   */
  private async syncFromGemini(id: string, o: SyncOpts = {}): Promise<boolean> {
    const session = this.get(id);
    const entry = this.live.get(id);
    // Live chat 4 Nov 2026: a message sent the moment a turn ended made this read bail out with the turn's prompts already handed over;
    // they were lost, so IDX's own turns came back as "Updated from terminal · 84 new messages" and the CLI was stopped. Kept until seen.
    this.keepOwn(id, o.ownPrompts);
    if (this.cliBusy(entry)) return false;
    try {
      const known = this.store.getTranscriptMark(id) as StoreMark | undefined;
      const { backend, id: uuid } = decodeProviderId(session.providerSessionId!);
      const now = this.deps.now();
      if (backend === 'agy') {
        const mark = await agyConversationMark(await this.storeHome(session, true), uuid);
        if (!mark) return false;
        const same = known && known.lastModified === mark.lastModified && known.fileSize === mark.fileSize && known.leaf === mark.leaf;
        if (same) return false;
        this.store.setTranscriptMark(id, mark);
        // First sighting (a chat from before IDX-77): nothing to compare with yet.
        if (!known) return false;
        const steps = Math.max(0, (mark.rows ?? 0) - (known.rows ?? 0));
        this.showSynced(id, [], { count: steps, note: CHAT_SYNC.agyHiddenNote, key: o.markerKey ?? `${mark.leaf ?? ''}:${mark.fileSize}`, now });
        this.deps.log(`session ${id}: Antigravity conversation changed outside IDX; restarting before continuing`);
        if (entry && !entry.paused) await this.stop(id);
        return true;
      }
      const file = await findGeminiSessionFile({ home: await this.storeHome(session, false), cwd: this.cwdFor(session), sessionId: uuid });
      if (!file) return false;
      const snap = await readGeminiSnapshot(file, known);
      if (!snap || snap.mark === known) return false;
      if (o.minQuietMs !== undefined && Date.now() - snap.mark.lastModified < o.minQuietMs) return false; // mid-write: next tick
      // IDX's next turn began while the store was read: its rows are not settled and its CLI must never be stopped; read again when it ends.
      if (this.cliBusy(entry)) return false;
      let { fresh, fork } = newGeminiRecords(snap.records, known, this.store.countUserMessages(id));
      const own = [...(this.unseenOwn.get(id) ?? []), ...(o.ownPrompts ? [] : this.sentSinceMark.get(id) ?? [])];
      if (own.length > 0) {
        const unmatched: string[] = [];
        fresh = withoutOwnTurn(fresh, own, unmatched);
        this.unseenOwn.set(id, unmatched.slice(-UNSEEN_OWN_MAX));
      }
      this.store.setTranscriptMark(id, snap.mark);
      // Prompts sent after the turn end handed its own over belong to the next turn: kept for its mark.
      if (!o.ownPrompts) this.sentSinceMark.delete(id);
      // Rows shown earlier in this handoff that the terminal has since finished (tool results, longer text).
      const followed = this.followed.get(id);
      const refresh = followed ? geminiRecordsToMessages(snap.records.filter((r) => followed.has(`gemini-file:${r.id}`) && !fresh.includes(r)), id, now) : [];
      for (const m of refresh) this.refreshFollowed(id, m, now);
      if (fresh.length === 0 && !fork) return refresh.length > 0;
      const rows = geminiRecordsToMessages(fresh, id, now);
      this.showSynced(id, rows, { count: rows.length, fork, key: o.markerKey ?? snap.mark.leaf ?? String(now), now });
      logDebug(this.deps.log, `session ${id}: ${rows.length} message(s) added outside IDX${fork ? ' (from an earlier point)' : ''}; reloaded before continuing`);
      if (entry && !entry.paused) await this.stop(id);
      return true;
    } catch (err) {
      this.deps.log(`store check for ${id} failed`, err);
      return false;
    }
  }

  /**
   * IDX-1495: a slash command row the CLI wrote back under its own id ("/model fable") that IDX itself sent as one of the chat's newest
   * prompts. It is already on screen as the person's bubble: never a second bubble, never counted as a turn from a terminal.
   */
  private isOwnCommand(id: string, m: { role: Message['role']; parts: Message['parts'] }, fromTerminal: boolean): boolean {
    if (m.role !== 'user' || m.parts.length !== 1) return false;
    const p = m.parts[0]!;
    if (p.type !== 'text') return false;
    const text = p.text.trim();
    const slash = text.startsWith('/');
    if (text === '') return false;
    // IDX-1755: the CLI may deliver the person's typed message bundled after a task notice or context reminder and write it back under a
    // new id (the blocks are already stripped from its text). A plain message equal to the chat's newest prompt is that one, already on screen.
    // Only the newest prompt counts for plain text, so a person who types the same words later in a terminal is still seen.
    const recent = this.store.listMessages(id, { limit: CHAT_SYNC.ownCommandLookBack * 4 }).filter((x) => x.role === 'user' && !x.parentToolUseId).slice(slash ? -CHAT_SYNC.ownCommandLookBack : -1);
    const same = recent.some((x) => x.parts.some((q) => q.type === 'text' && q.text.trim() === text));
    if (slash || !same) return same;
    // ticket 1932: plain words are an echo only when IDX sent them and no terminal is being read back ("continue", "yes" are typed again and again).
    const sent = this.claudeSent.get(id);
    const at = fromTerminal ? -1 : sent?.indexOf(text) ?? -1;
    if (at < 0) return false;
    sent!.splice(at, 1);
    return true;
  }

  /** IDX-63/77: the "Updated from terminal" marker, then the rows read back (stored, so they survive a relaunch). */
  private showSynced(id: string, rows: ReadonlyArray<{ id: string; role: Message['role']; parts: Message['parts'] }>,
    o: { count: number; key: string; now: number; note?: string | undefined; fork?: boolean | undefined; chatLeaf?: string | undefined; source?: 'terminal' | 'self' | undefined }): void {
    const markerId = `synced:${o.key}`;
    // One marker per handoff: a later batch of the same handoff adds to it (fork/branch flags stick once set).
    const prev = this.store.getMessage(markerId)?.parts.find((p) => p.type === 'synced');
    const was = prev?.type === 'synced' ? prev : undefined;
    const fork = o.fork === true || was?.fork === true;
    const chatLeaf = o.chatLeaf ?? was?.chatLeaf;
    const marker: Message = {
      id: markerId, sessionId: id, role: 'system', ts: this.store.getMessage(markerId)?.ts ?? o.now,
      parts: [{ type: 'synced', source: o.source ?? 'terminal', count: (was?.count ?? 0) + o.count, ...(was?.restart || this.restart?.noteRecent(id) ? { restart: true } : {}), ...(o.note ? { note: o.note } : {}), ...(fork ? { fork: true } : {}), ...(chatLeaf ? { chatLeaf } : {}) }],
    };
    this.emit(id, { type: 'message', message: this.saveMessage(marker) });
    const followed = this.get(id).handoff ? this.followSet(id) : undefined;
    for (const m of rows) {
      followed?.set(m.id, createHash('sha1').update(JSON.stringify(m.parts)).digest('base64'));
      this.emit(id, { type: 'message', message: this.saveMessage({ id: m.id, sessionId: id, role: m.role, parts: m.parts, ts: o.now }) });
    }
    this.update(id, { lastEventAt: o.now, ...(rows.some((m) => isActivityMessage(m)) ? { lastActivityAt: o.now } : {}) });
  }

  private async syncFromTranscript(id: string, o: SyncOpts = {}): Promise<boolean> {
    const session = this.get(id);
    if (session.kind !== 'claude' || !session.providerSessionId) return false;
    // ticket 1932: a chat started in the terminal has nothing yet: read against an empty baseline that is stored only once there is a conversation
    // (a stored empty mark would make the next open `--resume` a conversation that does not exist, IDX-375).
    const unstarted = !this.store.hasUserMessage(id) && this.store.getTranscriptMark(id) === undefined;
    if (unstarted && !session.handoff && !o.markerKey?.startsWith('handoff-') && !this.terminalStay(id)) return false;
    const entry = this.live.get(id);
    if (entry && !entry.paused && (entry.driver.status === 'working' || entry.driver.status === 'needs_you')) return false;
    try {
      const dir = this.cwdFor(session);
      const known = unstarted ? { lastModified: 0, fileSize: 0, leaf: null, rows: 0, ids: [] } : this.store.getTranscriptMark(id);
      const scoped = await this.transcriptFns(session); // IDX-1667: the folder that holds this chat's transcript, whichever sign-in wrote it
      if (known && !unstarted && !session.handoff && !this.followed.has(id) && await this.advanceMark(session, known, scoped)) return false;
      // ticket 1972: the transcript is read at most once a sync: the mark, the history and the branch check share the rows.
      let read: ReturnType<SessionStoreFns['getSessionMessages']> | undefined;
      // Ticket 1983: a long conversation is read from its end when it can be, else off the host's thread; rows before the known leaf are only counted.
      const hints: ReadHints = { bare: false, from: known?.leaf ?? undefined, since: known?.rows === undefined ? undefined : { fileSize: known.fileSize, leaf: known.leaf }, onSlow: (slow) => this.readingSlow(id, slow) };
      const fns: SessionStoreFns = { ...scoped, getSessionMessages: (sid, opts) => (read ??= scoped.getSessionMessages(sid, { ...opts, ...hints })) };
      const mark = await transcriptMark(session.providerSessionId, { dir, known, fns });
      if (!mark) return false;
      if (!known || mark === known || mark.leaf === known.leaf) {
        if (mark !== known && !unstarted) this.store.setTranscriptMark(id, mark);
        return false;
      }
      if (o.minQuietMs !== undefined && Date.now() - mark.lastModified < o.minQuietMs) return false; // mid-write: next tick
      const now = this.deps.now();
      let helperSeen = this.helperSeen.get(id);
      if (!helperSeen) this.helperSeen.set(id, helperSeen = new Map());
      const history = await loadClaudeHistory(session.providerSessionId, id, { dir, now: () => now, saveImage: this.saveHistoryImage, fns, helperSeen });
      if (unstarted && !history.messages.some((m) => m.role !== 'system')) return false;
      this.restoreSubagentSteps(id, history.subagentMessages);
      history.helpersStored?.();
      const known_ = this.store.knownMessageIds(id, history.messages.map((m) => m.id));
      // IDX-77: rows shown earlier in this handoff that grew since (more content blocks of the same reply).
      const followed = this.followed.get(id);
      for (const m of followed ? history.messages.filter((x) => followed.has(x.id)) : []) this.refreshFollowed(id, m, now);
      // Only what comes after the newest message IDX already shows (older rows IDX hides, e.g. the CLI's
      // "[Request interrupted…]" notes, are not new).
      let lastKnown = -1;
      history.messages.forEach((m, i) => { if (known_.has(m.id)) lastKnown = i; });
      const fresh = history.messages.slice(lastKnown + 1).filter((m) => !known_.has(m.id) && !this.isOwnCommand(id, m, !!session.handoff || o.markerKey?.startsWith('handoff-') === true));
      this.store.setTranscriptMark(id, mark);
      // Ticket 1986: a chat whose words were typed in its terminal is named by them, like one typed here.
      const asked = fresh.find((m) => m.role === 'user' && !m.parentToolUseId)?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
      if (asked && this.get(id).title === DEFAULT_SESSION_TITLE) this.titleFromFirstPrompt(id, asked);
      await this.followTerminalModel(id, fresh);
      // IDX-145: only conversation turns (a prompt, a reply, a tool step) are "added outside IDX". The CLI's own lines
      // after IDX's turn (a slash command's output, `!` bash, memory notes) are shown quietly in place: no "Updated
      // from terminal" marker, no restart (the compaction rows themselves never reach here: loadClaudeHistory skips them).
      const turns = fresh.filter((m) => m.role !== 'system');
      if (turns.length === 0 && fresh.length > 0) {
        for (const m of fresh) this.emit(id, { type: 'message', message: this.saveMessage({ id: m.id, sessionId: id, role: m.role, parts: m.parts, ts: now }) });
        return false;
      }
      if (fresh.length === 0) {
        // Shorter than before (a terminal /rewind): nothing to show, but a running CLI holds the longer history.
        // A compaction also shortens the chain; that is not a rewind (IDX-145).
        const rewound = !history.compacted && known.rows !== undefined && mark.rows !== undefined && mark.rows < known.rows;
        if (rewound && entry && !entry.paused) {
          this.deps.log(`session ${id}: transcript rewound outside IDX; restarting its Claude process`);
          await this.stop(id);
        }
        return false;
      }
      // IDX-77: the chat's newest entry is no longer on the main chain = the terminal went on from an earlier point
      // (a /rewind, or a resume of an older state): two branches. Both stay visible; the user can keep the chat's.
      // Checked against the whole main chain (not the mark's bounded tail). A compaction drops the rows before its
      // boundary from the chain without branching: not a fork.
      const chainRows = await fns.getSessionMessages(session.providerSessionId, { dir });
      const compacted = history.compacted || chainRows.some((r) => (r as { type: string }).type === 'system');
      // A branch from an earlier point shares a prefix with what the chat had; a chain sharing nothing was rewritten
      // (compaction), not branched.
      const knownIds = new Set(known.ids ?? []);
      const sharesPrefix = knownIds.size === 0 || chainRows.some((r) => knownIds.has(r.uuid));
      const fork = known.leaf !== null && !compacted && sharesPrefix && !chainRows.some((r) => r.uuid === known.leaf);
      this.showSynced(id, fresh, { count: turns.length, key: o.markerKey ?? mark.leaf ?? String(now), now, fork, ...(fork && known.leaf ? { chatLeaf: known.leaf } : {}) });
      for (const c of history.checkpoints) if (!known_.has(c.messageId)) this.store.setCheckpoint(c.messageId, c.checkpointId);
      logDebug(this.deps.log, `session ${id}: ${fresh.length} message(s) added outside IDX${fork ? ' (from an earlier point)' : ''}; reloaded before continuing`);
      if (entry && !entry.paused) await this.stop(id);
      return true;
    } catch (err) {
      this.deps.log(`transcript check for ${id} failed`, err);
      return false;
    }
  }

  /** Ticket 1983: one plain line while a long conversation is being read back. Shown only, never stored. */
  private readingSlow(id: string, slow: boolean): void {
    const messageId = `notice:reading:${id}`;
    if (!slow) return this.emit(id, { type: 'message_removed', messageId });
    this.emit(id, { type: 'message', message: { id: messageId, sessionId: id, role: 'system', ts: this.deps.now(), parts: [{ type: 'notice', kind: 'info', title: TRANSCRIPT_CHECK.readingTitle }] } });
  }

  /**
   * ticket 1915: when the newest conversation line added since the mark is one IDX already shows, nothing is new: the mark moves on from
   * the added bytes alone. False = read the transcript (nothing added, a line IDX does not know, or a file that cannot be read this way).
   */
  private async advanceMark(session: Session, known: NonNullable<ReturnType<SessionStore['getTranscriptMark']>>, fns: SessionStoreFns): Promise<boolean> {
    const providerSessionId = session.providerSessionId!;
    const dir = this.cwdFor(session);
    const info = await fns.getSessionInfo(providerSessionId, { dir });
    if (info?.fileSize === undefined || info.fileSize <= known.fileSize) return false;
    const folder = findTranscriptDir(await this.claudeConfigDirs(session), dir, providerSessionId);
    const rows = folder ? await appendedRows(transcriptFilePath(folder, dir, providerSessionId), known.fileSize, info.fileSize) : null;
    if (!rows) return false;
    const last = rows.at(-1);
    if (last && !this.store.knownMessageIds(session.id, [last.key]).has(last.key)) return false;
    this.store.setTranscriptMark(session.id, {
      lastModified: info.lastModified, fileSize: info.fileSize, leaf: last?.uuid ?? known.leaf,
      ...(known.rows === undefined ? {} : { rows: known.rows + rows.length }),
      ids: [...(known.ids ?? []), ...rows.map((r) => r.uuid)].slice(-TRANSCRIPT_MARK_IDS),
    });
    return true;
  }

  /**
   * Ticket 1844: a `/model` run in the terminal moves the chat's own model, so the chip shows it and the next chat turn runs on it. Source:
   * the CLI's own "Set model to ..." report among the rows read back (the newest one wins), matched to the chat's model list; unclear = unchanged.
   */
  private async followTerminalModel(id: string, fresh: readonly { parts: Message['parts'] }[]): Promise<void> {
    try {
      const titles = fresh.flatMap((m) => m.parts.flatMap((p) => (p.type === 'notice' ? [p.title] : []))).filter((t) => CLI_MARKUP.modelOutput.test(t));
      if (titles.length === 0) return;
      const list = await this.knownModels(id);
      let model: string | undefined;
      for (const t of titles) model = modelFromCliOutput(t, list) ?? model;
      if (model === undefined || model === this.get(id).model) return;
      await this.upDriver(id)?.setModel(model); // never waits for a start: a resume reads the terminal's rows itself
      this.update(id, { model });
    } catch (err) { this.deps.log(`session ${id}: following the terminal's model failed`, err); }
  }

  /**
   * IDX-270: sub-agent steps the chat does not hold yet (a run made in a terminal, or before the chat was imported) are stored
   * and shown quietly. They are not "new messages": they never count as turns added outside IDX, and a run IDX already
   * stored live (same ids) is left alone.
   */
  private restoreSubagentSteps(id: string, steps: readonly { id: string; role: Message['role']; parts: Message['parts']; ts: number; parentToolUseId?: string | undefined }[]): void {
    if (steps.length === 0) return;
    const known = this.store.knownMessageIds(id, steps.map((m) => m.id));
    for (const m of steps) {
      if (known.has(m.id)) continue;
      this.emit(id, { type: 'message', message: this.saveMessage({ id: m.id, sessionId: id, role: m.role, parts: m.parts, ts: m.ts, ...(m.parentToolUseId ? { parentToolUseId: m.parentToolUseId } : {}) }) });
    }
  }

  private update(id: string, patch: SessionPatch): Session {
    const session = this.withTurnStart(this.store.updateSession(id, { ...patch, updatedAt: this.deps.now() }));
    this.emit(id, { type: 'session', session });
    return session;
  }

  private facts(id: string): TurnFacts { return this.turns.get(id) ?? NO_TURN; }

  /**
   * Ticket 1875: the ONLY code that decides-and-stores a chat's status (`turn-state-guard.test.ts`). `turn-state.ts` says what follows
   * from what happened; this runs it. `changed` is false when the event changed nothing (an older run, or nothing to say).
   */
  private apply(id: string, what: Happened): { session: Session; changed: boolean } {
    const before = this.store.getSession(id);
    const at = this.deps.now();
    const state: TurnState = { ...this.facts(id), status: before?.status ?? 'idle', error: before?.lastError };
    const answer = next(state, { ...what, at } as TurnEvent);
    // A chat that is gone still has a process to forget; anything that would be stored or shown is an error, as before.
    if (!before && (answer === 'ignored' || answer.effects.length === 0)) return { session: undefined as unknown as Session, changed: false };
    if (!before) throw notFound('session', id);
    if (answer === 'ignored') return { session: this.withTurnStart(before), changed: false };
    const { status, error, ...facts } = answer.state;
    this.turns.set(id, facts);
    let session = before;
    for (const effect of answer.effects) {
      switch (effect.type) {
        case 'clearStopMarker': this.store.ledgerSet(`${RESTART_RESUME.ledger.stopPrefix}${id}`, undefined); break;
        case 'store': {
          // IDX-1434: a CLI's own output can carry its launch line (the chat token, env, --mcp-config): never stored or shown raw.
          const lastError = error === undefined || error === before.lastError ? error : redactCliOutput(error);
          session = this.store.updateSession(id, { status, lastError, updatedAt: at, ...(effect.touch ? { lastEventAt: at } : {}) });
          break;
        }
        case 'emit':
          if (before.status === status && before.lastError === session.lastError) break;
          if (before.status !== status && (status === 'idle' || status === 'done' || status === 'error')) {
            try { this.deps.turnOver?.(id); } catch (e) { this.deps.log(`turn over hook failed: ${(e as Error).message}`); }
          }
          this.emit(id, {
            type: 'status', status,
            ...(status === 'error' && facts.stop !== undefined ? { stop: facts.stop } : {}),
            ...(effect.attention === undefined ? {} : { attention: effect.attention }),
            ...(session.lastError === undefined ? {} : { error: session.lastError }),
          });
          break;
        case 'attention': this.deps.attention.sync(session, this.store.pendingPermissions(id).length > 0, effect.attention); break;
        // IDX-698: a turn that ends with a reply brings back a chat snoozed "Until it replies".
        case 'replyArrived': this.deps.snooze?.turnEnded(id); break;
        // IDX-729: a child chat's turn ending (or starting again) is the orchestration's business; fault-isolated, it never blocks the status.
        case 'orchestration':
          try { this.deps.orchestration?.statusChanged(id, status); } catch (e) { this.deps.log(`orchestration status hook failed: ${(e as Error).message}`); }
          break;
        case 'turnRunning':
          this.passing.cancel(id); // IDX-1899: something is running again: no carry-on on top of it
          this.restart.clear(id); // IDX-422: a turn running again (here or in the terminal) ends the interruption mark.
          // IDX-897: a turn running again ends a wait the person did not start (they took over); the host's own continue is kept.
          // ticket 1959: not for a turn the agent started by itself (a finished background task): nobody took over, so the wait stays.
          if (this.facts(id).origin !== undefined || session.handoff) {
            try { this.deps.limitResume?.turnStarted(id); } catch (e) { this.deps.log(`limit resume hook failed: ${(e as Error).message}`); }
          }
          this.turnRanWith.set(id, { model: before.model, chatOptions: before.chatOptions });
          break;
        case 'workChanged': this.deps.workChanged?.(); break;
        // IDX-1608: a coordinator's turn ended: look (after the context figure arrives) whether it should start fresh. Never blocks the status.
        case 'freshCheck':
          try { this.deps.fresh?.turnEnded(id); } catch (e) { this.deps.log(`fresh start hook failed: ${(e as Error).message}`); }
          break;
        case 'stopRow': this.noteStopped(id, effect.at); break;
      }
    }
    return { session: this.withTurnStart(this.store.getSession(id) ?? session), changed: true };
  }

  /**
   * IDX-920: one quiet line in a chat saying it read another chat (what, and from where). A system notice, so it shows even when the turn's
   * steps are folded. A chat that is gone is skipped.
   */
  notePastChatRead(sessionId: string, line: string): void {
    try { this.get(sessionId); } catch { return; }
    const message: Message = {
      id: `${RECALL.noticePrefix}${newId()}`, sessionId, role: 'system', ts: this.deps.now(),
      parts: [{ type: 'notice', kind: 'info', title: line }],
    };
    this.emit(sessionId, { type: 'message', message: this.saveMessage(message) });
  }

  private emit(sessionId: string, raw: SessionEvent): void {
    this.live.get(sessionId)?.deltas.flush();
    const event: SessionEvent = raw.type === 'message' && raw.message.role === 'user' ? { ...raw, message: this.records.stamp([raw.message])[0]! } : raw;
    this.deps.broadcast('session.event', { sessionId, event });
    if (event.type === 'message_removed' || (event.type === 'message' && event.message.role === 'user')) this.tellUnsent(sessionId);
    if (event.type === 'message' && (this.deps.limitResume || this.deps.limitContinue)) this.noteLimitForResume(sessionId, event.message);
  }

  /** ticket 1959: a paused message came or went: the chat is sent out again when its count of unsent messages changed. */
  private tellUnsent(sessionId: string): void {
    if (this.store.outboxUnsent(sessionId, this.deps.now() - SENDING.paused.askMs) === (this.unsentTold.get(sessionId) ?? 0)) return;
    const s = this.store.getSession(sessionId);
    if (s) this.emit(sessionId, { type: 'session', session: this.withTurnStart(s) });
  }

  /**
   * ticket 1993: a chat the restart did not carry on because its account is at its limit continues at the reset, like a chat whose own turn
   * hit the limit. Nothing when the person chose Ask, or when no reset time is known (the chat then asks for the person).
   */
  private armLimitAfterRestart(s: Session): void {
    try {
      if (limitModeOf(this.deps.settings?.get() ?? {}, s.projectId) !== 'auto') return;
      const noticed = this.store.listMessages(s.id, { limit: LIMIT_CARD.turnScanRows }).flatMap((m) => m.parts)
        .findLast((p) => p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected' && p.accountId === s.profileId);
      const told = noticed?.type === 'notice' ? noticed.resetsAt : undefined;
      const at = told !== undefined && told > this.deps.now() ? told : this.deps.accountResetAt?.(s.profileId);
      if (at !== undefined) this.deps.limitResume?.armHeld?.(s.id, at);
    } catch (e) { this.deps.log(`session ${s.id}: limit wait after the restart not set: ${(e as Error).message}`); }
  }

  /**
   * IDX-897: a usage-limit notice that says the turn was refused (Claude's own `rate_limit_event`, or a CLI failure the driver classified)
   * arms a continue at the reset. Extra usage alone never blocks, so its notice arms nothing. The line sent is Continue, except when a
   * CLI other than Claude refused the prompt before answering anything: then the prompt itself goes again (Claude keeps a refused prompt in
   * its transcript; the others may not). Fault-isolated: a failure here is logged and dropped.
   */
  private noteLimitForResume(sessionId: string, message: Message): void {
    try {
      const n = message.parts.find((p): p is Extract<Message['parts'][number], { type: 'notice' }> => p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected');
      if (!n || /extra usage|overage/i.test(n.title)) return;
      // ticket 1648: a limit of another account than the chat's own now arms nothing (the chat can send).
      if (n.accountId !== undefined && n.accountId !== this.store.getSession(sessionId)?.profileId) return;
      // ticket 1878: after this event is out, never inside the emit that wrote it.
      queueMicrotask(() => { void this.pauseForLimit(sessionId).catch((err: unknown) => this.deps.log(`messages of ${sessionId} not paused at the limit`, err)); });
      if (this.deps.limitContinue) { this.deps.limitContinue.onNotice(sessionId); return; }
      const kind = this.store.getSession(sessionId)?.kind;
      let text: string | undefined;
      if (kind && kind !== 'claude') {
        const tail = this.store.listMessages(sessionId, { limit: LIMIT_CARD.resume.tailRows }).filter((m) => m.parentToolUseId === undefined && m.queued !== true);
        const lastUser = [...tail].reverse().find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text'));
        const answered = lastUser ? tail.some((m) => m.ts >= lastUser.ts && m.id !== lastUser.id && (m.role === 'assistant' || m.role === 'tool')) : true;
        if (lastUser && !answered) text = lastUser.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim() || undefined;
      }
      this.deps.limitResume?.limitHit(sessionId, { resetsAt: n.resetsAt, ts: message.ts, text });
    } catch (e) { this.deps.log(`session ${sessionId}: limit resume note failed: ${(e as Error).message}`); }
  }
}
