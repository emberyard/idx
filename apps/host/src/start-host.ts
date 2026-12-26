import { randomBytes } from 'node:crypto';
import { FinishNotices } from './attention/finish-notices.js';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { EMAIL } from '@idx/protocol/config-email';
import { execFileSync } from 'node:child_process';
import { cpus, homedir, hostname, loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';
import { FINISH_NOTICE, TASK_ENDS,
  CONNECTIONS, DATA_PERMISSIONS, DEFAULT_PROFILE_ID, EAGER_RESUME_COUNT, ENV_INSECURE_SECRETS, insecureSecretsAllowed, DEFAULT_SESSION_TITLE, ENV_PHONE_DIR, ENV_PHONE_LOOPBACK_PAIRING, ENV_PHONE_DEFAULT_OFF, ENV_PHONE_PUSH_TEST_ORIGIN, HOST_BIND_ADDRESS, PHONE_REMOTE, PHONE_USAGE, HOST_PORT, HOST_TOKEN_BYTES, PROTOCOL_VERSION, USAGE_READERS,
  idxPaths, idxPathsFromRoot, hostUrl, type IdxPaths,
} from '@idx/protocol/config';
import type { DriverRegistry, ModelOption } from '@idx/protocol/driver';
import { ENV_CONTROL_CALLER, ENV_CONTROL_TOKEN, PROJECT_MEMORY } from '@idx/protocol/config-control';
import { CONTROL_TOOLS } from '@idx/protocol/control-tools';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { systemAdvertiser } from './phone/advertise.js';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { ProjectMemory } from './search/project-memory.js';
import { startRpcServer, type RpcClientInfo, type RpcServer } from '@idx/protocol/rpc/server';
import { AttentionService } from './attention/attention-service.js';
import { ClaudeCliService, fileRemembered, realRun } from './claude/cli-service.js';
import { logDebug, type HostDeps, type Log } from './context.js';
import { migrations, openDatabase, type Db } from './db/database.js';
import { clearAck, clearProblem, recordVersionSchema } from './db/recovery-files.js';
import { DiskWatch, type DiskNotice } from './health/disk-watch.js';
import { BackupService, preflightDatabase, problemFromOpenError, recordCleanState } from './db/safety.js';
import { releaseLock, reserveLock, writeLock } from './lockfile.js';
import { engineLockFields, engineMayStay } from './lifecycle/engine-stays.js';
import { AgentPresence, type PresenceAgent } from './profiles/agent-presence.js';
import { ProfileService } from './profiles/profile-service.js';
import { AccountService, type AccountProbe, type AccountServiceDeps, type EnvRun, type FetchFn } from './accounts/account-service.js';
import { watchOpenCodeConfig } from '@idx/adapter-opencode';
import { ACCOUNTS, CLAUDE_CLI, HOST_MAC_NAME_TIMEOUT_MS, KEEP_AWAKE, OUTSIDE_CHATS } from '@idx/protocol/config';
import { RECALL } from '@idx/protocol/config-recall';
import { AccountMetaStore } from './accounts/account-meta.js';
import { CostRepair } from './usage/cost-repair.js';
import { HideStored } from './db/hide-stored.js';
import { repairRecency } from './sessions/recency-repair.js';
import { read as readAgyUsage } from './usage-readers/agy.js';
import { cursorSessionHttp, read as readCursorUsage, readCursorKeychain } from './usage-readers/cursor.js';
import { read as readGrokUsage } from './usage-readers/grok.js';
import { read as readKimiUsage } from './usage-readers/kimi.js';
import { retitleUntitledChats, shortenAutoTitles } from './projects/chat-titles.js';
import { ProjectService } from './projects/project-service.js';
import { loadInsecureKey } from './secrets/insecure-key.js';
import { SecretStore, type SecretsProvision } from './secrets/secret-store.js';
import { loadHostId } from './headless/host-id.js';
import { registerCoreHandlers } from './router.js';
import { OutputsService } from './outputs/outputs-service.js';
import { LibrarySearch } from './search/library-search.js';
import { registerYantraImport } from './yantra-import/index.js';
import { DraftEdit } from './composer/draft-edit.js';
import { BrowserDriveHub } from './browser-drive.js';
import { OpenChatHub } from './open-chat.js';
import { phonePushBadge } from './phone/phone-badge.js';
import { PhoneService } from './phone/phone-service.js';
import { assembleOverview, liveServers, mcpNames, probeClis } from './connections/overview.js';
import type { PushTransport } from './phone/web-push.js';
import type { PhoneTailscale } from '@idx/protocol/schemas';
import { registerTrust } from './trust/index.js';
import { SharedInstructionsService } from './instructions/shared-instructions-service.js';
import { ToolboxService } from './toolbox/toolbox-service.js';
import { agentGetsGateway } from '@idx/protocol/config-toolbox';
import { ApprovalService } from './approvals/approval-service.js';
import { BypassNotifier, type EmailTransport } from './approvals/bypass-notifier.js';
import { EventMailer } from './approvals/event-mailer.js';
import { realpathSync } from 'node:fs';
import { SessionService, type AnswerExtra, type HandoffTerminals } from './sessions/session-service.js';
import { LastUsedStore } from './sessions/last-used.js';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { SPEND_ALERTS, formatUsd, monthStopApplies, resolveSpendLimits } from '@idx/protocol/config-spend';
import { SettingsService } from './settings/settings-service.js';
import { IntelService } from './intel/intel-service.js';
import { RulesService } from './rules/rules-service.js';
import { LayeredDefaultsService } from './rules/layered-defaults-service.js';
import { registerSubsystemE, subsystemEContextFrom, type SubsystemE, type SubsystemEContext } from './subsystem-e.js';
import { WindowService } from './windows/window-service.js';
import { visibleSessionIds } from './sessions/visible-sessions.js';
import { onRowProblem } from './util/tolerant.js';
import { reapOrphans } from './sessions/orphans.js';
import { ChildRegistry } from './proc/child-registry.js';
import { Admission } from './proc/admission.js';
import { ResourceBudget, chatSlots, countedTabs, shouldWarnLowMemory, simFromEnv } from './proc/resource-budget.js';
import type { ChatLifecycleSettings } from './sessions/chat-lifecycle.js';
import { children } from '@idx/protocol/proc';
import { ChatAgentsService } from './chat-agents/chat-agents-service.js';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import { ViewService } from './views/view-service.js';

import { HOST_VERSION } from './version.js';
import { MetricsService } from './metrics/metrics-service.js';
import type { LaunchEnv } from './accounts/account-env.js';
import { TICKET_KEY, UsageLedger } from './usage/usage-ledger.js';
import { UsageTimelineService } from './usage/usage-timeline.js';
import { USAGE_TIMELINE } from '@idx/protocol/config-usage-timeline';
import { UsageSamples } from './usage/usage-samples.js';
import { UsageMonitor } from './usage/usage-monitor.js';
import { MessageLedger } from './usage/message-ledger.js';
import { LiveRecorder } from './usage/live-record.js';
import { UsageResets } from './usage/usage-resets.js';
import { TerminalUsage } from './usage/terminal-usage.js';
import { FileScan } from './usage/file-scan.js';
import { FileArchive } from './usage/file-archive.js';
import { LastingUsage } from './usage/lasting-usage.js';
import { UsageRollup } from './usage/usage-rollup.js';
import { Reprice } from './usage/reprice.js';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import { SupervisorService } from './supervisor/supervisor-service.js';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { RunWatchService, readTokens } from './runwatch/run-watch-service.js';
import { readPidResources } from './runwatch/proc-resources.js';
import { RealSmokeScheduler, SmokeStore, runRealSmoke } from './smoke/real-smoke.js';
import { TimeLedger } from './time/time-ledger.js';
import { EventFeed } from './events/event-feed.js';
import { IncidentService } from './incidents/incident-service.js';
import { INCIDENTS } from '@idx/protocol/config-incidents';
import { EVENT_FEED } from '@idx/protocol/config-event-feed';
import { SignalsService, type SignalsSender } from './signals/signals-service.js';
import { postSignals } from './signals/signals-send.js';
import { macProductVersion } from './signals/signals-machine.js';
import { SIGNALS } from '@idx/protocol/config-signals';
import { MacPresence } from './phone/mac-presence.js';
import { DiagHistory } from './time/history.js';
import { ProjectCardService } from './projects/project-cards-service.js';
import { FoundFoldersService } from './found/found-service.js';
import { BgAgentsService } from './bgagents/bg-agents-service.js';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { CompareService, laneWorktreeOf } from './compare/compare-service.js';
import { WorktreeService } from './worktree/worktree-service.js';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { LinksService } from './links/links-service.js';
import { VoiceService } from './voice/voice-service.js';
import { PhoneAttachments, imagePreview } from './phone/attachments.js';
import { toolOutput } from './phone/tool-output.js';
import { localTranscriber } from './voice/local-whisper.js';
import { assemblyaiTranscriber } from './voice/assemblyai.js';
import { ShipStore } from './git/ship-store.js';
import { GitService } from './git/git-service.js';
import { PlanBook } from './git/plan-book.js';
import { ShipRunner, ghBinaryFor } from './git/git-run.js';
import { buildShipHost } from './git/ship-wiring.js';
import { PrService } from './links/pr-service.js';
import { REVIEW } from '@idx/protocol/config-review';
import { shipHoldReason } from './git/ship-hold.js';
import { SelfKillGuard } from './approvals/self-kill-guard.js';
import { SyncCheckService } from './sync/sync-check-service.js';
import { ChatRecapReader } from './recap/chat-recap.js';
import { ModelPicksService } from './settings/model-picks.js';
import { SafetyPrefsService } from './safety/safety-prefs.js';
import { LabsService, rollbackLosses } from './labs/labs-service.js';
import { CliBridge } from './cli-bridge/cli-bridge-service.js';
import { cliBridgeCommand, idxServerSpec } from './cli-bridge/command.js';
import { CallerIdentity, McpAudit, MemoryItems } from './cli-bridge/orchestrate.js';
import { AppMemoryService } from './memory/app-memory-service.js';
import { APP_MEMORY } from '@idx/protocol/config-memory';
import { LAB_TEST_FIXTURE, LABS_TEST_ENV } from './labs/test-fixture.js';
import { ContextLedger } from './context/context-ledger.js';
import { ContextChanges } from './context/context-changes.js';
import { answerContextReview } from './context/context-review.js';
import { ContextIntelService } from './sync/context-intel-service.js';
import { SnoozeService } from './snooze/snooze-service.js';
import { WorkService, type WorkNeed } from './work/work-service.js';
import { adoptMasterWorker, MasterService } from './work/master-service.js';
import { AsksService } from './work/asks-service.js';
import { MasterFresh } from './work/master-fresh.js';
import { MASTER_FRESH } from '@idx/protocol/config-master-memory';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { LimitContinueService } from './sessions/limit-continue.js';
import { linkContinued, runHandover } from './context/handover.js';
import { LimitResumeService } from './sessions/resume-at-reset.js';
import { AgentUpdatesService } from './agent-updates/agent-updates-service.js';
import { HealthService } from './health/health-service.js';
import { chatTimeline } from './health/chat-timeline.js';
import type { RepeatNotice } from '@idx/protocol/log-dedupe';
import { AnnotationService } from './annotations/annotation-service.js';
import { OrchestrationService } from './orchestration/orchestration-service.js';
import { ScheduleService } from './schedules/schedule-service.js';
import { stoppedByUser } from './sessions/restart-resume.js';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { workersCap } from '@idx/protocol/config-lead';
import { leadBrief, type BriefTurn } from '@idx/protocol/lead-brief';
import type { Message } from '@idx/protocol/schemas';
import { FrecencyService } from './frecency/frecency-service.js';
import { LessonsService } from './lessons/lessons-service.js';
import { OutsideChatsService, providerIds as outsideProviderIds } from './outside/outside-service.js';
import { RecallService } from './recall/recall-service.js';
import { MacActivityIndex } from './usage/mac-index.js';
import { warmFixedEvents } from './usage/usage-cost-cache.js';
import { startLoopWatch, type LoopWatch } from './health/loop-watch.js';
import { nameTimers } from './health/timer-names.js';
import { accountOfFileLookup } from './usage/account-of-file.js';
import { recallHomes as defaultRecallHomes } from './recall/sources.js';
import { samePlace } from './accounts/account-folders.js';
import type { RecallHomes } from './recall/sources.js';
import type { StoreHomes } from './outside/stores.js';
import { KeepAwakeService } from './power/keep-awake-service.js';
import { ErrorStore } from '@idx/protocol/log-file';
import { FRECENCY } from '@idx/protocol/config-frecency';
import { ACCOUNT_KIND_INFO, ACCOUNT_REFUSED, AGENT_UPDATES, ENV_FAKE_DRIVER, AGENT_CHOICE_LABEL, AGENT_PRESENCE, agentSwitchedOff, ANTIGRAVITY, APPROVALS, CODEX_CLI, COMPOSER, QUIET_FILES, CLI_BRIDGE, CHAT_MEMORY, CHAT_PROCESSES, CONTEXT_CHANGES, CONTEXT_INTEL, CONTEXT_REVIEW, GROK_CLI, HEALTH, LABS, LESSONS, LIMIT_CARD, OBSERVABILITY, REAL_SMOKE, TURN, UNITS, USAGE_BAR, USAGE_LEDGER, USAGE_SAMPLES, type LabFeature } from '@idx/protocol/config';
import type { GateAccount } from '@idx/protocol/config-orchestration';
import { accountSignedOut, limitReached, limitView } from '@idx/protocol/limit-view';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { describeError } from '@idx/protocol/observability';
import { dirname, join } from 'node:path';
import { GeminiCliService } from './gemini/gemini-cli-service.js';
import { GrokCliService } from './grok/grok-cli-service.js';
import { GrokDriver } from '@idx/adapter-grok';
import { CursorCliService } from './cursor/cursor-cli-service.js';
import { KimiCliService } from './kimi/kimi-cli-service.js';
import { CodexCliService } from './codex/codex-cli-service.js';
import { CodexSafetyService } from './codex/codex-safety.js';
import { CodexDriver, offeredModes, probeCodexCatalog } from '@idx/adapter-codex';
import { createAddedAcpDriver, createKimiDriver } from '@idx/adapter-kimi';
import { ACP_COPY, ACP_USAGE } from '@idx/protocol/config-acp-agents';
import { AcpAgentService } from './acp/acp-agent-service.js';
import { OpenCodeCliService } from './opencode/opencode-cli-service.js';
import { VeniceCatalog, type VeniceFetch } from './opencode/venice-catalog.js';
import { VENICE } from '@idx/protocol/config-venice';
import { createOpenCodeDriver } from '@idx/adapter-opencode';
import { DshCliService } from './dsh/dsh-cli-service.js';
import { createDshDriver } from '@idx/adapter-dsh';
import { CursorAcpDriver, toModelOptions } from '@idx/adapter-cursor';
import { toModelInfo } from './sessions/model-cache.js';
import type { ShellEnvService } from './env/shell-env.js';
import type { ClaudeDefaults } from '@idx/protocol/schemas';
import { SessionStore } from './sessions/session-store.js';
import type { SessionStoreFns } from '@idx/adapter-claude';

/** The command a chat will run, as a full path. A package name is never looked up. */
function resolveAgentCommand(command: string): string {
  if (command.startsWith('/')) {
    try { accessSync(command, constants.X_OK); return command; } catch { throw new Error(`${command} is not installed.`); }
  }
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (dir === '') continue;
    const file = join(dir, command);
    try { accessSync(file, constants.X_OK); return file; } catch { /* the next directory */ }
  }
  throw new Error(command === 'npx' || command === 'uvx' ? `${command} was not found.` : `${command} is not installed.`);
}

export interface StartHostOptions {
  /** IDX-549 (tests): when the daily backup check first runs and how often it repeats. */
  backupTiming?: { firstCheckDelayMs?: number; checkEveryMs?: number } | undefined;
  /** IDX-716 (tests): where the CLIs' own chat stores are (a scratch home); default: the host's HOME and the CLIs' env overrides. */
  outsideHomes?: (() => StoreHomes) | undefined;
  /** IDX-920: where the past-chats index looks (tests pass a scratch home). */
  recallHomes?: (() => RecallHomes) | undefined;
  /** IDX-742: a brand-new data folder (no chats, safety prefs never imported) starts in Autonomous. Only the real entry (main.ts) turns this on. */
  autonomousDefault?: boolean | undefined;
  /** IDX-708 (tests): the Labs registry to use instead of `LABS.features`. */
  labsFeatures?: readonly LabFeature[] | undefined;
  dataDir?: string | undefined;
  port?: number | undefined;
  /** IDX-701: the address to listen on (default 127.0.0.1). main.ts allows only loopback or a Tailscale address. */
  bind?: string | undefined;
  /**
   * The FULL connection token. IDX-1334: the desktop passes it over stdin and it is never written to disk. Absent: a new random token,
   * returned as `RunningHost.token`. A headless host that made its own also writes it to `tokenFile` (the ssh flow reads it there).
   */
  token?: string | undefined;
  /** IDX-1334: a headless host's own token file, outside the data folder (`headlessTokenPath`): `{ token, port }`, 0600 in a 0700 folder. */
  tokenFile?: string | undefined;
  /** IDX-701: started with `--headless` (no desktop); reported by `host.info`. */
  headless?: boolean | undefined;
  /** IDX-701: a headless host's own secrets key (Secret Service or key file), instead of waiting for the desktop. */
  secretsSelfProvide?: (() => Promise<SecretsProvision>) | undefined;
  /** A registry, or a builder that gets the host's `claude` resolver (IDX-46) for the real Claude driver. */
  drivers?: DriverRegistry | ((ctx: { claudeCli: ClaudeCliService; settings: SettingsService; paths: IdxPaths; labs: LabsService; /** IDX-1166: the reason a request is held while the chat's ship hold is on (the agent's own push or PR write during a fix), else null. */ shipHold: (sessionId: string, tool: string, input: unknown) => string | null; /** IDX-1726: the same without the self-kill hold (Run without asking never holds one). */ shipHoldOnly: (sessionId: string, tool: string, input: unknown) => string | null; /** IDX-1726: the words when this request would hit one of IDX's own processes (a definite match only), else null. Run without asking warns with it. */ selfKillWarn: (tool: string, input: unknown) => { kind: string; reason: string } | null }) => DriverRegistry) | undefined;
  /** IDX-46: check that a `claude` CLI exists before every Claude launch (the daemon with the real driver). */
  claudePreflight?: boolean | undefined;
  /** Ticket 1384: which agents can run (tests pass one with fake probes). Default: the real look when `claudePreflight` is on, else none. */
  agentPresence?: AgentPresence | null | undefined;
  /** IDX-63: what new chats inherit from ~/.claude/settings.json (the daemon with the real driver). */
  claudeDefaults?: (() => ClaudeDefaults) | undefined;
  /** Real CLI runs: warn when a chat's transcript is not being written. */
  checkTranscripts?: boolean | undefined;
  /** IDX-63: Claude transcript access for terminal chats; the real SDK functions when absent. */
  claudeSessions?: SessionStoreFns | undefined;
  /** Cold-start model list (no session needed); gets the host's `claude` resolver. Absent = the cache only. */
  modelProbe?: ((ctx: { claudeCli: ClaudeCliService; paths: IdxPaths }) => () => Promise<ModelOption[]>) | undefined;
  /** IDX-78: per-account model list + accountInfo() (Settings ▸ Accounts, the picker's host API). Absent = none. */
  accountProbe?: ((ctx: { claudeCli: ClaudeCliService; paths: IdxPaths }) => AccountProbe) | undefined;
  /** IDX-747: the raw SDK usage answer for one Claude account (no chat, no turn). Absent = Re-check says this Mac cannot read it (fake driver, tests). */
  /** IDX-1763: one small tool-less Claude call for chat titles. Absent (tests, fake driver) = Claude does not write titles. */
  titleCall?: ((ctx: { claudeCli: ClaudeCliService; paths: IdxPaths }) => ((input: string) => Promise<string | null>) | undefined) | undefined;
  usageReader?: ((ctx: { claudeCli: ClaudeCliService; paths: IdxPaths; resolveLaunch: (accountId: string) => Promise<LaunchEnv> }) => ((accountId: string) => Promise<unknown>) | undefined) | undefined;
  /** IDX-78: the custom endpoint "Check" fetch (tests). */
  accountFetch?: FetchFn | undefined;
  /** IDX-98: a Gemini account's catalog with no chat (initialize + session/new, no prompt); gets the resolved `gemini`. Absent = none. */
  geminiProbe?: ((ctx: { geminiCli: GeminiCliService; paths: IdxPaths }) => NonNullable<AccountServiceDeps['geminiProbe']>) | undefined;
  /** IDX-532: a Grok account's catalog with no chat and no prompt; gets the Grok finder + settings. Absent = Grok lists are learnt from running chats only. */
  grokProbe?: ((ctx: { grokCli: GrokCliService; settings: SettingsService; paths: IdxPaths }) => NonNullable<AccountServiceDeps['grokProbe']>) | undefined;
  /** IDX-532: the same for a Cursor account. */
  cursorProbe?: ((ctx: { cursorCli: CursorCliService; paths: IdxPaths }) => NonNullable<AccountServiceDeps['cursorProbe']>) | undefined;
  /** IDX-1167: the same for a Codex account (`model/list` over `codex app-server`; no thread, no prompt). */
  codexProbe?: ((ctx: { codexCli: CodexCliService; paths: IdxPaths; modes: () => string[] }) => NonNullable<AccountServiceDeps['codexProbe']>) | undefined;
  /** IDX-969: the same for a Kimi account. */
  kimiProbe?: ((ctx: { kimiCli: KimiCliService; paths: IdxPaths }) => NonNullable<AccountServiceDeps['kimiProbe']>) | undefined;
  /** IDX-970: the same for an OpenCode account. */
  opencodeProbe?: ((ctx: { opencodeCli: OpenCodeCliService; paths: IdxPaths }) => NonNullable<AccountServiceDeps['opencodeProbe']>) | undefined;
  /** IDX-1700: the fetch used to read Venice's public model list (tests pass a fake; a fake-driver host never reads it). */
  veniceFetch?: VeniceFetch | undefined;
  /** Tests: a resolver with injected filesystem / shell. */
  claudeCli?: ClaudeCliService | undefined;
  /** IDX-38: injectable Gemini CLI finder (tests). */
  geminiCli?: GeminiCliService | undefined;
  /** IDX-458: injectable Grok CLI finder (tests). */
  grokCli?: GrokCliService | undefined;
  /** IDX-459: injectable Cursor CLI finder (tests). */
  cursorCli?: CursorCliService | undefined;
  /** IDX-1167: injectable Codex CLI finder (tests). */
  codexCli?: CodexCliService | undefined;
  /** IDX-969: injectable Kimi CLI finder (tests). */
  kimiCli?: KimiCliService | undefined;
  /** IDX-970: injectable OpenCode CLI finder (tests). */
  opencodeCli?: OpenCodeCliService | undefined;
  /** IDX-971: injectable DeepSeek Harness finder (tests). */
  dshCli?: DshCliService | undefined;
  /** The login-shell env main.ts merged into process.env (Settings ▸ Refresh re-runs it). Absent = not managed. */
  shellEnv?: ShellEnvService | undefined;
  eagerResume?: number | undefined;
  register?: ((ctx: HostContext) => void | Promise<void>) | undefined;
  /** Subsystem E (terminals, files, Gemini driver) is always on; tests may inject a fake PTY spawner and CLI finder. */
  subsystemE?: Partial<Pick<SubsystemEContext, 'spawn' | 'exec' | 'onClaudeSession' | 'geminiWhich'>> | undefined;
  log?: Log | undefined;
  /** ticket 1867 (tests): free bytes of the disk that holds the data folder. */
  freeBytes?: ((dir: string) => number | null) | undefined;
  /** Ticket 521: where the logger reports a warning that keeps repeating (`hostObservability().onRepeat`); the host turns it into `health.notice`. */
  logRepeats?: { onRepeat: (cb: (n: RepeatNotice) => void) => void } | undefined;
  now?: (() => number) | undefined;
  /**
   * Tests/CLI without the desktop: unlock the secret store with a key file next to idx.db instead of waiting for the
   * desktop's keychain key (IDX-34). Defaults to `IDX_INSECURE_SECRETS=1`; the app never sets it.
   */
  insecureSecrets?: boolean | undefined;
  /** The provider token the spawning desktop wrote to stdin (main.ts reads it; it is never in the env). */
  secretsProviderToken?: string | undefined;
  /** IDX-68 tests: runs `claude auth status` for account checks (default: the real CLI with the account's env). */
  accountRun?: EnvRun | undefined;
  /** IDX-67: where host error records go (main.ts passes the one its last-resort handlers use). */
  errors?: ErrorStore | undefined;
  /** IDX-496 tests: where usage Export writes (default: the Downloads folder). */
  usageExportDir?: (() => string) | undefined;
  /** IDX-709 tests: never start the daily real-CLI timer. */
  noSmokeScheduler?: boolean | undefined;
  /** IDX-732 tests: where time Export writes (default: the Downloads folder). */
  timeExportDir?: (() => string) | undefined;
  /** IDX-624 tests: the phone app folder (null = none) and Tailscale facts without running the CLI. */
  phoneDir?: string | null | undefined;
  phoneTailscale?: ((port: number) => Promise<PhoneTailscale>) | undefined;
  /** IDX-1344 tests: this Mac's home addresses and Bonjour name, instead of reading the real ones. */
  phoneLan?: { addresses: () => string[]; localHostName: () => string | null } | undefined;
  /** IDX-624 S2 tests: a fake push service (no real Apple / Google call). */
  phonePushTransport?: PushTransport | undefined;
  /** IDX-1356: false = never advertise the Mac with Bonjour (tests; test runs under vitest never do anyway). */
  phoneAdvertise?: boolean | undefined;
  /** IDX-1364 (tests): this host's channel for its default phone port, and a Nightly channel folder (serves the Nightly phone updates). */
  phoneChannel?: { channel: 'stable' | 'nightly' | 'dev'; nightlyDir?: string | undefined } | undefined;
  /** Ticket 1583 tests: a stand-in sender (no real request ever leaves a test) and an environment, so each off switch can be driven. */
  /** IDX-1601: the second-thread stall watch (names what held the thread; writes to `host.jsonl`). Default on, except under vitest. `blockedMs` / `pollMs` shorten it for a test. */
  loopWatch?: boolean | { blockedMs?: number; pollMs?: number } | undefined;
  /** IDX-1716 tests: no event feed timer (the feed still writes at start and before each tool answer). */
  eventFeedTimers?: boolean | undefined;
  signals?: { send?: SignalsSender; env?: Record<string, string | undefined>; channel?: 'stable' | 'nightly' | 'dev'; fakeDriver?: boolean; timers?: boolean } | undefined;
  /** IDX-1362: phone access for a Mac that never switched it. Default on, except under vitest or with `ENV_PHONE_DEFAULT_OFF=1`. */
  phoneDefaultOn?: boolean | undefined;
  /** IDX-1356 (tests): a stand-in advertiser, the Mac's name, the service type and a shorter request life for the find pairing. */
  phoneFind?: { advertiser?: import('./phone/advertise.js').Advertiser; macName?: () => string | null; type?: string; requestMs?: number; exchanges?: Partial<Record<keyof typeof PHONE_FIND.exchanges, number>> } | undefined;
  /** IDX-916 tests: a fake email sender (no real email ever leaves a test). Default: Resend over HTTPS. */
  bypassEmailTransport?: EmailTransport | undefined;
}

export interface HostContext {
  readonly deps: HostDeps;
  readonly server: RpcServer;
  readonly profiles: ProfileService;
  readonly accounts: AccountService;
  readonly projects: ProjectService;
  readonly windows: WindowService;
  readonly attention: AttentionService;
  readonly sessions: SessionService;
  readonly settings: SettingsService;
  readonly secrets: SecretStore;
  readonly subsystemE: SubsystemE;
  readonly claudeCli: ClaudeCliService;
  readonly geminiCli: GeminiCliService;
  readonly grokCli: GrokCliService;
  readonly metrics: MetricsService;
  readonly usage: UsageLedger;
  /** IDX-1846: the incident record (what went wrong). */
  readonly incidents: IncidentService;
  /** IDX-732: the time ledger (tests drive focus and presence through it). */
  readonly time: TimeLedger;
  /** Ticket 1583: the daily anonymous counts. */
  readonly signals: SignalsService;
  readonly errors: ErrorStore;
  /** IDX-624 phone remote; IDX-690: tests wait on `phone.push.idle()` instead of sleeping. */
  readonly phone: PhoneService;
}

/** IDX-1334: a headless host's own token, written atomically and owner-only; never into the data folder. */
function writeTokenFile(file: string, token: string, port: number): void {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  chmodSync(dir, DATA_PERMISSIONS.dirMode);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ token, port }), { mode: DATA_PERMISSIONS.fileMode });
  renameSync(tmp, file);
}

export interface RunningHost {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  readonly paths: IdxPaths;
  readonly context: HostContext;
  readonly eagerResume: Promise<void>;
  /** IDX-1334: live work in plain words (running turns, waiting approvals, open scheduled runs, phone connections); empty when none. */
  busy(): string[];
  /** IDX-1334: an older desktop pinged with the old-shape (bridge) token: it cannot adopt this host. */
  oldDesktopKnocked(): boolean;
  close(): Promise<void>;
}

/** Startup sweep: archive (never delete) sandboxes idle longer than the user's setting. Never blocks startup. */
export function applySandboxCleanup(projects: ProjectService, settings: SettingsService, log: Log): void {
  try {
    const archived = projects.archiveIdleSandboxes(settings.get().sandboxCleanupDays);
    projects.noteIdleSweep(archived.length);
    if (archived.length > 0) log(`archived ${archived.length} idle sandbox(es): ${archived.map((p) => p.id).join(', ')}`);
  } catch (err) {
    log('sandbox cleanup failed', err);
  }
}

/**
 * IDX-66/108 startup sweep (idempotent, never blocks startup): sandboxes are normalised (ProjectService.normalizeSandboxes)
 * and chats still titled "New session" take their first prompt as title. Nothing is moved or deleted.
 */
export function applyNavMigration(projects: ProjectService, db: Db, log: Log): void {
  try {
    // Titles first, so a converted untitled quick chat can take its first chat's real title.
    const renamed = retitleUntitledChats(db);
    if (renamed > 0) log(`titled ${renamed} untitled chat(s) from their first prompt`);
    const titles = shortenAutoTitles(db); // IDX-180: long auto titles shortened for display (full text kept); renames untouched
    if (titles.shortened > 0 || titles.projects > 0) log(`shortened ${titles.shortened} chat title(s) and ${titles.projects} sandbox name(s) (${titles.classified} classified)`);
    // IDX-108/110: sandboxes "saved in place" become sandbox projects; multi-chat or pinned quick chats show under Projects.
    const changed = projects.normalizeSandboxes();
    if (changed.length > 0) log(`listed ${changed.length} sandbox(es) under Projects`); // IDX-67: names come from prompts, never logged
  } catch (err) {
    log('quick-chat migration failed', err);
  }
}

const ok = { ok: true as const };

/** The Mac's own name as its owner set it (System Settings > General > About), not the network host name. Never throws. */
function macDisplayName(): string {
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: HOST_MAC_NAME_TIMEOUT_MS }).trim();
      if (out) return out;
    } catch { /* fall back to the host name */ }
  }
  return hostname().split('.')[0] || hostname();
}

/**
 * IDX-1362: phone access on by default only for the Mac app: a Mac with its desktop open. Review D-1: a headless host (a remote Linux box,
 * a cloud VM, `idx-host --headless`) or any other platform keeps it off, so nothing listens on a public interface and nothing is
 * advertised until someone turns it on. Test runs and the live scripts opt out (VITEST, IDX_PHONE_DEFAULT_OFF=1).
 */
export function phoneOnByDefault(o: { headless: boolean; platform: NodeJS.Platform; env: NodeJS.ProcessEnv }): boolean {
  if (o.headless || o.platform !== 'darwin') return false;
  return !(o.env.VITEST || o.env[ENV_PHONE_DEFAULT_OFF] === '1');
}

export async function startHost(options: StartHostOptions = {}): Promise<RunningHost> {
  const paths = options.dataDir ? idxPathsFromRoot(options.dataDir) : idxPaths(homedir());
  const now = options.now ?? Date.now;
  const log: Log = options.log ?? ((message, extra) => { console.error(`[idx-host] ${message}`, extra ?? ''); });
  for (const dir of [paths.root, paths.sandboxes, paths.logs]) mkdirSync(dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  // Owner-only data folder, also when an older build or Electron created it with the default 0755.
  for (const dir of [paths.root, paths.logs]) chmodSync(dir, DATA_PERMISSIONS.dirMode);
  const bind = options.bind ?? HOST_BIND_ADDRESS;

  let db: ReturnType<typeof openDatabase>;
  let server: RpcServer;
  const errors = options.errors ?? new ErrorStore(join(paths.root, OBSERVABILITY.errors.dir, OBSERVABILITY.errors.file), { version: HOST_VERSION, home: homedir(), now });
  const token = options.token ?? randomBytes(HOST_TOKEN_BYTES).toString('hex');
  // IDX-1334: the bridge-only credential (a tool server with no chat, e.g. the `claude mcp add` line). It reaches mcp.call and toolbox.bridge only.
  const bridgeToken = randomBytes(HOST_TOKEN_BYTES).toString('hex');
  // IDX-1334: set once the chat identity exists (a little later in startup); until then no chat token is accepted.
  let verifyChat: ((chatId: string, chatToken: string) => boolean) | null = null;
  // IDX-1334: only an older desktop pings with the bridge token (it reads it as the old `token`); a tool server never calls host.ping.
  let oldDesktopKnocked = false;
  let reportedHostId = 'unknown';
  // IDX-550: a stored row that cannot be read is skipped and logged here, and shows quietly in Diagnostics (an error record of kind `row`).
  onRowProblem((p) => {
    log(`skipped unreadable ${p.table} row ${p.id} (${p.column}): ${p.reason}`);
    errors.add({ component: 'host.db', kind: 'row', message: `${p.table} ${p.id} (${p.column}): ${p.reason}`, context: { reason: p.table } });
  });
  // IDX-550: the host is all-or-degraded, never half. A step after the server is listening that fails is logged, recorded and skipped; 'ready' is always sent after the last one.
  const phase = <T>(name: string, fn: () => T, fallback: T): T => {
    try { return fn(); } catch (err) {
      log(`startup step "${name}" failed; the host carries on without it`, err);
      errors.add({ component: 'host', kind: 'startup', message: `startup step ${name} failed: ${err instanceof Error ? err.message : String(err)}`, context: { reason: name } });
      return fallback;
    }
  };
  let reserved = false;
  try {
    // Claim the data dir only inside this block: a throw before the claim used to leave the reservation held.
    // A claim that fails because this process already holds the dir must not drop that other hold.
    reserveLock(paths.lockfile);
    reserved = true;
    // IDX-549: apply a requested restore, check the file, and take the backup before a pending migration. Throws DbProblemError
    // when idx.db must not be opened as it is (the desktop shows the Recovery screen); a zero-byte file is never a clean install.
    await preflightDatabase(paths.root, { appSchema: migrations.length, now, log, appVersion: HOST_VERSION });
    db = openDatabase(paths.db);
    clearAck(paths.root);
    clearProblem(paths.root);
    recordCleanState(paths.root, migrations.length, now());
    recordVersionSchema(paths.root, HOST_VERSION, migrations.length);
  } catch (err) {
    if (reserved) releaseLock(paths.lockfile);
    throw problemFromOpenError(paths.root, err, { appSchema: migrations.length, now: now(), appVersion: HOST_VERSION }) ?? err;
  }
  // ticket 1867: the one low-disk check (the windows are told through `disk.low`, set up with the other broadcasts below).
  let diskNotice: (n: DiskNotice) => void = () => undefined;
  let archiveFull: (line: string, capBytes: number) => void = () => undefined;
  const disk = new DiskWatch({ dataDir: paths.root, now, log, broadcast: (n) => diskNotice(n), free: options.freeBytes });
  const backups = new BackupService({ db, dataDir: paths.root, now, log, onWriteFailed: () => disk.writeFailed(), ...(options.backupTiming ?? {}) });
  /** Review D-4: set once the phone service exists (the window that asked for a pairing code closed). */
  let onRpcClientClose: (client: RpcClientInfo) => void = () => undefined;
  // IDX-1601: a second thread names whatever holds this one (a call, or a timer) when it stalls, while it is still stuck.
  const watchOpt = options.loopWatch ?? !process.env.VITEST;
  const loopWatch: LoopWatch | null = watchOpt === false
    ? null
    : startLoopWatch(join(paths.logs, OBSERVABILITY.log.hostFile), { onError: (err) => { log('the stall watch could not start', err); }, onPauses: (line) => { logDebug(log, line); }, ...(typeof watchOpt === 'object' ? watchOpt : {}) });
  // IDX-1670: every timer callback is a named section too, so a stall inside a timer names the timer (it read "no named task" before).
  const unnameTimers = loopWatch ? nameTimers(loopWatch) : null;
  try {
    server = await startRpcServer({
      ...(loopWatch ? { trace: loopWatch } : {}),
      host: bind, port: options.port ?? HOST_PORT, token,
      scoped: { chat: (chatId, chatToken) => verifyChat?.(chatId, chatToken) === true, bridgeToken: () => bridgeToken },
      onScopedRefused: (client, method) => {
        if (client.role === 'bridge' && method === 'host.ping' && !oldDesktopKnocked) { oldDesktopKnocked = true; log('an older desktop pinged with the old-shape token'); }
      },
      health: () => ({ ok: true, hostId: reportedHostId, version: HOST_VERSION }),
      onClientClose: (client) => onRpcClientClose(client),
      onError: (err) => {
        log('rpc handler failed', err);
        // IDX-67: an unexpected handler failure (not a typed RpcError the UI already explains) is an error record.
        errors.add({ component: 'host', kind: 'rpc', ...describeError(err, homedir()) });
      },
    });
  } catch (err) {
    unnameTimers?.(); loopWatch?.stop();
    db.close();
    releaseLock(paths.lockfile);
    throw err;
  }

  // IDX-624 S2: phone alerts watch the same broadcasts the windows get (set once the phone service exists).
  let broadcastTap: ((event: string, payload: unknown) => void) | null = null;
  const deps: HostDeps = { db, paths, now, log, broadcast: (event, payload) => { server.broadcast(event, payload); broadcastTap?.(event, payload); } };
  const insecure = options.insecureSecrets ?? insecureSecretsAllowed(process.env);
  if (!insecure && process.env[ENV_INSECURE_SECRETS] === '1') log(`${ENV_INSECURE_SECRETS} ignored: a shipped build keeps profile secrets in the keychain`);
  if (insecure) log(`${ENV_INSECURE_SECRETS}: profile secrets use a key file next to the database, not the keychain`);
  let profilesRef: ProfileService | null = null;
  const secrets = new SecretStore(deps, {
    providerToken: options.secretsProviderToken,
    insecureKey: insecure ? loadInsecureKey(paths.root) : undefined,
    hasPlaintext: () => profilesRef?.hasPlaintext() ?? false,
    selfProvide: options.secretsSelfProvide,
  });
  let accountsRef: AccountService | null = null;
  let settingsRef: SettingsService | null = null;
  let presenceRef: AgentPresence | null = null;
  /** Ticket 1387: the person switched this agent off (Settings › Agents and accounts, the old Kimi/OpenCode switches, Labs › Codex). Read live. */
  const agentOff = (agent: string): boolean => agentSwitchedOff(settingsRef?.get(), agent) || (agent === 'codex' && labs.state(CODEX_CLI.labId) === 'off');
  /** Switched off, or known to be missing here: nothing runs it, nothing offers it. */
  const agentCannotRun = (agent: string): boolean => agentOff(agent) || (presenceRef !== null && !presenceRef.usable(agent as PresenceAgent));
  const offered = (read: (() => boolean | undefined) | undefined): boolean => read == null || read() !== false;
  const profiles = new ProfileService(deps, secrets, {
    prepareFolder: async (a) => { await accountsRef?.prepareFolder(a); },
    codexOffered: () => labs.state(CODEX_CLI.labId) !== 'off',
    kimiEnabled: () => offered(() => settingsRef?.get().kimiEnabled),
    opencodeEnabled: () => offered(() => settingsRef?.get().opencodeEnabled),
    agentUsable: (agent) => presenceRef?.usable(agent as PresenceAgent) ?? true,
    agentOff,
  });
  profilesRef = profiles;
  secrets.onUnlock(() => {
    const moved = profiles.encryptPlaintext();
    if (moved > 0) log(`moved ${moved} plaintext profile value(s) into the encrypted secret store`);
  });
  secrets.unlockInsecure();
  if (options.secretsSelfProvide && !insecure) {
    const st = await secrets.unlockSelf();
    log(`secrets: ${st.state}${st.message ? ` (${st.message})` : ''}`);
  }
  const hostId = phase('host id', () => loadHostId(paths.root), 'unknown');
  reportedHostId = hostId;
  const projects = new ProjectService(deps);
  const views = new ViewService(deps);
  const metrics = new MetricsService(db, now);
  try { metrics.prune(); } catch (err) { log('metrics prune failed', err); }
  const windows = new WindowService(deps, views, () => { metrics.count('projectSwitches'); usage.recordEvent('switch', 'project.switch'); });
  const attention = new AttentionService(deps);
  const settings = new SettingsService(deps);
  settingsRef = settings;
  profiles.syncKimi(true);
  profiles.syncOpenCode(true);
  // IDX-698: snoozed chats (kept in idx.db; a time that passed while closed wakes at start()).
  const snoozeStore = new SessionStore(db);
  const snooze = new SnoozeService({
    db, now, session: (id) => snoozeStore.getSession(id), markNewReply: (s) => { attention.raise(s, 'done'); },
    changed: (items) => deps.broadcast('snooze.changed', { items }),
  });
  // IDX-897: continue at the limit reset, kept in idx.db; re-armed at start() (a reset that passed while closed continues then).
  let sendForResume: ((sessionId: string, text: string) => Promise<unknown>) | null = null;
  let resetForResume: ((profileId: string) => number | undefined) | null = null;
  // A wait is armed only when the continue policy chooses to wait. The old switch no longer arms one by itself.
  const arming = { current: false };
  let resumeRoom: (() => number) | null = null; // ticket 1972: the machine-wide room, known once chats are up
  let repaintPaused: (() => void) | null = null;
  let refreshAwake: (() => void) | null = null;
  const limitResume = new LimitResumeService({
    db, now, log: (m) => log(m),
    session: (id) => snoozeStore.getSession(id),
    pendingApprovals: (id) => snoozeStore.pendingPermissions(id).length,
    // Ticket 1384: a chat whose agent was uninstalled is not woken at the reset (it says why); Antigravity never reaches here.
    agentGone: (s) => s.kind !== 'shell' && s.kind !== 'acp' && agentCannotRun(s.kind),
    send: (sessionId, text) => (sendForResume ? sendForResume(sessionId, text) : Promise.reject(new Error('chats are not ready'))),
    autoOn: () => arming.current,
    metered: (s) => { try { return profiles.isMetered(s.profileId); } catch { return false; } },
    resetFor: (profileId) => resetForResume?.(profileId),
    roomFor: () => resumeRoom?.() ?? LIMIT_CARD.resume.perCheck,
    changed: (items) => { deps.broadcast('limitResume.changed', { items }); attention.refresh(); repaintPaused?.(); refreshAwake?.(); },
  });
  // IDX-1113: the update centre's agent rows (real app only, like the CLI pre-flights: a test host never reaches for the machine's CLIs). Reads versions; runs only when asked.
  const agentUpdates = options.claudePreflight ? new AgentUpdatesService({
    db, now, log: (m, e) => log(m, e),
    changed: (state) => deps.broadcast('agentUpdates.changed', { state }),
    busy: () => new Set(snoozeStore.listSessions({}).filter((x) => x.status === 'working').map((x) => x.kind)),
    off: agentOff, // Ticket 1387: no update check for a switched-off agent
    backupDir: join(paths.root, AGENT_UPDATES.major.backupFolder), // IDX-1706
  }) : undefined;
  const rules = new RulesService({ db: deps.db, now: deps.now, settings });
  const intel = new IntelService({ paths: deps.paths, now: deps.now, log: deps.log, settings, projects });
  const usage = new UsageLedger({
    db, now, settings, log,
    account: (id) => ({ kind: profiles.kind(id), metered: profiles.isMetered(id) }),
    exportDir: options.usageExportDir ?? (() => join(homedir(), USAGE_LEDGER.exportDir)),
  });
  // IDX-1846: the incident record; the desktop's pending lines (host restarts, missed pings, window errors) are read at start and on a timer.
  const incidents = new IncidentService({ db, now, settings, appVersion: HOST_VERSION, root: paths.root, log });
  try { incidents.drain(); } catch (err) { log('incident file not read', err); }
  const incidentTimer = setInterval(() => { try { incidents.drain(); } catch { /* next pass */ } }, INCIDENTS.drainMs);
  incidentTimer.unref?.();
  // Ticket 1762: puts chats bumped by bookkeeping back to their last real message, once (one column, nothing deleted).
  try { repairRecency(db, log); } catch (err) { log('recency repair skipped', err); }
  // IDX-1519: rewrites cost figures stored before the driver fix, once, in the background after start (see cost-repair.ts).
  const costRepair = new CostRepair(db, { log });
  let hideStored: HideStored | undefined;
  // IDX-709: Off until the person switches it on (Settings > Diagnostics); results live in the data folder.
  const smokeStore = new SmokeStore(join(paths.root, REAL_SMOKE.fileName));
  const smokeScheduler = new RealSmokeScheduler({ enabled: () => settings.get().dailyRealCliCheck === true, store: smokeStore, run: async () => {
    // IDX-1272: the Ask-first probe on Grok through the app's own driver, when Grok is installed (it once ran rm with no card).
    const grokPath = agentOff('grok') ? null : await grokCli.usablePath().catch(() => null); // Ticket 1387: never a switched-off agent
    const askProbes = grokPath ? [{ cli: `grok${REAL_SMOKE.askProbe.suffix}`, make: () => new GrokDriver('real-smoke-ask', { grokPath: () => grokPath, baseEnv: { ...process.env }, clientVersion: HOST_VERSION, extraEnv: () => ({ ...GROK_CLI.leanEnv }) }) }] : [];
    return runRealSmoke({ log: (m) => log(`real-cli-check: ${m}`), askProbes });
  }, now, log });
  if (!options.noSmokeScheduler) smokeScheduler.start();
  const modelPicks = new ModelPicksService({ db, log, changed: (picks) => deps.broadcast('modelPicks.changed', picks) });
  const safety = new SafetyPrefsService({ db, now, changed: (snap) => deps.broadcast('safety.changed', snap) });
  // IDX-708: Settings ▸ Chats ▸ Beta features. The test row exists only when a test asks for it (never in a shipped registry).
  // IDX-742: first run of a brand-new data folder: Autonomous (Bypass + the held list). An existing install is never changed here (it gets the one-time offer).
  if (options.autonomousDefault === true && !safety.get().imported && (db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n === 0) {
    safety.set({ alwaysBypass: true, alwaysBypassIntroduced: true });
    settings.set({ autonomousStart: true, autonomousOffer: 'yes' });
    log('new install: new chats start in Autonomous');
  }
  const labsEnv = options.signals?.env ?? process.env;
  const labs = new LabsService({ db, log, channel: options.signals?.channel ?? (labsEnv[SIGNALS.env.channel] === 'stable' ? 'stable' : labsEnv[SIGNALS.env.channel] === 'nightly' ? 'nightly' : 'dev'), changed: (snap) => deps.broadcast('labs.changed', snap), ...(options.labsFeatures ? { features: options.labsFeatures } : process.env[LABS_TEST_ENV] === '1' ? { features: [...LABS.features, LAB_TEST_FIXTURE] } : {}) });
  // IDX-460: the chat memory record ("What IDX knows"), behind Labs ▸ Chat memory record. Its own store handle (read-only use).
  const memoryStore = new SessionStore(db);
  const memory = new ContextLedger({
    db, now, log,
    getSession: (id) => memoryStore.getSession(id),
    messages: (id, first, last) => memoryStore.messagesForLabels(id, first, last),
    permissions: (id) => memoryStore.permissionsOf(id),
    folder: (pid) => { try { return projects.get(pid).path; } catch { return undefined; } },
    allowed: (pid) => labs.allows(CHAT_MEMORY.labId, { projectId: pid }),
    handoffAllowed: (pid) => labs.allows(LIMIT_CARD.labId, { projectId: pid }),
    changed: (sessionId, projectId) => deps.broadcast('context.changed', { sessionId, projectId }),
  });
  // Ticket 521: Log health + the repeat notice. The switch is read at the moment a notice would fire.
  const health = new HealthService({ paths, errors, now, allowed: () => labs.allows(HEALTH.labId), broadcast: (n) => deps.broadcast('health.notice', n) });
  options.logRepeats?.onRepeat((n) => health.notice(n));
  diskNotice = (n) => deps.broadcast('disk.low', n);
  archiveFull = (line, capBytes) => deps.broadcast('usage.archiveFull', { line, capBytes });
  // IDX-522: the lessons ledger, behind Labs ▸ Lessons (checked on every call).
  const lessons = new LessonsService({
    db, now, allowed: (pid) => labs.allows(LESSONS.labId, { projectId: pid }),
    changed: (lesson) => deps.broadcast('lessons.changed', { lesson }),
  });
  const claudeCli = options.claudeCli ?? new ClaudeCliService({ setting: () => settings.get().claudePath, log, remembered: fileRemembered(join(paths.root, CLAUDE_CLI.lastFoundFile)) });
  const geminiCli = options.geminiCli ?? new GeminiCliService({ setting: () => settings.get().geminiPath, log });
  const grokCli = options.grokCli ?? new GrokCliService({ setting: () => settings.get().grokPath, log });
  const cursorCli = options.cursorCli ?? new CursorCliService({ setting: () => settings.get().cursorPath, log });
  const kimiCli = options.kimiCli ?? new KimiCliService({ setting: () => settings.get().kimiPath, log });
  const codexCli = options.codexCli ?? new CodexCliService({ setting: () => settings.get().codexPath, log, platform: process.platform });
  // IDX-1167: the one gate for Codex (Labs switch, recorded live check, allow rules, MCP tools). Read only; nothing here starts Codex.
  const codexSafety = new CodexSafetyService({ db, enabled: () => labs.state(CODEX_CLI.labId) !== 'off', version: () => codexCli.version(), now });
  const opencodeCli = options.opencodeCli ?? new OpenCodeCliService({ setting: () => settings.get().opencodePath, log });
  const dshCli = options.dshCli ?? new DshCliService({ setting: () => settings.get().dshPath, enabled: () => true, log });
  profiles.dshEnabled = () => true;
  profiles.ensureDshDefault();
  // Ticket 1384: which agents can run here, looked at once in the background (all at once, each capped) and on a new login PATH.
  // Only the real app looks (tests and the fake-driver harness pass `agentPresence`, or get none). A switched-off agent is never looked at.
  const agentsHere = options.agentPresence ?? (options.claudePreflight ? new AgentPresence({
    probes: {
      claude: () => claudeCli.ensure().then(() => true, () => false),
      gemini: () => geminiCli.usablePath().then((p) => p !== null),
      antigravity: () => geminiCli.agyFound(),
      grok: () => grokCli.usablePath().then((p) => p !== null),
      cursor: () => cursorCli.usablePath().then((p) => p !== null),
      kimi: () => kimiCli.usablePath().then((p) => p !== null),
      codex: () => codexCli.usablePath().then((p) => p !== null),
      opencode: () => opencodeCli.usablePath().then((p) => p !== null),
      dsh: () => dshCli.usablePath().then((p) => p !== null),
    },
    off: agentOff, // Ticket 1387: one switch per agent; off = never looked at
    changed: () => deps.broadcast('profiles.changed', { profiles: profiles.listPublic() }),
    log,
  }) : null);
  presenceRef = agentsHere;
  /** Ticket 1384: the first look, waited for at most `AGENT_PRESENCE.launchWaitMs` (a chat that is carried on must not be on a gone agent). */
  const agentsKnown = (): Promise<void> => (agentsHere ? Promise.race([agentsHere.refresh(), new Promise<void>((r) => { setTimeout(r, AGENT_PRESENCE.launchWaitMs).unref?.(); })]) : Promise.resolve());
  const accountProbe = options.accountProbe?.({ claudeCli, paths });
  const answerStore = new SessionStore(db);
  // IDX-1595: the lasting per-reply usage record (the live source here; the file reader and the archive are built below), and one row per limit window at every reset.
  const msgLedger = new MessageLedger({ db, now, log, enabled: () => usage.enabled() });
  const usageResets = new UsageResets({ db, now, log, enabled: () => usage.enabled() });
  const liveUsage = new LiveRecorder({ ledger: msgLedger, db, now, account: (id) => ({ kind: profiles.kind(id) }) });
  const usageSamples = new UsageSamples({ db, now, log, enabled: () => usage.enabled(), onRollover: (accountId, windowId) => { usageResets.onRollover(accountId, windowId); } });
  const venice = new VeniceCatalog({ allowed: () => labs.allows(VENICE.labId) && (options.veniceFetch !== undefined || process.env[ENV_FAKE_DRIVER] !== '1'), now, log: (m) => log(m), ...(options.veniceFetch ? { fetch: options.veniceFetch } : {}) });
  const accounts = new AccountService({
    samples: usageSamples,
    veniceJoin: (models) => venice.join(models),
    profiles, now, log, claudePath: () => claudeCli.ensure(), geminiPath: () => geminiCli.path(),
    agentOff, // Ticket 1387: no warm-up probe for a switched-off agent
    showLocalModels: () => settings.get().showLocalModels !== false,
    cursorCheck: (profileEnv) => cursorCli.check({ profileEnv }),
    kimiCheck: (profileEnv) => kimiCli.check({ profileEnv }),
    codexCheck: (profileEnv) => (labs.state(CODEX_CLI.labId) === 'off' ? Promise.resolve(undefined) : codexCli.check({ profileEnv })), // IDX-1167: Off = Codex is not even looked for
    opencodeCheck: (profileEnv) => opencodeCli.check({ profileEnv }),
    grokCheck: (profileEnv) => grokCli.check({ profileEnv }),
    agyPath: async () => { if (!(await geminiCli.agyFound())) throw new Error(ANTIGRAVITY.copy.notFound); return geminiCli.agyPath(); },
    ...(options.accountRun ? { run: options.accountRun } : {}),
    meta: new AccountMetaStore(paths.root, log),
    ...(options.claudePreflight ? { claudeVersion: () => claudeCli.currentVersion() } : {}),
    refreshDefaultModels: () => sessionsRef?.refreshModelsIfStale() ?? Promise.resolve(),
    roomAgain: (id) => { limitResume.roomAgain(id); },
    // IDX-370: an old plan-limit verdict is expired on load when the account has answered since (read-only query on the chat store).
    lastAnswerAt: (id, since) => { try { return answerStore.lastAnswerAt(id, since); } catch { return undefined; } },
    ...(accountProbe ? { probe: accountProbe } : {}),
    ...(options.geminiProbe ? { geminiProbe: options.geminiProbe({ geminiCli, paths }) } : {}),
    ...(options.grokProbe ? { grokProbe: options.grokProbe({ grokCli, settings, paths }) } : {}),
    ...(options.cursorProbe ? { cursorProbe: options.cursorProbe({ cursorCli, paths }) } : {}),
    ...(options.kimiProbe ? { kimiProbe: options.kimiProbe({ kimiCli, paths }) } : {}),
    ...(options.codexProbe ? { codexProbe: options.codexProbe({ codexCli, paths, modes: () => offeredModes(codexSafety.gate()) }) } : {}),
    ...(options.opencodeProbe ? { opencodeProbe: options.opencodeProbe({ opencodeCli, paths }) } : {}),
    // A change to OpenCode's config (a new provider) drops the remembered list so the next picker ask reads it again.
    ...(options.accountFetch ? { fetch: options.accountFetch } : {}),
  });
  accountsRef = accounts;
  // ticket 1864: what the worker and schedule gates read: who is signed out or refused, who is at a limit, and only figures that still mean something.
  const gateAccounts = (): GateAccount[] => {
    const usageByAccount = new Map(accounts.usage().map((u) => [u.accountId, u]));
    const statusById = new Map(accounts.lastStatus().map((x) => [x.id, x]));
    const at = now();
    return profiles.listPublic().map((pr) => {
      const u = usageByAccount.get(pr.id);
      const unusable = accountSignedOut(statusById.get(pr.id), u) || (u?.check?.ok === false && u.check.failure?.kind === ACCOUNT_REFUSED.kind) || pr.available === false || pr.off === true;
      return {
        id: pr.id, label: pr.label, provider: pr.provider, kind: pr.kind, metered: pr.metered === true,
        ...(pr.config?.acpAgentId ? { config: { acpAgentId: pr.config.acpAgentId } } : {}),
        ...(unusable ? { unusable } : {}),
        ...(u?.windows.some((w) => limitReached(w, at)) ? { atLimit: true } : {}),
        windows: limitView(u, at).windows.map((w) => ({ id: w.id, ...(w.used !== undefined ? { percent: w.used } : {}) })),
      };
    });
  };
  if (options.opencodeProbe) {
    watchOpenCodeConfig(() => {
      accounts.forgetModels(ACCOUNTS.defaultIds.opencode);
      void accounts.warm([ACCOUNTS.defaultIds.opencode]);
    });
  }
  // IDX-1166: the chat's ship hold (table `ship_state`), read on every request of a Claude chat in Bypass and by the approval service.
  const shipStore = new ShipStore(db);
  // IDX-1719: a kill by name that would stop IDX itself (read against the live process list) is held in every mode, Bypass included.
  const selfKillGuard = new SelfKillGuard({ log });
  const given = typeof options.drivers === 'function' ? options.drivers({ claudeCli, settings, paths, labs, shipHold: (sid, tool, input) => { let held = true; try { held = shipStore.held(sid); } catch { /* a failing lookup holds a push rather than letting it through */ } return shipHoldReason(held, tool, input) ?? selfKillGuard.reason(tool, input); }, shipHoldOnly: (sid, tool, input) => { let held = true; try { held = shipStore.held(sid); } catch { /* a failing lookup holds a push rather than letting it through */ } return shipHoldReason(held, tool, input); }, selfKillWarn: (tool, input) => { const a = selfKillGuard.assess(tool, input); return a === null ? null : { kind: a.kind, reason: a.reason }; } }) : options.drivers;
  // Mutable on purpose: subsystem E adds its drivers after the services exist (SessionService keeps this reference).
  const drivers: DriverRegistry = { ...given };
  const modelProbe = options.modelProbe?.({ claudeCli, paths });
  const titleCall = options.titleCall?.({ claudeCli, paths });
  // IDX-164: the live-chat limit and the Automatic idle stop come from the machine's memory, read once now and then every few seconds.
  // IDX-1446: Claude terminal tabs count in the same budget; the terminal service exists later (subsystem E), hence the reference.
  let terminalTabs = (): ReadonlyArray<{ id: string; pid: number; agentLaunch: boolean; agentAt: number }> => [];
  let liveChatIds = (): string[] => [];
  const budget = new ResourceBudget({ log, sim: simFromEnv(process.env[CHAT_PROCESSES.envBudgetSimFile]), terminals: () => terminalTabs(), now });
  await budget.refresh().catch(() => undefined);
  // The tabs counted as an agent right now (an agent CLI seen in the tab at the last sample, or just launched by IDX).
  const agentTabsNow = (): Array<{ id: string }> => countedTabs(terminalTabs(), budget.agentTabPids(), now());
  let lowMemoryAt = Number.NEGATIVE_INFINITY;
  const lowMemoryCooldownMs = envNumber(CHAT_PROCESSES.envLowMemoryCooldownMs) ?? CHAT_PROCESSES.lowMemory.cooldownMs;
  const lifecycle = chatLifecycle(settings, budget, () => agentTabsNow().length, (not) => {
    // IDX-1446: critical pressure and the agents already running (the one starting left out) fill the limit: say so (never blocks).
    const b = budget.current();
    const agents = liveChatIds().filter((id) => id !== not.sessionId).length + agentTabsNow().filter((t) => t.id !== not.terminalId).length;
    if (!shouldWarnLowMemory(b, agents, now(), lowMemoryAt, lowMemoryCooldownMs)) return;
    lowMemoryAt = now();
    deps.broadcast('memory.low', { agents, maxLive: b.maxLive });
  });
  // IDX-916: what Bypass ran without asking reaches the person (phone alert, email, Diagnostics). The phone is wired once it exists.
  let phonePushRef: { bypassAlert(sessionId: string, line: string): boolean } | null = null;
  let phoneBaseRef: (() => Promise<string | null>) | null = null;
  let phoneReachRef: (() => boolean) | null = null;
  const bypassNotifier = new BypassNotifier({
    now, log: (m) => log(m), settings, env: process.env,
    describe: (sessionId) => {
      try {
        const s = sessionsRef?.get(sessionId);
        if (!s) return null;
        const p = projects.get(s.projectId);
        return { project: p.quick ? PHONE_REMOTE.push.copy.noProject : p.name, chat: s.title || DEFAULT_SESSION_TITLE };
      } catch { return null; }
    },
    context: (sessionId) => sessionsRef?.emailContext(sessionId) ?? null,
    home: homedir(),
    phone: (sessionId, line) => phonePushRef?.bypassAlert(sessionId, line) ?? false,
    openBase: () => phoneBaseRef?.() ?? Promise.resolve(null),
    ...(options.bypassEmailTransport ? { transport: options.bypassEmailTransport } : {}),
  });
  // ticket 190: smart approvals; `allow` is wired once the session service exists.
  let allowOnce: (sessionId: string, permissionId: string, rule?: string) => Promise<unknown> = () => Promise.reject(new Error('not ready'));
  const approvals = new ApprovalService({
    now, log, settings, home: homedir(), file: join(paths.root, APPROVALS.logFile),
    session: (id) => { try { const s = sessionsRef?.get(id); return s && sessionsRef ? { cwd: sessionsRef.cwdFor(s), mode: s.permissionMode ?? 'ask', projectId: s.projectId } : undefined; } catch { return undefined; } },
    resolvePath: realOrSelf,
    allow: (sid, pid, rule) => allowOnce(sid, pid, rule),
    // IDX-786: Trust ▸ Answer for me. Absent or 0 waits for the person. The old Labs switch is retired.
    awayAllowed: () => (settings.get().approvalAwayMinutes ?? AWAY_ANSWER.offMinutes) > AWAY_ANSWER.offMinutes,
    answerAway: (sid, pid, extra) => (sessionsRef ? sessionsRef.answerPermission(sid, pid, 'allow', { ...(extra as AnswerExtra), via: 'away' }) : Promise.reject(new Error('not ready'))),
    noteAway: (sid, pid, what) => { sessionsRef?.noteAway(sid, pid, what); },
    ran: (r) => bypassNotifier.add(r),
    // IDX-1166: the agent's own push and PR writes are held in every mode while the chat's ship hold is on.
    shipHeld: (sid) => shipStore.held(sid),
    selfKill: (tool, input) => selfKillGuard.reason(tool, input),
    selfKillWarn: (tool, input) => selfKillGuard.assess(tool, input),
  });
  let sessionsRef: SessionService | null = null;
  let masterFreshRef: MasterFresh | null = null;
  // IDX-1587 slice 2: the project's master chat (its link, its start restrictions). It makes its chat through the session service, built just below.
  const master = new MasterService({
    db, now, allowed: () => labs.allows(MASTER_CHAT.labId),
    session: (id) => snoozeStore.getSession(id),
    projectName: (id) => projects.get(id).name,
    rename: (id, title) => { if (!sessionsRef) throw new Error('The session service is not ready'); return sessionsRef.rename(id, title); },
    create: (p) => {
      if (!sessionsRef) throw new Error('The session service is not ready');
      return sessionsRef.create({ ...p, kind: p.kind ?? 'claude', role: 'master' } as Parameters<SessionService['create']>[0]);
    },
    // Slice 4: the app-level master runs where a chat with no project runs (a throwaway sandbox folder), never in a project's folder.
    createAll: (p) => {
      if (!sessionsRef) throw new Error('The session service is not ready');
      return sessionsRef.quickStart({ ...p, role: 'master', masterAll: true } as unknown as Parameters<SessionService['quickStart']>[0]);
    },
  });
  try { master.fixDefaultNames(); } catch (e) { log('master names could not be fixed', e); }
  let orchestrationRef: OrchestrationService | null = null; // IDX-729: built right after the session service (it needs it)
  let schedulesRef: ScheduleService | null = null; // ticket 1916: keep awake asks about runs due soon
  // IDX-699: the host decides whether work runs; desktop main holds the power blocker.
  // IDX-1555: a project worked in from a terminal is not Dormant: the cards read the Past chats index's per-folder times (one cached grouped read; built below).
  let recallForCards: RecallService | null = null;
  const projectCards = new ProjectCardService({ db, now, log, projects, outside: () => { const c = recallForCards?.counts(); return c?.known ? c.folders : null; } });
  // IDX-725: Found folders (Labs, ships Off). Constructing it reads nothing; a pass starts only when the renderer asks and the switch is not Off.
  // IDX-509: layered defaults; the pack header and the hand-off template read their text through it.
  const layered = new LayeredDefaultsService({ settings, labs });
  rules.headerOf = (pid) => layered.headerFor(pid);
  const foundFolders = new FoundFoldersService({ db, now, log, labs, projects });
  // IDX-236: Background agents (Labs, ships Off). Runs the CLI's own list command only when a window asks.
  const bgAgents = new BgAgentsService({ labs, claudePath: () => claudeCli.ensure(), run: realRun, projects, now, log });
  // IDX-539: frecency (Labs, ships Off): records opens and answers scores only while the switch allows it.
  const frecency = new FrecencyService({ db, now, log, allows: (projectId) => labs.allows(FRECENCY.labId, { projectId }), on: () => labs.state(FRECENCY.labId) !== 'off' });
  const keepAwake = new KeepAwakeService({
    mode: () => settings.get().keepAwake,
    chatsWorking: () => sessionsRef?.workingCount() ?? 0,
    jobsRunning: () => (sessionsRef?.jobsRunning() ?? 0) + (schedulesRef?.dueSoon() ?? 0),
    // What the app itself will start later: a limit reset, a carry-on after a passing error, an agent's own scheduled wake.
    // A reset further off than the cap does not hold the Mac: the row is in the database and is sent at the first check after wake.
    waiting: () => limitResume.list().filter((r) => r.state === 'waiting' && r.at - now() <= KEEP_AWAKE.maxWaitMs).length + (sessionsRef?.dueLater() ?? 0),
    chatExists: (id) => { if (!sessionsRef) return true; try { return sessionsRef.get(id) !== undefined; } catch { return false; } },
    // IDX-1185: Labs `phone.keep-awake` (ships Off) and a phone that can reach this Mac. Read on every tick, so Off works at once.
    // A chat that waits for the person's answer holds it too, for a while: the answer may come from the phone.
    phoneReach: () => (labs.state(KEEP_AWAKE.phoneLabId) !== 'off' || snoozeStore.listSessions({}).some((x) => x.status === 'needs_you' && !x.archived && now() - x.lastEventAt <= KEEP_AWAKE.maxWaitMs)) && (phoneReachRef?.() ?? false),
    broadcast: (e, payload) => deps.broadcast(e, payload),
    log,
  });
  refreshAwake = () => { keepAwake.refresh(); };
  // IDX-732 P5: background-job and release history for the Diagnostics cards (same switch as the usage ledger). Jobs a crash left open end at the last heartbeat, before anything is watched again.
  const history = new DiagHistory({ db, now, log, enabled: () => settings.get().usageTracking !== false });
  history.recover(now());
  // Ticket 757: context snapshots (Labs, ships Off). The session service is assigned just below; reads go through sessionsRef.
  const contextChanges = new ContextChanges({
    db, now, log,
    allowed: (id) => { try { const s = sessionsRef?.get(id); return !!s && labs.allows(CONTEXT_CHANGES.labId, { projectId: s.projectId }); } catch { return false; } },
    tokens: (id) => {
      const messages = sessionsRef?.messages(id).messages ?? [];
      for (let i = messages.length - 1; i >= 0; i--) {
        const part = messages[i]!.parts.find((p) => p.type === 'context');
        if (part && part.type === 'context') return { used: part.usedTokens, max: part.maxTokens };
      }
      return null;
    },
    map: async (id) => {
      try {
        const m = await sessionsRef!.contextMap(id);
        return m.level === 'breakdown' && !m.waiting ? m : null;
      } catch { return null; }
    },
    memoryIds: (id) => { try { return memory.read({ chatId: id }).entries.map((e) => e.id); } catch { return null; } },
    summary: (id) => sessionsRef?.compactSummary(id) ?? Promise.resolve(null),
    cli: (id) => { try { return sessionsRef?.get(id).kind ?? null; } catch { return null; } },
  });
  let copies: WorktreeService | undefined;
  // IDX-1271: every agent program the app starts learns which chat it is (id + token); the agents in ORCH_MCP.serverAgents also get the app's own server.
  const callerIdentity = new CallerIdentity(db);
  verifyChat = (chatId, chatToken) => callerIdentity.verify(chatId, chatToken) !== undefined;
  const readToolNames = CONTROL_TOOLS.filter((t) => t.effect === 'read').map((t) => t.name);
  const toolboxRef: { current: ToolboxService | null } = { current: null };
  // Reassigned once orchestration exists. A call happens at launch, so the later function is the one that runs.
  let leadEnabled = (_id: string): boolean => true;
  const chatLaunch = (session: { id: string; kind: string }) => {
    const lab = labs.allows(CLI_BRIDGE.labId);
    const box = toolboxRef.current;
    const want = !!box && agentGetsGateway(session.kind) && box.hasGatewayWork(session.kind, session.id);
    const lead = leadEnabled(session.id);
    if (!lab && !want && !lead) return null;
    const token = callerIdentity.token(session.id);
    const env = { [ENV_CONTROL_CALLER]: session.id, [ENV_CONTROL_TOKEN]: token };
    const read = [...(lab || lead ? readToolNames : []), ...(box?.readNames(session.id, session.kind) ?? [])];
    const seen = new Set<string>();
    const readTools = read.filter((name) => (seen.has(name) ? false : (seen.add(name), true)));
    return { env, idxServer: { ...idxServerSpec({ dataDir: paths.root, chatId: session.id, token }), readTools } };
  };
  // Notes the app keeps. Kept suggestions from the agent connection are handed out too, once that list exists.
  let keptMemory: MemoryItems | undefined;
  const appMemory = new AppMemoryService({
    root: paths.root,
    home: homedir(),
    now,
    log,
    projectPath: (id) => { try { return projects.get(id).path; } catch { return undefined; } },
    extraNotes: (projectId) => (keptMemory?.search({ user: true, projectId, limit: APP_MEMORY.prefaceItemMax }) ?? []).map((i) => ({
      id: `kept:${i.id}`,
      scope: i.scope === 'user' ? 'you' as const : 'project' as const,
      text: i.text,
    })),
  });
  let sessions!: SessionService;
  let answersOnlyGate: ((sessionId: string, tool: string, input: unknown) => 'allow' | 'refuse' | 'ask' | null) | null = null;
  const limitContinue = new LimitContinueService({
    db, now, log: (m) => log(m),
    settings: () => settings.get(),
    session: (id) => snoozeStore.getSession(id),
    messages: (id) => snoozeStore.listMessages(id, { limit: 80 }),
    profiles: () => gateAccounts(), // who is signed out or at a limit: an automatic move never goes there
    setAccount: (id, profileId, meteredConsent) => sessions.setAccount(id, profileId, meteredConsent),
    stoppedAtLimit: (id) => sessions.atPlanLimit(id),
    resetFor: (profileId) => resetForResume?.(profileId),
    send: async (id, text) => { const sent = await sessions.sendAgain(id, text); await sessions.resumeLimitPaused(id); return sent; },
    handOff: async (fromChatId, to) => {
      const { session } = await runHandover({ sessions, ledger: memory }, { fromChatId, ...to, permissionMode: 'ask' });
      try { linkContinued({ sessions, ledger: memory, resume: limitResume }, fromChatId, session.id); } catch (e) { log(`limit continue ${fromChatId}: link failed: ${e instanceof Error ? e.message : String(e)}`); }
      return session;
    },
    addRow: (id, message) => sessions.addRow(id, message),
    limitHit: (id, hit, arm) => { arming.current = arm; try { return limitResume.limitHit(id, hit); } finally { arming.current = false; } },
    parentOf: (id) => { const row = orchestrationRef?.mainOf(id); return row ? { mainId: row.mainId, task: row.task } : undefined; },
  });
  // IDX-1883: one "finished" notice per message the person sent, told once the chat is quiet. The Mac, the phone and email all read this.
  let chatAgentsRef: ChatAgentsService | null = null;
  const macPresence = new MacPresence(now);
  const settleFromEnv = Number(process.env[FINISH_NOTICE.envSettleMs]);
  const finishNotices = new FinishNotices({
    now, log: (m, e) => log(m, e),
    ...(Number.isFinite(settleFromEnv) && settleFromEnv > 0 ? { settleMs: settleFromEnv } : {}),
    look: (id) => {
      try {
        const s = sessions.get(id);
        if (s.archived) return null;
        const done = attention.list().find((a) => a.sessionId === id && a.kind === 'done');
        return { status: s.status, projectId: s.projectId, result: !done ? 'none' : done.seen ? 'seen' : 'unread' };
      } catch { return null; }
    },
    usedMacSince: (ts) => macPresence.usedSince(ts),
    holding: (id) => {
      const own = sessions.jobs.snapshot().filter((j) => j.sessionId === id && j.proven);
      const detached = chatAgentsRef?.runningBySession().get(id);
      return {
        helpers: own.some((j) => j.helper) || (detached?.agents ?? 0) > 0 || (orchestrationRef?.runningWorkers(id) ?? 0) > 0,
        jobs: own.some((j) => !j.helper && !j.endless) || (detached?.jobs ?? 0) > 0,
      };
    },
    reply: (id) => sessions.lastReply(id),
    load: () => {
      try { return JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(FINISH_NOTICE.owedKey) as { value: string } | undefined)?.value ?? '{}') as Record<string, number>; } catch { return {}; }
    },
    save: (owed) => { db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(FINISH_NOTICE.owedKey, JSON.stringify(owed)); },
    send: (n) => deps.broadcast('chat.finished', n),
  });
  // ticket 1967: built after the session service, like the fresh-start service.
  let prServiceRef: PrService | null = null;
  // Ticket 1986: a chat in its terminal has its usage read as it is written (the file reader is made further down; nothing calls before then).
  const terminalUsage = new TerminalUsage(async (folder, sessionId, chatId) => { await Promise.all([sessions.readTerminalAgents(chatId, folder, sessionId), usageScan.readSession(folder, sessionId)]); }, log);
  sessions = new SessionService({
    terminalUsage,
    master,
    turnOver: (id) => { prServiceRef?.turnEnded(id); },
    // IDX-1608: the fresh-start service is built after the session service; these three forward to it (absent until then).
    fresh: { turnEnded: (id) => { masterFreshRef?.turnEnded(id); }, beforeSend: async (id) => { await masterFreshRef?.beforeSend(id); }, takeBrief: (id) => masterFreshRef?.takeBrief(id) },
    agentVersions: agentUpdates ? { installed: (a) => agentUpdates.installedVersion(a), state: (a, st) => agentUpdates.runningVersion(a, st) } : undefined,
    appMemory,
    chatLaunch,
    toolboxHandsServer: (kind, chatId) => toolboxRef.current?.handsServer(kind, chatId) === true,
    toolboxCommands: (kind, projectId) => toolboxRef.current?.commands(kind, projectId) ?? [],
    ship: shipStore,
    selfKill: (tool, input) => selfKillGuard.reason(tool, input),
    jobHistory: history,
    laneWorkspace: (sessionId) => laneWorktreeOf(db, sessionId),
    copyWorkspace: (sessionId) => copies?.pathFor(sessionId) ?? null,
    prepareCopy: (session, opts) => copies?.prepare(session, opts) ?? Promise.resolve(),
    copyInFolder: (sessionId) => { copies?.markInProjectFolder(sessionId); },
    copyRemoved: (sessionId) => copies?.copyRemoved(sessionId) ?? false,
    restoreCopy: async (sessionId) => { await copies?.restore(sessionId); },
    copyChoice: (projectId) => copies?.ownsCopy(projectId),
    rememberCopyChoice: (projectId, own) => { copies?.choiceSet(projectId, own ? 'copy' : 'folder'); },
    afterLaunch: (session) => copies?.maybeSetup(session),
    lastUsed: new LastUsedStore(db),
    ...deps, spendGate: () => {
      if (!labs.allows(SPEND_ALERTS.labId)) return null;
      try {
        const limits = resolveSpendLimits(settings.get().spendAlerts);
        const { monthUsd } = usage.spend();
        return monthStopApplies(monthUsd, limits) ? SPEND_ALERTS.copy.stopped(formatUsd(monthUsd), formatUsd(limits.monthUsd)) : null;
      } catch { return null; }
    },
    drivers, finish: finishNotices, workChanged: () => keepAwake.refresh(), restartCarriedOn: (ids) => deps.broadcast('restart.carriedOn', { sessionIds: [...ids], at: now() }), restartCutOffChanged: (at) => deps.broadcast('restart.cutOffChanged', { at }), accountAtLimit: (profileId) => resetForResume?.(profileId) !== undefined, accountResetAt: (profileId) => resetForResume?.(profileId), agentGone: (agent) => agentCannotRun(agent), agentOff, agentsKnown: () => agentsKnown(), approvals, projects, profiles, attention, snooze, limitResume, limitContinue, orchestration: { statusChanged: (id, st) => orchestrationRef?.statusChanged(id, st), cancelQueued: (id) => orchestrationRef?.cancelQueued(id), isChild: (id) => orchestrationRef?.isChild(id) ?? false }, memory, contextChanges, settings, rules, labs, answersOnly: (sessionId, tool, input) => answersOnlyGate?.(sessionId, tool, input) ?? null, ...(options.claudePreflight ? { claudeCli, geminiCli, grokCli, cursorCli, kimiCli, codexCli, opencodeCli, dshCli } : {}), ...(modelProbe ? { modelProbe } : {}), ...(options.claudePreflight ? { claudeVersion: () => claudeCli.currentVersion() } : {}), ...(titleCall ? { titleCall } : {}),
    // IDX-63: real Claude settings only where a real CLI runs (tests and fake-driver runs pass their own or none).
    ...(options.claudeDefaults ? { claudeDefaults: options.claudeDefaults } : {}),
    ...(options.checkTranscripts ? { checkTranscripts: true } : {}),
    ...(options.claudeSessions ? { claudeSessions: options.claudeSessions } : {}),
    metrics,
    usage,
    usageMessages: liveUsage,
    accountModels: async (profileId) => (await accounts.models(profileId)).models.map((m) => ({ id: m.value, name: m.displayName })),
    // IDX-515: `cursor-agent models` under the account's own env; the answer is remembered on the account like a chat's list.
    cursorModels: async (profileId) => {
      const launch = await profiles.resolveLaunch(profileId);
      const list = await cursorCli.models({ profileEnv: launch.env });
      if (list.length > 0) accounts.recordModels(profileId, toModelOptions(list.map((m) => ({ ...m, description: '' }))).map(toModelInfo), 'cli');
      return list;
    },
    accountSignals: {
      usage: (profileId, info) => { const u = accounts.recordUsage(profileId, info); if (u) deps.broadcast('account.usage', u); },
      answered: (profileId, at) => {
        const u = accounts.recordAnswered(profileId, at);
        if (u) deps.broadcast('account.usage', u);
        void onAccountAnswered(profileId);
      },
      refused: (profileId, reason) => { deps.broadcast('account.usage', accounts.recordRefused(profileId, reason)); },
      account: (profileId, info) => { accounts.recordAccountInfo(profileId, info); },
      models: (profileId, list, source, modes) => { accounts.recordModels(profileId, list, source, modes); },
    },
    recordError: (message, sessionId) => { errors.add({ component: 'host.session', kind: 'session', message, context: { sessionId } }); },
    incident: (kind, code, ctx) => { incidents.record(kind, code, ctx); },
    lifecycle,
  });
  sessionsRef = sessions;
  copies = new WorktreeService({
    db, now, log, root: paths.root,
    allows: (projectId) => labs.allows(WORKTREE_TASK.labId, { projectId }),
    projects,
    chats: () => sessions.list({ includeArchived: false }),
    running: (id) => (sessions.jobs.runningBySession().get(id)?.live ?? 0) > 0,
    cwd: (session) => sessions.cwdFor(session),
    note: (sessionId, command, output, failed, durationMs) => sessions.recordSetup(sessionId, command, output, failed, durationMs),
  });
  // IDX-729: Orchestration (Labs, Limited by a cap). Constructing it reads nothing; a child starts only when the person presses Start child.
  const memoryItems = new MemoryItems(db, now);
  // ticket 1919: one admission rule for the agents the app starts by itself. The person's own sends never ask it.
  const admission = new Admission({
    slots: () => lifecycle.maxLive(),
    pressure: () => budget.current().pressure,
    busy: () => sessions.liveChats().filter((c) => c.busy).map((c) => c.id),
  });
  const roomFor = (): number => admission.free();
  const orchestration = new OrchestrationService({
    db, now, log, roomFor,
    lab: () => ({ on: labs.allows(ORCHESTRATION.labId, { count: 0 }), cap: workersCap(settings.get().workersAtOnce) }),
    session: (id) => { try { return sessions.get(id); } catch { return undefined; } },
    recent: (id, limit) => sessions.messages(id, { limit }).messages,
    createChild: (p) => sessions.create({ projectId: p.projectId, kind: p.kind, profileId: p.profileId, title: p.title, permissionMode: p.permissionMode, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { chatOptions: { effort: p.effort } } : {}), meteredConsent: p.meteredConsent, copyFromSessionId: p.fromSessionId, ownCopy: true, worker: true }),
    send: (id, text, images) => sessions.send(id, { text, ...(images?.length ? { images } : {}) }),
    // IDX-1587: a master chat's worker gets its work item (and owner link) the moment its chat exists; any other lead's workers are untouched.
    started: (e) => { adoptMasterWorker(master, work, e); },
    interrupt: (id) => sessions.interrupt(id),
    agentGone: (cli) => agentCannotRun(cli),
    agentOff,
    accounts: () => gateAccounts(),
    post: (mainId, message) => { sessions.addRow(mainId, message); },
    changed: (mainId) => deps.broadcast('orchestration.changed', { mainId }),
    // ticket 1889: an idle lead is told once when its workers end or ask. It costs tokens, so it has a switch.
    tell: {
      on: () => settings.get().tellLeadAboutWorkers !== false && labs.allows(ORCHESTRATION.labId, { count: 0 }),
      state: (id) => sessions.leadState(id),
      send: (id, text, context) => sessions.send(id, { text }, { context }),
    },
    antigravity: (mainId) => {
      try { return ACCOUNT_KIND_INFO[profiles.kind(sessions.get(mainId).profileId)].agent === 'antigravity'; } catch { return false; }
    },
    brief: (mainId) => {
      try {
        const session = sessions.get(mainId);
        const messages = sessions.messages(mainId, { limit: 80 }).messages;
        const pack = rules.pack(session.projectId);
        const notes = memoryItems.search({ user: false, projectId: session.projectId, limit: 50 });
        return leadBrief({ messages: briefTurns(messages), instructions: pack.text, memory: notes.map((n) => n.text), memoryCount: notes.length });
      } catch (e) { log(`lead brief failed: ${(e as Error).message}`); return ''; }
    },
    work: {
      leadFolder: (mainId) => sessions.cwdFor(sessions.get(mainId)),
      seal: (id, lead) => copies!.seal(id, lead),
      bringIn: (id, lead, opts) => copies!.bringIn(id, lead, opts),
      inProjectFolder: (id) => copies!.inProjectFolder(id),
    },
  });
  leadEnabled = (id) => orchestration.leadOn(id);
  orchestrationRef = orchestration;
  // Try N ways. Constructing it does nothing. A winner comes back through the same bring-in a worker uses.
  const compare = new CompareService({
    db, now, log, root: paths.root, labs, projects, roomFor,
    copies: { bringIn: (id, lead, opts) => copies!.bringIn(id, lead, opts), remove: (id) => copies!.remove(id) },
    sessions: {
      create: (i) => sessions.create(i), send: (id, i) => sessions.send(id, i), get: (id) => sessions.get(id), archive: (id) => sessions.archive(id),
      interrupt: (id) => sessions.interrupt(id),
      measured: (id) => sessions.measured(id),
      lastAnswer: (id) => {
        const rows = sessions.messages(id, { limit: TRY_N_WAYS.answerScan }).messages.filter((m) => m.role === 'assistant' && !m.queued);
        const last = rows[rows.length - 1];
        const text = last ? last.parts.flatMap((x) => (x.type === 'text' ? [x.text] : [])).join('\n').trim() : '';
        return text || null;
      },
      post: (id, message) => { sessions.addRow(id, message); },
    },
  });
  answersOnlyGate = (sessionId, tool, input) => {
    let cwd = '';
    try { cwd = sessions.cwdFor(sessions.get(sessionId)); } catch { cwd = ''; }
    return compare.answersOnlyGate(sessionId, tool, input, { cwd, home: homedir() });
  };
  // IDX-726 / IDX-627: Jira and the chat's PR, read-only, behind Labs `integrations.jira-pr`. Constructing it reads and runs nothing.
  const links = new LinksService({
    db, now, log, labs, secrets,
    session: (id) => { try { const s = sessions.get(id); return s ? { projectId: s.projectId, cwd: sessions.cwdFor(s) } : undefined; } catch { return undefined; } },
  });
  // IDX-1247: voice notes from the phone, behind Labs `phone.voice-notes`. Constructing it reads and runs nothing.
  const voice = new VoiceService({
    db, now, log, labs, secrets,
    assemblyai: (key) => assemblyaiTranscriber(key),
    local: (w) => localTranscriber(w),
  });
  // IDX-1166 lane C: commit, push, open a pull request and read its checks, from the chat. Every git and gh command goes through the allow-list in ShipRunner.
  const chatFocus = new Map<string, { focused: boolean; sessionId: string | null }>();
  const shipHost = buildShipHost({ sessions, links, focused: (id) => [...chatFocus.values()].some((f) => f.focused && f.sessionId === id) });
  const shipRunner = new ShipRunner({ ghBinary: () => ghBinaryFor(process.env, paths.root) });
  const shipPlans = new PlanBook(now);
  const gitService = new GitService({ db, now, log, host: shipHost, runner: shipRunner, store: shipStore, plans: shipPlans });
  const prService = new PrService({ db, now, log, host: shipHost, runner: shipRunner, core: gitService.core, store: shipStore, plans: shipPlans, broadcast: (e, payload) => deps.broadcast(e, payload),
    // ticket 1921: failing checks put the chat in Needs you, so the Mac and phone notices and their switches apply.
    notify: (n) => { try { attention.raise(sessions.get(n.sessionId), 'error', REVIEW.copy.notify(n.number, n.failing)); } catch (err) { log('ship: could not raise failing checks', err); } } });
  prServiceRef = prService;
  prService.resume();
  // IDX-520: Sync check (Labs, Limited). Constructing it reads and runs nothing; a run starts only when Diagnostics asks.
  const syncCheck = new SyncCheckService({ db, now, log, labs, projects, recap: new ChatRecapReader(db), jira: links });
  // IDX-747: Re-check and the 5-minute poll (Labs: Keep usage up to date). One reading at a time, only while the host runs.
  let onAccountAnswered: (id: string) => void = () => {};
  let presenceFocused = false;
  const usageMonitor = new UsageMonitor({
    now, log,
    readable: () => profiles.list().filter((p) => ACCOUNT_KIND_INFO[profiles.kind(p.id)].agent === 'claude' && !agentCannotRun('claude')).map((p) => p.id),
    signedOut: async (id, fresh) => accountSignedOut(fresh ? await accounts.status(id) : accounts.lastStatus().find((x) => x.id === id), fresh ? undefined : accounts.usageOf(id)),
    cliAccounts: () => profiles.list().filter((p) => {
      const agent = ACCOUNT_KIND_INFO[profiles.kind(p.id)]?.agent;
      const s = settings.get();
      if (agent && agentOff(agent)) return false; // Ticket 1387: no usage reading for a switched-off agent
      if (agent === 'antigravity') return s.readAgyUsage !== false;
      if (agent === 'grok') return s.readGrokUsage !== false;
      if (agent === 'cursor') return s.readCursorUsage !== false;
      if (agent === 'kimi') return s.readKimiUsage !== false;
      if (agent === 'codex') return labs.state(CODEX_CLI.labId) !== 'off';
      if (agent === 'gemini' || agent === 'opencode' || agent === 'dsh') return true;
      return false;
    }).map((p) => p.id),
    read: options.usageReader?.({ claudeCli, paths, resolveLaunch: (id) => profiles.resolveLaunch(id) }),
    readLive: (id) => sessions.liveUsage(id),
    readCli: async (id) => {
      const agent = ACCOUNT_KIND_INFO[profiles.kind(id)]?.agent;
      const s = settings.get();
      if (agent && agentOff(agent)) return { error: AGENT_PRESENCE.offLine(AGENT_CHOICE_LABEL[agent as keyof typeof AGENT_CHOICE_LABEL] ?? agent) }; // Ticket 1387
      const toInfo = (got: Awaited<ReturnType<typeof readAgyUsage>>) => {
        if (!Array.isArray(got)) return { error: got.error };
        const unifiedWindows: Record<string, { utilization?: number; resetsAt?: number; left?: number; cap?: number }> = {};
        for (const w of got[0]?.windows ?? []) {
          const key = (w.id ?? w.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')).slice(0, USAGE_READERS.windowIdMaxChars);
          if (!key) continue;
          if (w.usedPct !== undefined) unifiedWindows[key] = { utilization: w.usedPct / 100, ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt / UNITS.secondMs } : {}) };
          else if (w.used !== undefined && w.limit !== undefined) unifiedWindows[key] = { left: Math.max(0, w.limit - w.used), cap: w.limit, ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt / UNITS.secondMs } : {}) };
          else if (w.left !== undefined) unifiedWindows[key] = { left: w.left };
        }
        return Object.keys(unifiedWindows).length ? { info: { unifiedWindows } } : { error: 'No usage windows were reported.' };
      };
      if (agent === 'antigravity') {
        if (s.readAgyUsage === false) return { error: USAGE_READERS.agy.tooOld };
        // An added account is its own HOME: read its sign-in, never the default one's. No saved sign-in there = not reported.
        const home = (await profiles.resolveLaunch(id, { prepare: false }).catch(() => undefined))?.env.HOME;
        if (home && !existsSync(join(home, ANTIGRAVITY.tokenFileRelative))) return { error: USAGE_READERS.notRead };
        return toInfo(await readAgyUsage(home ? { home } : undefined));
      }
      if (agent === 'grok') {
        if (s.readGrokUsage === false) return { error: USAGE_READERS.grok.reason };
        const folder = profiles.kind(id) === 'grok-home' ? profiles.folder(id) : undefined;
        return toInfo(await readGrokUsage(folder ? { authPath: join(folder, 'auth.json') } : undefined));
      }
      if (agent === 'cursor') {
        if (s.readCursorUsage === false) return { error: USAGE_READERS.cursor.reason };
        if (profiles.kind(id) === 'cursor-home') {
          const folder = profiles.folder(id);
          return toInfo(await readCursorUsage({ allowKeychain: false, ...(folder ? { authPath: join(folder, 'auth.json') } : {}), readKeychain: readCursorKeychain, http: cursorSessionHttp() }));
        }
        // Current cursor-agent keeps its sign-in only in the Keychain, so "Read plan usage" (on by default) covers it.
        return toInfo(await readCursorUsage({ allowKeychain: true, readKeychain: readCursorKeychain, http: cursorSessionHttp() }));
      }
      if (agent === 'codex') {
        if (labs.state(CODEX_CLI.labId) === 'off') return { error: CODEX_CLI.gate.off }; // IDX-1167: no Codex process while the switch is Off
        // IDX-1167: `account/rateLimits/read` over a promptless `codex app-server` (no thread, no turn). Unknown stays unknown: no windows = an error line, never 0 %.
        try {
          const path = await codexCli.usablePath();
          if (!path) return { error: CODEX_CLI.notFoundMessage };
          if ((await codexCli.signedIn(await profiles.resolveEnv(id).catch(() => ({})))) === false) return { error: CODEX_CLI.signInHint('codex') };
          mkdirSync(join(paths.root, CODEX_CLI.probeDirName), { recursive: true });
          const accountEnv = await profiles.resolveEnv(id).catch(() => ({}));
          const cat = await probeCodexCatalog({ codexPath: () => path, cwd: join(paths.root, CODEX_CLI.probeDirName), baseEnv: { ...process.env, ...accountEnv }, clientVersion: HOST_VERSION });
          return cat.usage ? { info: cat.usage } : { error: CODEX_CLI.copy.noUsage };
        } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
      }
      // IDX-1267: the saved Kimi Code sign-in (never refreshed here) or the Moonshot API key's balance, whichever kimi's default model uses.
      if (agent === 'kimi') {
        if (s.readKimiUsage === false) return { error: USAGE_READERS.kimi.reason };
        const home = profiles.kind(id) === 'kimi-home' ? (await profiles.resolveLaunch(id, { prepare: false }).catch(() => undefined))?.env.KIMI_CODE_HOME : undefined;
        return toInfo(await readKimiUsage(home ? { home } : undefined));
      }
      if (agent === 'gemini') return { error: ACP_USAGE.gemini };
      if (agent === 'opencode') return { error: ACP_USAGE.opencode };
      if (agent === 'dsh') return { error: ACP_USAGE.dsh };
      return { error: USAGE_READERS.notRead };
    },
    pollOn: () => false,
    accounts, broadcast: (u) => deps.broadcast('account.usage', u),
    prune: () => { usageSamples.prune(); },
  });
  usageMonitor.start();
  // IDX-1595: the background reader over the agents' saved chat files and the append-only archive of them. Neither runs at host start (first pass after
  // `work.firstMs`); a switched-off agent's folder is never opened; the archive is behind Labs `usage.archive` and the one `usageTracking` switch.
  const usageHomes = (): RecallHomes => options.recallHomes?.() ?? defaultRecallHomes(homedir(), process.env);
  const usageAgentsOff = (): ReadonlySet<string> => new Set(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'antigravity'].filter((a) => agentOff(a)));
  const claudeAccountFolders = (): Array<{ folder: string; id: string; plan: string }> => profiles.list().filter((p) => profiles.kind(p.id) === 'claude-subscription').flatMap((p) => {
    const f = profiles.folder(p.id);
    return f ? [{ folder: samePlace(f, homedir()), id: p.id, plan: ACCOUNT_KIND_INFO['claude-subscription'].label }] : [];
  });
  const usageScan = new FileScan({
    db, ledger: msgLedger, now, log, homes: () => {
      const h = usageHomes();
      const more = claudeAccountFolders().map((a) => a.folder);
      return more.length ? { ...h, claudeMore: [...new Set([...(h.claudeMore ?? []), ...more])] } : h;
    },
    skip: usageAgentsOff,
    held: (sessionId) => { const x = sessions.heldBy([sessionId]); return x ? { sessionId: x.id, projectId: x.projectId, profileId: x.profileId } : undefined; },
    projectOf: (folder) => projects.list().find((p) => !p.archived && p.path === folder)?.id,
    accountOfFile: accountOfFileLookup(claudeAccountFolders, now), // IDX-1681: one folder list per 10 s, not a realpath per file
    afterPass: () => { void usageResets.sweepSliced(); },
  });
  const usageArchive = new FileArchive({
    db, dataDir: paths.root, now, log, homes: usageHomes, skip: usageAgentsOff,
    enabled: () => usage.enabled() && labs.state(USAGE_LEDGER_STORE.archiveLabId) !== 'off',
    lowSpace: () => disk.low(),
    full: (line, capBytes) => archiveFull(line, capBytes),
    capBytes: () => (settings.get().usageArchiveCapGb ?? USAGE_LEDGER_STORE.capGb.default) * 1e9,
  });
  const usageRollup = new UsageRollup({ db, now, log });
  const reprice = new Reprice({ ledger: msgLedger, log, busy: () => (loadavg()[0] ?? 0) > cpus().length });
  const lastingUsage = new LastingUsage({ ledger: msgLedger, scan: usageScan, archive: usageArchive, resets: usageResets, rollup: usageRollup, reprice, now, archiveOn: () => usage.enabled() && labs.state(USAGE_LEDGER_STORE.archiveLabId) !== 'off', exportDir: options.usageExportDir ?? (() => join(homedir(), USAGE_LEDGER.exportDir)),
    // IDX-1595: the Usage tab's one question asks the older source only for what the ledger does not cover.
    activity: {
      metered: (id) => { try { return profiles.isMetered(id); } catch { return undefined; } },
      // IDX-1575: lean = the grouped rows only (this line reads nothing else), so the host's one thread is not held for the full answer.
      older: (q) => { if (q.scope === 'mac') { macActivity.ensureStarted(); return macActivity.query(q, true); } return usage.activity(q, true); },
      describeOutside: (cli, nativeId) => recall.describe(cli as never, nativeId),
    } });
  onAccountAnswered = (id) => { void usageMonitor.afterReply(id); };
  // IDX-625: a removed sandbox's folder goes into its turn snapshots first (when Turn snapshots is on for it).
  // IDX-716: chats started elsewhere (read-only over the CLIs' own stores; lazy, plus a slow background pass for Labs-allowed projects).
  const outside = new OutsideChatsService({ db, log, now, projects, sessions, search: sessions.searchIndex(), labs, recallOn: () => settings.get().recallIndex ?? RECALL.defaults.index, ...(options.outsideHomes ? { homes: options.outsideHomes } : {}) });
  // IDX-920: Past chats (every CLI's saved chats on this Mac, read-only, in an index file of its own; the pass starts after a delay).
  const recall = new RecallService({
    dataDir: paths.root, log, now, settings, ...(options.recallHomes ? { homes: options.recallHomes } : {}),
    heldBy: (cli, nativeId) => {
      // IDX-1405: Codex threads are adopted too (IDX-1167), so a Codex past chat can be held like the rest.
      const held = sessions.heldBy(outsideProviderIds(cli, nativeId));
      return held ? { sessionId: held.id, projectId: held.projectId } : undefined;
    },
    heldNow: () => {
      const ids = new Set((db.prepare('SELECT provider_session_id AS id FROM sessions WHERE provider_session_id IS NOT NULL').all() as Array<{ id: string }>).map((r) => r.id));
      return (cli, nativeId) => outsideProviderIds(cli, nativeId).some((id) => ids.has(id));
    },
    projectOf: (folder) => projects.list().find((p) => !p.archived && p.path === folder)?.id,
    // IDX-1405: chats run on a second or third Claude account live in that account's own folder; Past chats lists them too.
    claudeFolders: () => profiles.list().filter((p) => profiles.kind(p.id) === 'claude-subscription').flatMap((p) => { const f = profiles.folder(p.id); return f ? [{ folder: f, label: p.label }] : []; }),
    noteRead: (sessionId, line) => { sessions.notePastChatRead(sessionId, line); },
    nearestMessage: (sessionId, role, ts) => snoozeStore.nearestMessageId(sessionId, role, ts),
  });
  recallForCards = recall;
  // Ticket 1526 / 1559: Activity over the whole Mac. Starts at the first Activity ask (never at host start), reads the agents' saved chats read-only
  // into counts, and leaves a chat the app itself ran to the usage ledger. An agent that is off or not on this Mac is never read.
  const macActivity = new MacActivityIndex({
    db, log, now,
    ledger: (q, lean) => usage.activity(q, lean),
    describe: (cli, nativeId) => recall.describe(cli as never, nativeId),
    projects: { byPath: (folder) => { const p = projects.list().find((x) => !x.archived && x.path === folder); return p ? { id: p.id, name: p.name } : undefined; } },
    homes: () => {
      const h = (options.recallHomes ?? (() => defaultRecallHomes(homedir(), process.env)))();
      const more = profiles.list().filter((p) => profiles.kind(p.id) === 'claude-subscription').flatMap((p) => { const f = profiles.folder(p.id); return f ? [f] : []; });
      return more.length ? { ...h, claudeMore: [...new Set([...(h.claudeMore ?? []), ...more])] } : h;
    },
    skip: (cli) => agentCannotRun(cli),
    allowed: () => labs.state(OUTSIDE_CHATS.labId) === 'on',
  });
  sessions.pastChatsOn = () => recall.toolsOn();
  sessions.pastChats = (sessionId) => recall.toolsFor(sessionId, () => { try { return sessions.get(sessionId).providerSessionId ?? undefined; } catch { return undefined; } });
  const outputs = new OutputsService({ db, dataDir: paths.root, now, log, folderOf: (id) => sessions.folderOf(id), changed: () => deps.broadcast('outputs.changed', { at: now() }) });
  const library = new LibrarySearch({ db, sessions, recall, outputs, outside, log });
  sessions.whenChatText = (id) => { let folder: string | undefined; try { folder = sessions.cwdFor(sessions.get(id)); } catch { /* unknown chat: the newest known files are still looked at */ } recall.poke(folder); };
  sessions.keepOutputs = (sessionId, projectId, title, roots, files) => { outputs.keep(sessionId, projectId, title, roots, files); };
  outputs.backfill((id) => sessions.folderOf(id));
  // IDX-732: the time ledger (your focus, agent working, waiting on you, review, gaps). Same switch as the usage ledger.
  const usageTimeline = new UsageTimelineService({ db, now, log, on: () => labs.allows(USAGE_TIMELINE.labId), recording: () => usage.enabled() });
  const time = new TimeLedger({
    db, now, settings, log, history,
    chat: (id) => {
      const s = sessions.get(id);
      if (s.kind === 'shell') return undefined;
      const agent = ACCOUNT_KIND_INFO[profiles.kind(s.profileId)]?.agent;
      const cliId = agent === 'antigravity' ? 'antigravity' : s.kind;
      const signal = (TURN.signal as Record<string, { chat: 'exact' | 'output'; terminal: 'exact' | 'output' }>)[cliId];
      return { projectId: s.projectId, cli: agent === 'antigravity' ? 'agy' : s.kind, ticketKey: s.labels?.ticket && TICKET_KEY.test(s.labels.ticket) ? TICKET_KEY.exec(s.labels.ticket)![1]! : TICKET_KEY.exec(s.title)?.[1] ?? null, basis: signal?.[s.handoff ? 'terminal' : 'chat'] ?? 'exact' };
    },
    windowProject: (w) => windows.list().find((x) => x.id === w)?.activeProjectId ?? null,
    statuses: () => sessions.list({ includeArchived: false }).map((x) => ({ id: x.id, status: x.status })),
    attention: () => attention.list(),
    exportDir: options.timeExportDir ?? (() => join(homedir(), TIME_LEDGER.exportDir)),
  });
  attention.onDismiss = (id) => { time.noteDismiss(id); };
  // IDX-674 P0: whether the person is at this Mac (phone alerts stay quiet then), from the same presence samples as the time ledger.
  // Ticket 1583: anonymous daily counts. Off under the fake driver, off on anything but macOS, off in an unpackaged run unless IDX_SIGNALS=1; every count and send re-checks the switches.
  const signalsEnv = options.signals?.env ?? process.env;
  const signalsMachine = { app: HOST_VERSION, osVersion: '0.0', arch: process.arch, locale: Intl.DateTimeFormat().resolvedOptions().locale };
  const signals = new SignalsService({
    file: join(paths.root, SIGNALS.file), now, settings, labs, env: signalsEnv,
    channel: options.signals?.channel ?? (signalsEnv[SIGNALS.env.channel] === 'stable' ? 'stable' : signalsEnv[SIGNALS.env.channel] === 'nightly' ? 'nightly' : 'dev'),
    fakeDriver: options.signals?.fakeDriver ?? (process.env[ENV_FAKE_DRIVER] === '1' || process.platform !== 'darwin'),
    agents: () => Object.entries(agentsHere?.snapshot().agents ?? {}).filter(([, st]) => st === 'ready').map(([id]) => id),
    machine: () => signalsMachine,
    send: options.signals?.send ?? postSignals, log, timers: options.signals?.timers ?? !process.env.VITEST,
  });
  if (!options.signals?.send) void macProductVersion().then((v) => { signalsMachine.osVersion = v; }, () => undefined);
  const signalAgentOf = (id: string): string | undefined => { try { const s = sessions.get(id); return s.kind === 'shell' ? undefined : ACCOUNT_KIND_INFO[profiles.kind(s.profileId)]?.agent; } catch { return undefined; } };
  sessions.whenCreated = (s) => { if (s.kind !== 'shell') { const a = signalAgentOf(s.id) ?? s.kind; signals.chatStarted(a); } };
  // Before any handler is registered, so no focus report can open a span that recovery would then close: closes what a crash left open
  // (at its last heartbeat) and writes the "IDX closed" gap since the last run.
  try { time.start(); } catch (err) { log('time ledger start failed', err); }
  // IDX-1716: the daily event file, a read-only view over the ledgers above (after the time ledger's start, which closes what a crash left open).
  const eventFeed = new EventFeed({
    db, now, root: paths.root, settings, log, labOn: () => labs.allows(EVENT_FEED.labId),
    approvalsFile: join(paths.root, APPROVALS.logFile), errorsFile: errors.path,
    ...(options.eventFeedTimers === false ? { timers: false } : {}),
  });
  try { eventFeed.start(); } catch (err) { log('event feed start failed', err); }
  keepAwake.start();
  allowOnce = (sid, pid, rule) => sessions.answerPermission(sid, pid, 'allow', rule === undefined ? {} : { rule });
  applyNavMigration(projects, db, log);
  applySandboxCleanup(projects, settings, log);
  let terminalCount = (): number => 0;
  // ticket 506: the Supervisor (rules only, read-only). `phone` is created below; the timer only fires after start-up, so the lazy reference is safe.
  const supervisor = new SupervisorService({
    now, log,
    allowed: () => labs.allows(SUPERVISOR.labId),
    chats: () => sessions.list({ includeArchived: false }).filter((x) => x.kind !== 'shell').map((x) => ({ id: x.id, kind: x.kind, status: x.status, lastEventAt: x.lastEventAt, who: (AGENT_CHOICE_LABEL as Record<string, string>)[x.kind] ?? 'The agent', exact: (TURN.signal as Record<string, { chat: string; terminal: string }>)[x.kind]?.[x.handoff ? 'terminal' : 'chat'] !== 'output' })),
    // With what is still being written: a step that is running is in there, not yet in the database.
    messages: (id, limit) => sessions.messages(id, { limit, live: true }).messages,
    chatCost: (id) => { try { return usage.chatCost(id); } catch { return undefined; } },
    chatCostSoon: (id) => usage.chatCostSoon(id),
    settings: () => {
      const st = settings.get();
      const chatUsd = resolveSpendLimits(st.spendAlerts).chatUsd;
      return { off: st.supervisorOff ?? [], limits: st.supervisorLimits ?? {}, budgetUsd: chatUsd > 0 ? chatUsd : null };
    },
    names: (id) => {
      try {
        const s = sessions.get(id);
        if (s.archived || s.kind === 'shell') return null;
        const p = projects.get(s.projectId);
        return { project: p.quick ? PHONE_REMOTE.push.copy.noProject : p.name, chat: s.title || DEFAULT_SESSION_TITLE };
      } catch { return null; }
    },
    time: (id) => {
      try { if (!time.enabled()) return null; const t = time.session(id); return { agentMs: t.agent, waitMs: t.wait }; } catch { return null; }
    },
    raised: (flag) => { deps.broadcast('supervisor.flag', flag); phone.push.supervisorFlag(flag.sessionId); },
    stuck: (list) => deps.broadcast('supervisor.stuck', list),
  });
  supervisor.start();
  attention.retrying = (id) => sessions.passing.isWaiting(id);
  const schedules = new ScheduleService({
    db, now, log, roomFor,
    tryN: (projectId) => labs.allows(TRY_N_WAYS.labId, { projectId }),
    lead: () => labs.allows(ORCHESTRATION.labId),
    accounts: () => gateAccounts(),
    project: (id) => { try { const p = projects.get(id); return { id: p.id, name: p.name }; } catch { return undefined; } },
    profile: (id) => { try { const p = profiles.get(id); return { id: p.id, provider: p.provider, label: p.label }; } catch { return undefined; } },
    profilesFor: (kind) => profiles.listPublic().filter((p) => p.provider === kind).map((p) => ({ id: p.id, provider: p.provider, label: p.label })),
    session: (id) => {
      try {
        const s = sessions.get(id);
        return {
          id: s.id, status: s.status, archived: s.archived, projectId: s.projectId, lastError: s.lastError, lastEventAt: s.lastEventAt, permissionMode: s.permissionMode,
          ...(s.restartInterrupt?.was === 'working' ? { cutOff: { at: s.restartInterrupt.at, held: s.restartInterrupt.held !== undefined } } : {}),
          youStopped: s.status === 'idle' && stoppedByUser(sessions.messages(id, { limit: 20 }).messages),
        };
      } catch { return undefined; }
    },
    create: (p) => sessions.create(p),
    // Ticket 1916: a scheduled run is something the person asked for: its "finished" notice goes to the Mac and the phone.
    send: (id, text) => { sessions.personAsked(id); return sessions.send(id, { text }); },
    notify: (n) => deps.broadcast('schedules.notice', n),
    stopWorkers: (id) => orchestration.stopAll(id),
    interrupt: (id) => sessions.interrupt(id),
    lowerMode: (id, mode) => sessions.lowerMode(id, mode),
    carryingOn: (id) => sessions.carryingOn(id),
    retrying: (id) => sessions.passing.isCarrying(id),
    compare: async (p) => { const run = await compare.start(p); for (const lane of run.lanes) sessions.personAsked(lane.sessionId); return run; },
    delegate: (p) => orchestration.delegate(p),
  });
  schedulesRef = schedules;
  const contextIntel = new ContextIntelService({
    now, allowed: (projectId) => labs.allows(CONTEXT_INTEL.labId, { projectId }),
    memory, forks: (chatId) => memory.forks(chatId),
    projectPath: (id) => { try { return projects.get(id).path; } catch { return undefined; } },
    loadedMemory: async (sessionId) => {
      const loaded = await sessions.cliLoaded(sessionId);
      return loaded.groups.find((g) => g.kind === 'memory' && g.status === 'listed')?.items.map((item) => ({ name: item.name, path: item.path })) ?? [];
    },
  });
  // IDX-1587: the work list (threads of work outside any chat; state derived from the linked chats, rules only). Off = empty answers, rows kept.
  const work = new WorkService({
    db, now, log: (m, e) => log(m, e),
    allowed: () => labs.allows(MASTER_CHAT.labId),
    session: (id) => snoozeStore.getSession(id),
    needs: () => {
      const m = new Map<string, WorkNeed>();
      for (const a of attention.list()) {
        const n: WorkNeed | undefined = a.kind === 'permission' ? 'approve' : a.kind === 'question' ? 'answer' : a.kind === 'error' ? 'error' : undefined;
        if (n && !m.has(a.sessionId)) m.set(a.sessionId, n);
      }
      return m;
    },
    finished: () => new Set(attention.list().filter((a) => a.kind === 'done').map((a) => a.sessionId)),
    chats: (projectId) => snoozeStore.listWorkSessions(projectId ?? undefined),
    // What runs inside a chat now, from the same counts the Agents panel and the sidebar badge read: detached agents and jobs (the chat-agents scan), the chat's own background jobs, and the workers it leads.
    // The three sources are read ONCE per second for the whole host (never once per chat, never once per event): the work list asks per chat, the answer is a map lookup.
    busy: (() => {
      let at = 0;
      let snap: { agents: ReturnType<typeof chatAgents.runningBySession>; jobs: ReturnType<typeof sessions.jobs.runningBySession>; workers: Map<string, number> } | null = null;
      return (id: string) => {
        const t = Date.now();
        if (snap === null || t - at > 1000) {
          snap = { agents: chatAgents.runningBySession(), jobs: sessions.jobs.runningBySession(), workers: orchestrationRef ? orchestrationRef.runningWorkersByMain() : new Map() };
          at = t;
        }
        const a = snap.agents.get(id);
        const j = snap.jobs.get(id);
        // IDX-1587: only what is verifiably alive counts as running; leftovers and stale records are counted apart.
        // IDX-1620: a live SDK sub-agent is a helper (as the window's roster counts it), not a job; `live` counts it once, in `helpers`.
        return { helpers: (a?.agents ?? 0) + (snap.workers.get(id) ?? 0) + (j?.helpers ?? 0), jobs: (a?.jobs ?? 0) + Math.max(0, (j?.live ?? 0) - (j?.helpers ?? 0)), leftover: j?.leftover ?? 0, stale: (a?.stale ?? 0) + (j?.stale ?? 0) };
      };
    })(),
    did: (id) => { try { return sessions.result(id)?.spokenSummary || null; } catch { return null; } },
    searchChats: (q, projectId, limit) => {
      const idx = sessions.searchIndex();
      if (idx.ready()) return idx.search(q, { limit, ...(projectId ? { projectId } : {}) });
      const hits = sessions.search(q, limit);
      return projectId ? hits.filter((h) => h.projectId === projectId) : hits;
    },
    quick: (id) => { try { return projects.get(id).quick === true; } catch { return false; } },
    changed: (e) => deps.broadcast('work.changed', e),
  });
  // IDX-1591 / IDX-1608: the asks list and decisions note of the coordinator chats, and their fresh starts. Rules only; the coordinator writes through its tools.
  const asks = new AsksService({
    db, now, allowed: () => labs.allows(MASTER_CHAT.labId),
    // IDX-1646: the asks and decisions tools answer for any chat whatever the Labs switch says; the switch gates only what runs by itself (the fresh brief).
    scopeOf: (id) => master.storedScopeOf(id),
    ordinaryScopeOf: (id) => snoozeStore.getSession(id)?.projectId ?? null,
    projectName: (id) => projects.get(id).name,
    messages: (id, limit) => { try { return sessions.messages(id, { limit }).messages; } catch { return []; } },
    item: (id) => {
      try {
        const r = work.get(id);
        return { title: r.title, ownerChatId: r.owner && !r.owner.missing ? r.owner.sessionId : null, state: r.state, closed: r.closed, newReply: r.newReply, projectId: r.projectId };
      } catch { return undefined; }
    },
    chatExists: (id) => snoozeStore.getSession(id) !== undefined,
    changed: () => deps.broadcast('work.changed', { itemIds: [], at: now() }),
  });
  const masterFresh = new MasterFresh({
    db, now, log: (m, e) => log(m, e),
    allowed: () => labs.allows(MASTER_CHAT.labId) && labs.allows(MASTER_FRESH.labId),
    scopeOf: (id) => master.scopeOf(id),
    session: (id) => snoozeStore.getSession(id),
    messages: (id, limit) => { try { return sessions.messages(id, { limit }).messages; } catch { return []; } },
    requestOpen: (id) => attention.list().some((a) => a.sessionId === id && (a.kind === 'permission' || a.kind === 'question')),
    workerWaiting: (id) => (orchestrationRef ? orchestrationRef.waiting().rows.some((r) => r.mainId === id && r.state === 'needs_you') : false),
    startFresh: async (id) => { await sessions.startFresh(id); },
    addRow: (id, message) => { sessions.addRow(id, message); },
    workList: (scope) => work.list(scope === MASTER_CHAT.decisions.allKey ? { all: true, includeDone: false } : { projectId: scope, includeDone: false }),
    asks, changed: () => deps.broadcast('work.changed', { itemIds: [], at: now() }),
  });
  masterFreshRef = masterFresh;
  const openChatAsk = new OpenChatHub({ broadcast: (event) => deps.broadcast('ui.openChat', event) });
  const browserDrive = new BrowserDriveHub({ broadcast: (event) => deps.broadcast('browser.drive', event) });
  const acpAgents = new AcpAgentService({ db, now, profiles });
  // IDX-1399: agents and jobs a chat started on its own (they carry its IDX_CHAT_ID), outside its CLI and the jobs IDX already watches.
  const chatAgents = chatAgentsRef = new ChatAgentsService({
    now, log: (m) => log(m),
    // A chat of this data folder whose project the Labs switch allows (read at every scan and before Stop).
    knownChat: (id) => { const s = snoozeStore.getSession(id); return s !== undefined && labs.allows(CHAT_AGENTS.labId, { projectId: s.projectId }); },
    exclude: () => new Set([process.pid, ...children.list().map((c) => c.pid), ...sessions.jobs.watchedPids()]),
    changed: (items) => deps.broadcast('chatAgents.changed', { items }),
  });
  // IDX-1604: Run watch. One list of everything running, built only from what is live; rules only, read-only, stops nothing by itself.
  const runWatch = new RunWatchService({
    now, log: (m, e) => log(m, e),
    allowed: () => labs.allows(RUN_WATCH.labId),
    settings: () => { const st = settings.get(); return { off: st.runWatchOff ?? [], limits: st.runWatchLimits ?? {}, pause: st.runWatchPause === true }; },
    live: () => {
      const pids = new Map(children.list().filter((c) => c.sessionId && c.kind !== 'pty').map((c) => [c.sessionId!, c]));
      return sessions.liveChats().map((c) => ({ id: c.id, pid: pids.get(c.id)?.pid, startedAt: pids.get(c.id)?.startedAt }));
    },
    chat: (id) => {
      const x = snoozeStore.getSession(id);
      if (!x) return undefined;
      let projectName: string | null = null;
      try { projectName = projects.get(x.projectId).name; } catch { /* gone */ }
      return { title: x.title || DEFAULT_SESSION_TITLE, projectId: x.projectId, projectName, archived: x.archived === true, status: x.status, lastEventAt: x.lastEventAt, lastActivityAt: x.lastActivityAt, lead: x.role === 'master' ? (x.masterScope === 'all' ? 'ceo' : 'team_lead') : null };
    },
    jobs: () => sessions.jobs.snapshot(),
    agents: () => chatAgents.current(),
    workers: (limit) => (orchestrationRef ? orchestrationRef.runningChildren(limit) : []),
    tokens: (ids, helperChats) => readTokens(db, ids, helperChats),
    alive: (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; } },
    resources: (pids) => readPidResources(pids),
    stopChat: (id) => sessions.release(id, { force: true }),
    stopTask: (id, taskId) => sessions.stopTask(id, taskId),
    stopAgent: (id, pid) => chatAgents.stop(id, pid),
    stopWorker: (childId) => (orchestrationRef ? orchestrationRef.stop(childId) : Promise.resolve()),
    clearJob: (taskId) => sessions.jobs.clearRecord(taskId),
    pause: (id) => sessions.interrupt(id),
    changed: (e) => deps.broadcast('running.changed', e),
    flagged: (e) => deps.broadcast('running.flag', e),
  });
  runWatch.start();
  registerCoreHandlers(server, { settingsChanged: (keys) => deps.broadcast('settings.changed', { keys, settings: settings.get() }), work, master, asks, masterFresh, browserDrive, openChatAsk, markUnread: (id) => {
    const s = snoozeStore.getSession(id);
    // Asked for, not finished: a notice still owed for this chat is not paid because of the mark.
    if (s && !s.archived && attention.markUnread(s)) finishNotices.forget(id);
  }, supervisor, runWatch, profiles, accounts, projects, windows, views, attention, sessions, worktrees: copies, settings, rules, appMemory, layered, intel, secrets, claudeCli, geminiCli, grokCli, cursorCli, kimiCli, codexCli, codexSafety, opencodeCli, dshCli, metrics, usage, incidents, signals, usageSamples, macActivity, usageMonitor, lastingUsage, smoke: { store: smokeStore }, time, usageTimeline, presence: macPresence, outside, recall, library, outputs, safety, modelPicks, labs, projectCards, syncCheck, foundFolders, bgAgents, frecency, compare, links, voice, git: gitService, pr: prService, memory, contextChanges, contextIntel, acpAgents, contextReview: (p) => {
    const allowed = labs.allows(CONTEXT_REVIEW.labId, { projectId: p.projectId }) && labs.allows(CONTEXT_CHANGES.labId, { projectId: p.projectId });
    let projectPath: string | null = null;
    try { projectPath = projects.get(p.projectId).path; } catch { projectPath = null; }
    let lines: { kind: string; text: string; at: number }[] = [];
    if (p.chatId) {
      try { lines = memory.read({ chatId: p.chatId }).entries.map((e) => ({ kind: e.kind, text: e.text, at: e.writtenAt })); } catch { lines = []; }
    }
    return answerContextReview({ text: p.text, at: p.at, compaction: p.compaction, projectPath, memory: lines, allowed });
  }, keepAwake, snooze, chatAgents, resumeAt: limitResume, moveAccount: (id, profileId, consent) => limitContinue.move(id, profileId, consent), ...(agentUpdates ? { agentUpdates } : {}), annotations: new AnnotationService({ db, now, labs }), lessons, health, chatTimeline: (id) => chatTimeline(db, id), orchestration, onPresence: (p) => { approvals.presence(p); const came = p.appFocused === true && !presenceFocused; presenceFocused = p.appFocused === true; if (came) setTimeout(() => { void usageMonitor.onWindowFocus(); }, 0); /* ticket 1851: only when the window comes forward (not every 15 s sample), and after the RPC has answered */ }, shellEnv: options.shellEnv, schedules, ...(agentsHere ? { agentPresence: agentsHere } : {}) }, {
    version: HOST_VERSION, now, terminals: () => terminalCount(), dbPath: paths.db,
    machine: { hostId, platform: process.platform, headless: options.headless === true, address: bind, name: macDisplayName() },
  });
  // IDX-114 (temporary): Pick projects from Yantra (read-only on Yantra). One line to remove once Rahul is off Yantra.
  registerYantraImport(server, { projects, log });
  // IDX-358: Ctrl+G, the message box in the user's editor (files in the data folder only).
  const draftEdit = new DraftEdit(paths.root, log, now);
  // IDX-549: backups of idx.db (Settings > Data).
  server.handle('db.status', () => backups.status());
  server.handle('db.backupNow', async () => ({ backup: await backups.backupNow('manual') }));
  server.handle('db.setBackupKeep', (p) => backups.setKeep(p.keep, p.shortenDays));
  // Ticket 1909: Settings > Data > Hide passwords in stored chats. Nothing here starts by itself.
  hideStored = new HideStored({
    db, log, approvals: (write) => approvals.hideStored(write), rewritten: () => deps.broadcast('chats.rewritten', {}),
    refreshSearch: () => {
      const index = sessions.searchIndex();
      const dropOutside = (): void => { if (index.dropOutsideChunk('outside|', 200) === 200) setTimeout(dropOutside, 20).unref?.(); else index.epoch += 1; };
      dropOutside();
      if (recall.enabled()) recall.rebuild();
    },
  });
  const hiding = hideStored;
  server.handle('hideStored.status', () => hiding.status());
  server.handle('hideStored.count', () => hiding.count());
  server.handle('hideStored.apply', () => hiding.apply());
  server.handle('hideStored.stop', () => hiding.stop());
  // IDX-708: Install previous version lists what restoring a backup would lose (read only).
  server.handle('rollback.losses', (p) => rollbackLosses(db, p.since));
  server.handle('draft.editCreate', (p) => draftEdit.create(p.text));
  server.handle('draft.editRead', (p) => draftEdit.read(p.id));
  server.handle('draft.editDiscard', (p) => { draftEdit.discard(p.id); return { ok: true as const }; });
  // IDX-624: the phone remote (off by default; Settings ▸ Phone). Its gateway proxies an allow-list of these same methods.
  // IDX-1113: pictures from a phone go into the same image folder the desktop composer uses, under names this Mac picks.
  const imageStore = join(paths.root, COMPOSER.imageStoreDir);
  const phonePictures = new PhoneAttachments({ storeDir: imageStore, now, log, hasSession: (id) => { try { return sessions.get(id) !== undefined; } catch { return false; } } });
  const phone = new PhoneService({
    // IDX-1356: the Bonjour advert (the system's responder) and "is the Mac app open" for the find prompt. Test runs never advertise.
    advertiser: options.phoneFind?.advertiser ?? (process.env.VITEST || options.phoneAdvertise === false ? null : systemAdvertiser((m) => log(m), { stateFile: join(paths.root, 'phone-advert.pid') })),
    macOpen: () => macPresence.appRunning(PHONE_FIND.macOpenMs),
    defaultOn: options.phoneDefaultOn ?? phoneOnByDefault({ headless: options.headless === true, platform: process.platform, env: process.env }),
    ...(options.phoneChannel ? { channel: options.phoneChannel.channel, ...(options.phoneChannel.nightlyDir ? { nightlyDir: options.phoneChannel.nightlyDir } : {}) } : {}),
    ...(options.phoneFind?.macName ? { macName: options.phoneFind.macName } : {}),
    ...(options.phoneFind?.type ? { findType: options.phoneFind.type } : {}),
    ...(options.phoneFind?.requestMs ? { findRequestMs: options.phoneFind.requestMs } : {}),
    ...(options.phoneFind?.exchanges ? { findExchanges: options.phoneFind.exchanges } : {}),
    // IDX-1347: phones' sealed-path secrets are kept sealed with the same key as profile secrets (Keychain, or the headless key store).
    linkSealer: {
      seal: (plaintext, aad) => secrets.sealValue(plaintext, aad),
      open: (box, aad) => secrets.openValue(box, aad),
      ready: () => secrets.unlocked,
      request: () => { void secrets.whenUnlocked(PHONE_LINK.sealerWaitMs * 10).catch(() => undefined); },
      wait: (ms) => secrets.whenUnlocked(ms).then(() => true, () => false),
    },
    attachments: { take: (deviceId, sessionId, ids) => phonePictures.take(deviceId, sessionId, ids) },
    db, now, log, broadcast: deps.broadcast, home: homedir(),
    projects: () => projects.list({ includeArchived: true }),
    upstreamUrl: () => hostUrl(server.port, token, bind),
    staticDir: options.phoneDir !== undefined ? options.phoneDir : (process.env[ENV_PHONE_DIR] || fileURLToPath(new URL('../../phone/dist', import.meta.url))),
    loopbackPairing: process.env[ENV_PHONE_LOOPBACK_PAIRING] === '1',
    account: (id) => { try { const p = profiles.get(id ?? DEFAULT_PROFILE_ID); return { provider: p.provider, kind: p.kind, metered: p.metered }; } catch { return null; } },
    bypass: {
      facts: () => safety.get(),
      confirm: (projectId) => { safety.set({ bypassConfirmed: { [projectId]: true } }); },
      projectOf: (sessionId) => { try { return sessions.get(sessionId).projectId; } catch { return null; } },
    },
    terminalChat: (sessionId) => sessions.terminalFacts(sessionId), // IDX-1662
    // IDX-1689: the guard's model-change rule. A chat open as a terminal has a handoff; the list is the account's remembered one (probe: false never starts a CLI).
    modelChange: {
      chat: (sessionId) => { try { const s = sessions.get(sessionId); return { kind: s.kind, profileId: s.profileId, terminal: s.handoff !== undefined }; } catch { return null; } },
      models: async (profileId) => (profiles.kind(profileId) === 'claude-default' ? await sessions.models(undefined, profileId, { probe: false }) : accounts ? (await accounts.models(profileId, { probe: false })).models : []),
    },
    onAnswer: (permissionId, decision) => approvals.answeredFromPhone(permissionId, decision),
    // IDX-732: a phone call that names a chat (an answer, a send, a stop): a wait that clears right after was answered from the phone.
    onSessionCall: (sessionId) => { time.notePhone(sessionId); approvals.phoneLooked(sessionId); },
    desktopEnabled: () => labs.allows('desktop.browser'),
    ...(options.phoneTailscale ? { tailscale: options.phoneTailscale } : {}),
    ...(options.phoneLan ? { lanAddresses: options.phoneLan.addresses, localHostName: options.phoneLan.localHostName } : {}),
    push: {
      initialAttention: attention.list(),
      // Only the project and the chat name: never message text, tool output or paths.
      describe: (sessionId) => {
        try {
          const s = sessions.get(sessionId);
          if (s.archived || s.kind === 'shell') return null;
          const p = projects.get(s.projectId);
          return { project: p.quick ? PHONE_REMOTE.push.copy.noProject : p.name, chat: s.title || DEFAULT_SESSION_TITLE };
        } catch {
          return null;
        }
      },
      badge: () => phonePushBadge(db),
      atMac: () => macPresence.atMac(),
      // IDX-747 P6: the "hit a usage limit" alert only while Labs ▸ Phone usage is on.
      limitAlerts: () => labs.allows(PHONE_USAGE.labId),
      limitedAccount: (id) => (sessionsRef?.atPlanLimit(id) ? snoozeStore.getSession(id)?.profileId : undefined),
      ...(options.phonePushTransport ? { transport: options.phonePushTransport } : {}),
      testOrigin: process.env[ENV_PHONE_PUSH_TEST_ORIGIN] || undefined,
    },
  });
  // IDX-957: chat finished / failed, usage limit and new-version emails (the same address, key and senders as the Bypass emails).
  const eventMailer = new EventMailer({
    now, log: (m) => log(m), settings, mail: bypassNotifier,
    releaseSeen: { get: () => { try { return readFileSync(join(paths.root, EMAIL.releaseSeenFile), 'utf8').trim(); } catch { return ''; } }, set: (v) => { writeFileSync(join(paths.root, EMAIL.releaseSeenFile), `${v}\n`); } }, atMac: () => macPresence.atMac(), attention: (sessionId) => attention.list().find((a) => a.sessionId === sessionId) ?? null, version: HOST_VERSION, home: homedir(),
    accountOf: (sessionId) => { try { const s = sessions.get(sessionId); return s.profileId ? profiles.get(s.profileId).label : null; } catch { return null; } },
  });
  void eventMailer.checkRelease();
  broadcastTap = (event, payload) => { finishNotices.observe(event, payload); phone.push.observe(event, payload); time.observe(event, payload); eventMailer.observe(event, payload); signals.observe(event, payload, signalAgentOf); work.observe(event, payload); };
  phonePushRef = phone.push;
  phoneReachRef = () => phone.reachable();
  phoneBaseRef = async () => { const st = await phone.status(false); return st.tailscale.running && st.tailscale.serving === true && st.tailscale.dnsName ? `https://${st.tailscale.dnsName}` : null; };
  // IDX-674 P0: stepping away from the Mac sends the alerts held while you were there (those that still apply).
  macPresence.onChange((atMac) => { if (!atMac) { phone.push.releaseHeld(); eventMailer.releaseHeld(); } });
  macPresence.start();
  server.handle('phone.status', () => phone.status(true));
  // Ticket 203: one read-only page. `--version` only. It never calls a sign-in, a pairing, or a server change.
  server.handle('connections.overview', async () => {
    const [phoneStatus, probed, saved] = await Promise.all([
      phone.status(false),
      probeClis(async (id) => {
        if (id === 'claude') { const r = await claudeCli.resolve(); return r.found ? { found: true, path: r.path } : { found: false }; }
        if (id === 'gemini') { const r = await geminiCli.resolve(); return r.found ? { found: true, path: r.path } : { found: false }; }
        if (id === 'grok') { const r = await grokCli.resolve(); return r.found ? { found: true, path: r.path } : { found: false }; }
        if (id === 'cursor') { const path = await cursorCli.usablePath(); return path ? { found: true, path, version: cursorCli.version() } : { found: false }; }
        if (id === 'codex') { const path = await codexCli.usablePath(); return path ? { found: true, path, version: codexCli.version() } : { found: false }; }
        if (id === 'kimi') { const path = await kimiCli.usablePath(); return path ? { found: true, path, version: kimiCli.version() } : { found: false }; }
        if (id === 'opencode') { const path = await opencodeCli.usablePath(); return path ? { found: true, path, version: opencodeCli.version() } : { found: false }; }
        const found = await geminiCli.agyFound();
        if (!found) return { found: false };
        try { return { found: true, path: await geminiCli.agyPath() }; } catch { return { found: false }; }
      }, realRun, labs.state(CODEX_CLI.labId) === 'off' ? new Set(['codex']) : new Set<string>()),
      Promise.all(projects.list().slice(0, CONNECTIONS.maxProjects).map(async (p) => ({ id: p.id, name: p.name, servers: await mcpNames(p.path) }))),
    ]);
    const live = await liveServers(sessions.list(), (id) => sessions.mcpStatus(id));
    return assembleOverview({
      now: Date.now(),
      accounts: profiles.listPublic().map((p) => ({ id: p.id, label: p.label, kind: profiles.kind(p.id) })),
      last: accounts.lastStatus(),
      projects: saved,
      live,
      phone: phoneStatus,
      clis: probed,
    });
  });
  server.handle('phone.configure', (p) => phone.configure(p));
  // Review D-4: the code lives only while the window that asked for it is there: its connection closing drops it (the window closed or
  // the app quit without the page saying so). The page and the sheet also cancel it themselves when it leaves the screen.
  // Review E-2/E-9: each code belongs to the window (connection) that asked for it; a cancel or a closing window ends only its own.
  server.handle('phone.startPairing', (p, client) => phone.startPairing(p.via, client.clientId));
  server.handle('phone.cancelPairing', (_p, client) => { phone.cancelPairing(client.clientId); return { ok: true as const }; });
  onRpcClientClose = (client) => { phone.cancelPairing(client.clientId); sessions.clientClosed(client.clientId); }; // ticket 1874: and its hold on returned messages
  server.handle('phone.revoke', (p) => phone.revoke(p.deviceId));
  server.handle('phone.unpairAll', () => phone.unpairAll());
  server.handle('phone.find.answer', (p) => phone.answerFind(p.id, p.pick));
  server.handle('phone.find.clear', (p) => phone.clearFind(p.id));
  server.handle('phone.find.later', (p) => phone.laterFind(p.id));
  server.handle('phone.folders', () => phone.folders());
  // IDX-747 P6: the phone's Usage glance. Read-only, from what each CLI last reported; labels, never ids; empty and `enabled: false` while the Lab is Off.
  server.handle('phone.usage', () => {
    if (!labs.allows(PHONE_USAGE.labId)) return { enabled: false, accounts: [] };
    // Every account is listed; one the CLI never reported for has no windows and reads "Unknown" on the phone (never 0%).
    const reported = new Map(accounts.usage().map((u) => [u.accountId, u]));
    const accountsOut = profiles.listPublic().map((p) => {
      const u = reported.get(p.id);
      return {
        label: p.label, provider: p.provider,
        windows: (u?.windows ?? []).map((w) => ({ id: w.id, ...(w.percent !== undefined ? { percent: w.percent } : {}), ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}), ...(w.status !== undefined ? { status: w.status } : {}) })),
        ...(u ? { reportedAt: u.updatedAt } : {}),
      };
    });
    return { enabled: true, accounts: accountsOut };
  });
  server.handle('phone.attachment.put', (p) => phonePictures.put(p));
  server.handle('session.image', (p) => imagePreview({ storeDir: imageStore, message: (sid, mid) => sessions.messageOf(sid, mid), log }, p));
  server.handle('session.toolOutput', (p) => toolOutput((sid, mid) => sessions.messageOf(sid, mid), p));
  server.handle('phone.stepUp.start', (p) => phone.startStepUp(p.deviceId, p.action, p.target));
  server.handle('phone.forgetSelf', (p) => phone.forgetSelf(p.deviceId));
  server.handle('phone.alerts.get', (p) => phone.push.get(p.deviceId));
  server.handle('phone.alerts.set', (p) => phone.alertsChanged(phone.push.set(p.deviceId, p)));
  server.handle('phone.alerts.subscribe', (p) => phone.alertsChanged(phone.push.subscribe(p.deviceId, p.channel, p.subscription, p.origin)));
  server.handle('phone.alerts.unsubscribe', (p) => phone.alertsChanged(phone.push.unsubscribe(p.deviceId, p.channel)));
  server.handle('phone.alerts.test', async (p) => phone.alertsChanged(await phone.push.test(p.deviceId)));
  server.handle('phone.alerts.fcm.get', (p) => phone.push.fcmGet(p.deviceId));
  server.handle('phone.alerts.fcm.subscribe', (p) => phone.alertsChanged(phone.push.fcmSubscribe(p.deviceId, p.subscription)));
  server.handle('phone.alerts.fcm.unsubscribe', (p) => phone.alertsChanged(phone.push.fcmUnsubscribe(p.deviceId)));
  // IDX-169/170: folder pre-trust for the CLIs, Always-allow rules, macOS permission guide.
  const quietFiles = registerTrust(server, { projects, log, dataDir: paths.root, now, askFirst: () => settings.get().quietFilesAskFirst ?? QUIET_FILES.askFirstDefault, sharing: (id) => settings.get().intelFilesEnabled === true && settings.get().intelFiles?.[id] !== undefined, approvals: { setFocus: (w, f, s) => { approvals.setFocus(w, f, s); time.focus(w, f, s); chatFocus.set(w, { focused: f, sessionId: s }); }, entries: () => approvals.entries(), settings, answerBypassOffer: (sid, mid, accept) => sessions.answerBypassOffer(sid, mid, accept), bypassLog: () => bypassNotifier.entries() } });
  // IDX-736 Shared instructions: point the other CLIs at the person's own CLAUDE.md. status/preview write nothing; apply is one click per CLI.
  const sharedInstructions = new SharedInstructionsService({ home: homedir(), projects, quiet: quietFiles, now, log });
  server.handle('instructions.status', (p) => sharedInstructions.status(p));
  server.handle('instructions.preview', (p) => sharedInstructions.preview(p));
  server.handle('instructions.apply', (p) => sharedInstructions.apply(p));
  const toolbox = new ToolboxService({
    dataDir: paths.root, home: homedir(), projects, secrets, quiet: quietFiles, now, log,
    controlOn: () => labs.allows(CLI_BRIDGE.labId), identity: callerIdentity,
    sessions: { get: (id) => { try { const s = sessions.get(id); return { id: s.id, kind: s.kind, projectId: s.projectId }; } catch { return undefined; } } },
    cwdFor: (id) => { try { return sessions.cwdFor(sessions.get(id)); } catch { return undefined; } },
    // IDX-1477: a tb_run_with_secret command meets the person's own Bypass holds, exactly as a Bash command would.
    judgeCommand: (command, cwd) => { const v = approvals.bypassVerdict('Bash', { command }, cwd); return { held: v.held, reason: v.reason }; },
    memory: { save: (input) => { appMemory.save(input); } },
  });
  toolboxRef.current = toolbox;
  server.handle('toolbox.status', (p) => toolbox.status(p.chatId));
  server.handle('toolbox.scan', () => toolbox.scan());
  server.handle('toolbox.import', (p) => toolbox.import(p.keys));
  server.handle('toolbox.add', (p) => toolbox.add(p));
  server.handle('toolbox.set', (p) => toolbox.set(p));
  server.handle('toolbox.remove', (p) => toolbox.remove(p.id));
  server.handle('toolbox.probe', (p) => toolbox.probe(p.id));
  server.handle('toolbox.trust', (p) => toolbox.trust(p.id));
  server.handle('toolbox.trustImported', () => toolbox.trustImported());
  server.handle('toolbox.secretDecide', (p) => toolbox.secretDecide(p.id, p.decision));
  server.handle('toolbox.preview', (p) => toolbox.preview(p));
  server.handle('toolbox.apply', (p) => toolbox.apply(p));
  server.handle('toolbox.bridge', (p) => toolbox.bridge(p));
  // Ticket 831: the CLI server's one door. The Labs switch, the three switches and the allow-list are all checked inside CliBridge.
  const projectMemory = new ProjectMemory({ db, search: sessions.searchIndex(), embeddingsOn: () => labs.allows(PROJECT_MEMORY.labId) });
  const cliBridge = new CliBridge({
    db, now, log, allowed: () => labs.allows(CLI_BRIDGE.labId), labs: () => labs.get(), settings, projects, sessions, attention,
    spend: () => (usage.enabled() ? usage.spend() : null), version: HOST_VERSION, command: () => cliBridgeCommand({ dataDir: paths.root }),
    memory: projectMemory,
    running: (id) => work.runningOf(id),
    // A stop asked for by a chat is written as that chat's, not as the person's own.
    stopForAgent: { turn: (id, byChat) => sessions.interrupt(id, false, false, byChat), chat: (id, byChat) => sessions.release(id, { force: true, byChat }) },
    turnByPerson: (id) => sessions.turnByPerson(id), askPerson: (id, spec) => sessions.askPerson(id, spec), addRow: (id, m) => { sessions.addRow(id, m); },
    masterOn: () => labs.allows(MASTER_CHAT.labId),
    masterOf: (id) => { const r = master.restrictionFor(id); return r === null ? null : r.instructions === MASTER_CHAT.appMaster.instructions ? 'all' : 'project'; },
    // IDX-932: tools act through the same methods the app's windows call; "show on the Mac" goes to desktop main as an event.
    rpc: (method, params) => server.invoke(method, params), reveal: (p) => openChatAsk.ask(p), attachToBox: (p) => server.broadcast('ui.chatAttach', p), foldProjects: (p) => server.broadcast('ui.sidebarProjectsFold', p), recall,
    // IDX-1747: a chat changed a setting; every window shows one line with Undo (the plain settings.changed from settings.set came first).
    settingChangedBy: (p) => deps.broadcast('settings.changed', { ...p, settings: settings.get() }),
    // IDX-1271: verified callers, the audit, app-owned memory and the orchestration queue for lead agents.
    identity: callerIdentity, audit: new McpAudit(db, now), memoryItems: (keptMemory = memoryItems),
    orchestration: {
      on: () => labs.allows(ORCHESTRATION.labId, { count: 0 }),
      leadOn: (id) => orchestration.leadOn(id),
      delegate: (p) => orchestration.delegate(p), pickOrder: () => orchestration.pickOrder(), board: (id) => orchestration.board(id), collect: (id) => orchestration.collect(id), leadRead: (id) => orchestration.leadRead(id),
      stop: (id) => orchestration.stop(id), bringIn: (id, asUncommitted) => orchestration.bringIn(id, asUncommitted), note: (id, text, attach) => orchestration.note(id, text, attach, true),
      mainOf: (id) => orchestration.mainOf(id), isChild: (id) => orchestration.isChild(id),
    },
    machine: () => ({ load1: loadavg()[0] ?? 0, cores: cpus().length }),
    drive: (p) => browserDrive.ask(p),
    toolbox: (tool, args, chatId) => toolbox.handle(tool, args, chatId),
    events: eventFeed,
    incidents,
  });
  // IDX-1334: a scoped connection (an agent's tool server) is told to the bridge, which refuses the tools that approve, change settings or modes.
  server.handle('mcp.call', (p, client) => cliBridge.call(p.tool, p.args, p.caller, p.callerToken, { scoped: client.role !== undefined && client.role !== 'full' }));
  server.handle('mcp.memory.decide', (p) => {
    try { return cliBridge.memoryDecide(p.id, p.decision); } catch (err) { throw new RpcError(RpcErrorCode.NotFound, err instanceof Error ? err.message : String(err)); }
  });
  server.handle('mcp.state', () => cliBridge.state());
  server.handle('mcp.undo', async (p) => {
    try { return await cliBridge.undo(p.id); } catch (err) { throw new RpcError(RpcErrorCode.Conflict, err instanceof Error ? err.message : String(err)); }
  });
  const subsystemE = registerSubsystemE(subsystemEContextFrom({
    deps, server, profiles, accounts, projects, sessions, labs, settings, worktrees: copies, version: HOST_VERSION,
    // IDX-38: real CLIs → Gemini chats over ACP; the fake-driver/test host keeps terminal-only Gemini.
    ...(options.claudePreflight ? { geminiCli } : {}),
  }, {
    onPersonLine: (terminalId) => { sessions.terminalPerson(terminalId); },
    onTerminalOpened: (projectId) => { usage.recordEvent('terminal', 'terminal.open', { projectId }); },
    // IDX-1446: a Claude terminal is an agent like a chat: warn first at critical memory, then stop idle chat CLIs over the limit.
    onAgentTerminal: async (terminalId) => { await sessions.makeRoom(); lifecycle.agentStarting?.({ terminalId }); },
    ...options.subsystemE,
  }));
  terminalCount = () => subsystemE.terminals.count;
  terminalTabs = () => subsystemE.terminals.tabs();
  liveChatIds = () => sessions.liveIds();
  // IDX-77: Return to chat closes the terminal tab that holds the chat.
  sessions.setHandoffTerminals({
    close: (id) => subsystemE.terminals.close(id), has: (id) => subsystemE.terminals.has(id),
    // IDX-422: Continue after a restart resumes a restored tab and types the note.
    restoredPending: (id) => subsystemE.terminals.restoredPending(id), rerun: async (id) => { await subsystemE.terminals.rerun(id); },
    relaunch: (id) => subsystemE.terminals.rerun(id, true, true), // IDX-1652
    write: (id, d) => subsystemE.terminals.write(id, d), listen: (id, cb) => subsystemE.terminals.listen(id, cb),
    text: (id) => subsystemE.terminals.text(id), shellPid: (id) => subsystemE.terminals.shellPid(id), // ticket 1977
    runningCommands: (held) => subsystemE.terminals.runningCommands(held),
    acceptsPaste: (id) => subsystemE.terminals.acceptsPaste(id), quietMs: (id) => subsystemE.terminals.quietMs(id), lineOpen: (id) => subsystemE.terminals.lineOpen(id), writeAgent: (id, d) => subsystemE.terminals.writeAgent(id, d), // IDX-1662
    atShellPrompt: (id) => subsystemE.terminals.atShellPrompt(id), // ticket 1932
  } satisfies Required<HandoffTerminals>); // every member wired: a guard left out here is silently off
  // IDX-458: Grok chats over ACP, wherever a real CLI runs (the fake-driver host has no Grok).
  if (options.claudePreflight && drivers.grok === undefined) drivers.grok = (sessionId) => new GrokDriver(sessionId, { grokPath: () => grokCli.path(), baseEnv: { ...process.env }, clientVersion: HOST_VERSION, extraEnv: () => (settings.get().grokUseClaudeSetup === true ? {} : { ...GROK_CLI.leanEnv }) });
  for (const [kind, factory] of Object.entries(subsystemE.drivers) as Array<[keyof DriverRegistry, DriverRegistry[keyof DriverRegistry]]>) {
    if (factory && drivers[kind] === undefined) drivers[kind] = factory; // an explicitly passed driver wins
  }
  // IDX-459: Cursor chats over `cursor-agent acp`. Real CLIs only: the fake-driver/test host registers none unless a test passes one.
  // IDX-969 / IDX-998: Kimi chats over `kimi acp` on the shared ACP harness base. The account is always listed.
  if (options.claudePreflight && drivers.kimi === undefined) {
    drivers.kimi = (sessionId) => createKimiDriver(sessionId, { kimiPath: () => kimiCli.path(), cliVersion: () => kimiCli.version(), baseEnv: process.env, clientVersion: HOST_VERSION });
  }
  // IDX-1167: Codex chats over `codex app-server` (own driver; read-only sandbox, every write asks IDX). The account is always listed; signed out = no process.
  if (options.claudePreflight && drivers.codex === undefined) {
    drivers.codex = (sessionId) => new CodexDriver(sessionId, {
      codexPath: () => codexCli.path(), cliVersion: () => codexCli.version(), baseEnv: process.env, clientVersion: HOST_VERSION,
      signedIn: () => codexCli.signedIn(), log: (m) => log(`codex: ${m}`),
      gate: () => codexSafety.gate(), // IDX-1167: Accept edits and Bypass need the recorded live check; allow rules or MCP tools refuse every writing mode
    });
  }
  // IDX-970: OpenCode chats over `opencode acp` on the shared ACP harness base (offered only while Settings > OpenCode is on).
  if (options.claudePreflight && drivers.opencode === undefined) {
    drivers.opencode = (sessionId) => createOpenCodeDriver(sessionId, { opencodePath: () => opencodeCli.path(), cliVersion: () => opencodeCli.version(), baseEnv: process.env, clientVersion: HOST_VERSION });
  }
  if (options.claudePreflight && drivers.cursor === undefined) {
    drivers.cursor = (sessionId) => new CursorAcpDriver(sessionId, { cursorPath: () => cursorCli.path(), cursorVersion: () => cursorCli.version(), baseEnv: process.env, clientVersion: HOST_VERSION });
  }
  // IDX-971: DeepSeek Harness (preview) on the shared ACP base. Real CLIs only, like Cursor above.
  if (options.claudePreflight && drivers.dsh === undefined) {
    drivers.dsh = (sessionId) => createDshDriver(sessionId, { binaryPath: () => dshCli.path(), cliVersion: () => dshCli.version(), baseEnv: process.env, clientVersion: HOST_VERSION });
  }
  if (drivers.acp === undefined) {
    drivers.acp = (sessionId) => {
      const session = sessions.get(sessionId);
      const profile = profiles.get(session.profileId);
      const agentId = profile.config?.acpAgentId;
      if (!agentId) throw new Error(ACP_COPY.needsAgent);
      const agent = acpAgents.require(agentId);
      const command = process.arch !== 'arm64' && agent.altCommand ? agent.altCommand : agent.command;
      return createAddedAcpDriver(sessionId, { label: agent.name, args: agent.args, env: agent.env }, {
        binaryPath: async () => resolveAgentCommand(command),
        baseEnv: process.env,
        clientVersion: HOST_VERSION,
      });
    };
  }

  const context: HostContext = { deps, server, profiles, accounts, projects, windows, attention, sessions, settings, secrets, subsystemE, claudeCli, geminiCli, grokCli, metrics, usage, incidents, time, signals, errors, phone };
  try {
    await options.register?.(context);
    if (options.tokenFile) writeTokenFile(options.tokenFile, token, server.port);
    // IDX-1334: `token` carries the BRIDGE-only token, never the full one. An older build (a rollback) reads `token` as required: with it the
    // lock parses, the live pid is seen and the older host refuses to start a second host on this database (it used to treat a token-less
    // lock as no lock). An older desktop's ping with it is refused (scoped), so it never adopts this host either.
    writeLock(paths.lockfile, { pid: process.pid, port: server.port, token: bridgeToken, bridgeToken, version: HOST_VERSION, protocol: PROTOCOL_VERSION, startedAt: now(), address: bind, hostId, ...engineLockFields() });
    // IDX-700: past chat text is indexed once, in the background, in short chunks (a no-op when it is already done or switched off).
    sessions.searchIndex().startBackfill();
    costRepair.start(); // IDX-1519: stored cost figures, once, in short chunks (a no-op when every chat is done)
    outside.start(); // IDX-716: first background pass after OUTSIDE_CHATS.background.firstMs (never at startup itself)
    lastingUsage.start(); // IDX-1595: first file pass and archive pass after USAGE_LEDGER_STORE.work.firstMs (never at startup itself)
    recall.start(); // IDX-920: first pass after RECALL.schedule.firstMs, then only new bytes every few minutes
    // IDX-1601: the Activity page's corrected costs are worked out in the background, a chat at a time, so its first question is not the one that pays.
    setTimeout(() => { try { if (db.open) warmFixedEvents(db).catch((err: unknown) => { log('activity cost warm-up failed', err); }); } catch (err) { log('activity cost warm-up failed', err); } }, 20_000).unref();
  } catch (err) {
    unnameTimers?.(); loopWatch?.stop();
    toolbox.stop();
    await subsystemE.dispose();
    await server.close();
    db.close();
    releaseLock(paths.lockfile);
    throw err;
  }

  // IDX-624: listens only if the user turned it on (and only on 127.0.0.1 unless home Wi-Fi is on); a busy port shows in Settings.
  void phone.start();
  // IDX-158: a previous host that died hard left its process groups recorded; stop them before anything starts.
  phase('backups', () => { backups.start(); disk.start(); }, undefined);
  const childRegistry = new ChildRegistry({ path: join(paths.root, CHAT_PROCESSES.childrenFile), dataDir: paths.root, log: (m) => log(m) });
  const reapedGroups = childRegistry.start().catch((err: unknown) => { log('child reap failed', err); return []; });
  phase('resource budget', () => { budget.start(envNumber(CHAT_PROCESSES.envCheckIntervalMs)); }, undefined);
  // IDX-192: the v0.1.17/18 blank-chat leftovers are archived once (with the usual notice); after that only if the person opts in.
  const emptyOnce = settings.firstTime('empty-chats-v1');
  void sessions.archiveEmptyChats(undefined, { once: emptyOnce }).then((ids) => { if (ids.length > 0) log(`archived ${ids.length} empty chat(s) (never got a message)`); }, () => undefined); // ticket 176
  phase('chat lifecycle', () => { sessions.startLifecycle(envNumber(CHAT_PROCESSES.envCheckIntervalMs) ?? CHAT_PROCESSES.checkIntervalMs); }, undefined);
  phase('working watchdog', () => { sessions.startWorkingWatchdog(); }, undefined); // IDX-561
  phase('orchestration', () => { orchestration.start_(); }, undefined); // IDX-729: starts queued children that fit, notices Stuck
  phase('schedules', () => { schedules.start(); }, undefined);
  admission.add(() => orchestration.runningChildren(ORCHESTRATION.machineMax).map((c) => c.sessionId));
  admission.add(() => compare.runningAgents());
  admission.add(() => schedules.runningAgents());
  admission.add(() => limitResume.running());
  resumeRoom = roomFor;
  // Room can open with nothing of the queue's own finishing (the person's chat ends a turn, memory frees): look again now and then.
  // (The worker queue has its own timer and schedules their own tick.)
  const roomCheck = setInterval(() => { void compare.pump().catch((err: unknown) => log('try queue failed', err)); }, CHAT_PROCESSES.budget.refreshMs);
  roomCheck.unref?.();
  phase('work list', () => { work.start(); }, undefined); // IDX-1587: seeds what is already true (no update for it), then looks again for Stuck on a timer
  phase('snooze', () => { snooze.start(); }, undefined); // IDX-698: wakes every snooze whose time passed while closed, then checks on a timer
  phase('chat agents', () => { chatAgents.start(); }, undefined); // IDX-1399: programs the chats started on their own, one capped scan per poll
  // IDX-897: the reset time from the account's own usage report when a CLI's limit failure gave none (a rejected window, latest reset).
  resetForResume = (profileId) => {
    const t = now();
    const ends = (accounts.usage().find((u) => u.accountId === profileId)?.windows ?? [])
      .filter((w) => w.status === 'rejected' && w.covered !== true && w.id !== 'overage' && w.resetsAt !== undefined && w.resetsAt > t).map((w) => w.resetsAt!);
    return ends.length > 0 ? Math.max(...ends) : undefined;
  };
  // ticket 1878: a chat that continues at its reset then sends what was waiting when the limit hit.
  sendForResume = async (sessionId, text) => { await sessions.sendAgain(sessionId, text); await sessions.resumeLimitPaused(sessionId); };
  repaintPaused = () => { sessions.repaintPaused(); };
  phase('limit resume', () => { limitResume.start(); }, undefined);
  phase('agent updates', () => { agentUpdates?.start(); }, undefined);
  void sessions.refreshModelsIfStale();
  // IDX-98: every account's model + mode lists warm in the background, so a new chat's menus are ready before a send.
  void accounts.warm().catch((err: unknown) => { log('account model warm-up failed', err); });
  // Ticket 1389: the lists the picker shows are kept fresh here, on a schedule, never when a menu opens.
  setInterval(() => { void accounts.warm().catch((err: unknown) => { log('account model refresh failed', err); }); }, ACCOUNTS.usage.modelsTtlMs / 2).unref();
  void agentsHere?.refresh().catch(() => undefined); // ticket 1384: in the background; never before the window
  // Ticket 1382: this start counts toward the crash-loop check (more than 3 starts in 10 minutes: nothing carries on by itself).
  phase('restart ledger', () => { sessions.restart.noteLaunch(); }, undefined);
  const orphans = phase('settle orphans', () => sessions.settleOrphans(), [] as string[]);
  if (orphans.length > 0) { log(`settled ${orphans.length} session(s) left working by the previous host`); signals.error('host-restart'); }
  // ticket 1933: the first clean-up waits until a preview left running is watched again, or its copy would look unused.
  void sessions.jobsSettled().then(() => { if (db.open) copies?.startSweep(); }).catch((e: unknown) => { log('copy sweep not started', e); });
  signals.start();
  // IDX-1866: once, rows copied by older forks that still say Running are settled, well after start.
  setTimeout(() => { try { if (db.open) sessions.settleOldCopiedRuns(); } catch (err) { log('settling copied rows failed', err); } }, TASK_ENDS.copiedSettleDelayMs).unref();
  setTimeout(() => { if (db.open) sessions.sweepOldTasks(); }, TASK_ENDS.sweepDelayMs).unref();
  const eagerCount = options.eagerResume ?? EAGER_RESUME_COUNT;
  // Polish A: CLIs a hard-killed previous host left running are stopped before any chat resumes (one CLI per chat).
  const providerIds = new Set(sessions.list({ includeArchived: true }).flatMap((s) => (s.providerSessionId ? [s.providerSessionId] : [])));
  const reaped = Promise.all([reapedGroups, reapOrphans(providerIds, { log: (m) => log(m) })]);
  // IDX-157: only the chats on screen start at launch (at most the live cap); every other chat starts on its first send.
  const onScreen = phase('visible chats', () => visibleSessionIds(windows.list(), views.list()).slice(0, lifecycle.maxLive()), [] as string[]);
  const eagerResume: Promise<void> = options.eagerResume === 0
    ? reaped.then(() => undefined)
    : reaped.then(() => sessions.resumeRecent(eagerCount, undefined, onScreen)).then(() => undefined, (err: unknown) => { log('eager resume failed', err); });

  // IDX-422 / ticket 1382: chats that were WORKING when the app closed carry on (on unless turned off), the chats on screen first.
  void eagerResume.then(() => sessions.restart.autoContinue({ first: onScreen })).then(
    (ids) => { if (ids.length > 0) log(`auto-continued ${ids.length} chat(s) interrupted by the restart`); },
    (err: unknown) => { log('auto-continue after restart failed', err); })
    .then(() => { if (db.open) orchestration.ready(); }); // ticket 1916: only now is a worker that did not resume ended

  let closed = false;
  return {
    port: server.port,
    token,
    url: hostUrl(server.port, token, bind),
    paths,
    context,
    eagerResume,
    busy() {
      const out: string[] = [];
      try {
        const all = sessions.list({ includeArchived: true });
        const working = all.filter((x) => x.status === 'working').length;
        const waiting = all.filter((x) => x.status === 'needs_you').length;
        if (working > 0) out.push(`${working} chat turn(s) running (workers and try lanes included)`);
        if (waiting > 0) out.push(`${waiting} approval(s) or question(s) waiting`);
      } catch (err) { out.push('chat state unknown'); log('busy check: chats', err); }
      try {
        const open = (db.prepare('SELECT COUNT(*) AS n FROM work_schedule_runs WHERE finished_at IS NULL').get() as { n: number }).n;
        if (open > 0) out.push(`${open} scheduled run(s) open`);
      } catch (err) { log('busy check: schedules', err); }
      // IDX-1838: an engine the app may leave running also stays for the jobs and helpers inside its agents (they end with it).
      const inside = engineMayStay() ? sessions.jobs.endingWithAgent() : 0;
      if (inside > 0) out.push(`${inside} background job(s) or helper(s)`);
      const phones = phone.liveConnections();
      if (phones > 0) out.push(`${phones} phone connection(s)`);
      return out;
    },
    oldDesktopKnocked: () => oldDesktopKnocked,
    async close() {
      if (closed) return;
      closed = true;
      try {
        // Ticket 1955: phones go first. Stopping the chats below settles what was waiting, and a phone that heard that kept it as the last
        // state ("Working" on a chat that needs you). Cut off here, it keeps what was true and says since when.
        await phone.close();
        keepAwake.stop();
        smokeScheduler.stop();
        usageMonitor.stop();
        lastingUsage.stop();
        terminalUsage.close();
        supervisor.stop();
        runWatch.stop();
        costRepair.stop();
        hideStored?.stop();
        chatAgents.dispose();
        finishNotices.dispose();
        projectCards.dispose();
        foundFolders.dispose();
        memory.dispose();
        // A chat still starting must not hold quit open. The resume keeps going; the database closes on the deadline.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, CHAT_PROCESSES.eagerCloseWaitMs);
          timer.unref?.();
          void eagerResume.then(() => { clearTimeout(timer); resolve(); }, () => { clearTimeout(timer); resolve(); });
        });
        // IDX-158: chats stop cleanly while there is time; then every group still running (terminals, stragglers) ends.
        await Promise.race([sessions.stopAll(), new Promise((r) => { setTimeout(r, CHAT_PROCESSES.quitStopWaitMs).unref?.(); })]);
        snooze.stop();
        work.stop();
        limitResume.stop();
        agentUpdates?.stop();
        copies?.stopSweep();
        orchestration.stop_();
        outside.stop();
        unnameTimers?.(); loopWatch?.stop();
        macActivity.stop();
        recall.stop();
        toolbox.stop();
        time.close();
        eventFeed.stop();
        macPresence.stop();
        await subsystemE.dispose();
        await children.killAll(CHAT_PROCESSES.quitKillGraceMs);
        childRegistry.stop();
        clearInterval(roomCheck);
        budget.stop();
        await server.close();
        disk.stop();
        await backups.stop();
        sessions.searchIndex().stop();
      } finally {
        // Always, even when a step above throws or a chat never finishes starting.
        try { db.close(); } catch (err) { log('database close failed', err); }
        recordCleanState(paths.root, migrations.length, now(), { stop: true });
        releaseLock(paths.lockfile);
      }
    },
  };
}

/** IDX-157: a positive integer from the env (test-only overrides of the lifecycle timings), else undefined. */
function envNumber(name: string): number | undefined {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined;
}

/**
 * IDX-164: the limits come from the machine's real memory (ResourceBudget, refreshed every few seconds); the idle stop is
 * the user's explicit Settings ▸ Diagnostics choice when there is one, else Automatic (follows free memory). Env overrides
 * (tests) win over both.
 */
function chatLifecycle(settings: SettingsService, budget: ResourceBudget, agentTerminals: () => number = () => 0, agentStarting?: (not: { sessionId?: string; terminalId?: string }) => void): ChatLifecycleSettings {
  const chosen = (): number | undefined => {
    const m = settings.get().chatIdleStopMinutes;
    return m === undefined || m === CHAT_PROCESSES.idleStopAutomatic ? undefined : m;
  };
  return {
    idleStopMs: () => envNumber(CHAT_PROCESSES.envIdleStopMs) ?? (chosen() ?? budget.current().idleAutoMinutes) * UNITS.minuteMs,
    // IDX-1446: the Claude terminal tabs open now take their share of the limit (live count, not the last sample).
    maxLive: () => envNumber(CHAT_PROCESSES.envMaxLive) ?? chatSlots(budget.current().maxLive, agentTerminals()),
    view: () => {
      const b = budget.current();
      const tabs = agentTerminals();
      // IDX-1446: Diagnostics shows the chat places left after the terminals, so the memory figure is for those places too.
      return { automatic: chosen() === undefined, pressure: b.pressure, totalBytes: b.totalBytes, availableBytes: b.availableBytes, perChatBytes: b.perChatBytes, maxBytes: chatSlots(b.maxLive, tabs) * b.perChatBytes, agentTerminals: tabs };
    },
    ...(agentStarting ? { agentStarting } : {}),
  };
}

/** Paths already named in a turn: a tool's file_path or path, and files the turn changed. */
function briefTurns(messages: readonly Message[]): BriefTurn[] {
  return messages.map((m) => {
    const paths: string[] = [];
    let text = '';
    for (const p of m.parts) {
      if (p.type === 'text') text += (text ? '\n' : '') + p.text;
      if (p.type === 'files_changed') for (const f of p.files) paths.push(f.path);
      if (p.type === 'tool_use' && p.input && typeof p.input === 'object') {
        const input = p.input as Record<string, unknown>;
        if (typeof input.file_path === 'string') paths.push(input.file_path);
        if (typeof input.path === 'string') paths.push(input.path);
      }
    }
    return { role: m.role, text, ...(paths.length > 0 ? { paths } : {}) };
  });
}

/** The real path of an absolute path; a path that does not exist yet resolves through its nearest existing folder. */
function realOrSelf(p: string): string {
  let cur = p;
  const rest: string[] = [];
  for (let i = 0; i < APPROVALS.maxPathDepth; i++) {
    try { return [realpathSync(cur), ...rest.reverse()].join('/').replace('//', '/'); } catch { /* go up */ }
    const slash = cur.lastIndexOf('/');
    if (slash <= 0) return p;
    rest.push(cur.slice(slash + 1));
    cur = cur.slice(0, slash);
  }
  return p;
}
