/**
 * IDX-932: the CLI server as a control surface. Words, limits, permission groups and the settings catalogue live here; the tools themselves
 * (names, input schemas, help) are in `control-tools.ts`. Its own file so other work on config.ts does not collide with it.
 * Browser-safe: no node built-ins.
 */
import { BYPASS_HELD } from './config-bypass.js';
import { QUICK_ENTRY } from './config-quick-entry.js';
import { LEAD } from './config-lead.js';
import { CHAT_PROCESSES, KEEP_AWAKE, type ChatActionId, PHONE_ACCESS, PRODUCT_NAME, QUIET_FILES, SANDBOX_CLEANUP_DEFAULT_DAYS, SMART_TITLES } from './config.js';

/**
 * Who may do what. Each group is one switch in Settings > Tools and memory (a host setting); the Labs switch for the whole server sits above them.
 * `read` and `chatText` decide what a CLI may see, `settings` and `chats` what it may change, `dangerous` what could cost money, leak work or
 * act for the person. A group never turns another on. Nothing here ever asks the person: a switch that is off is a plain refusal that names it.
 */
export const CONTROL_GROUPS = {
  read: { setting: 'mcpReadTools', default: true, label: 'Read', help: `Status, settings, projects, chats (no titles), jobs, approvals waiting, alerts and accounts (never keys).` },
  chatText: { setting: 'mcpReadChats', default: true, label: 'Chat titles and text', help: 'Adds chat titles, the last answer and what an approval asks for to what an agent reads.' },
  settings: { setting: 'mcpWriteSettings', default: true, label: 'Change settings', help: 'A chat may change, reset and undo ordinary settings (layout, display, chat view, limits). Every change shows in the window with Undo. Approvals, trust, tracking, needs-you alerts, program paths and rules stay yours.' },
  chats: { setting: 'mcpControlChats', default: true, label: 'Run chats', help: 'Start, message, stop, rename and archive chats, change their model or mode, stop jobs. Never deletes a chat.' },
  dangerous: { setting: 'mcpDangerous', default: false, label: 'Act for me', help: 'Answer approvals and questions, use Run without asking, and change approval, trust and program-path settings.' },
  // IDX-1271: suggestions only; nothing is remembered until the person keeps it, so it can ship on.
  memory: { setting: 'mcpProposeMemory', default: true, label: 'Suggest memories', help: 'An agent may suggest something for the app to remember. Nothing is kept until you keep it below.' },
  // A lead chat may hand tasks to worker chats through the orchestration queue (its caps, quota check and mode ceiling). On when unset.
  orchestrate: { setting: 'mcpOrchestrate', default: true, label: 'Let a lead agent start workers', help: 'A chat inside the app may start worker chats on any agent, message and stop its own workers. Workers never get more permission than the lead, and their requests still come to you.' },
} as const;
export type ControlGroup = keyof typeof CONTROL_GROUPS;
export const CONTROL_GROUP_IDS = Object.keys(CONTROL_GROUPS) as ControlGroup[];

/** The chat a CLI server runs for, when the app started that CLI and set it (sent as `caller`; a claim used for the log and the "not on itself" rule). */
export const ENV_CONTROL_CALLER = 'IDX_CHAT_ID';
/** IDX-1271: the proof that goes with it. The app sets both when it starts an agent program; a chat id without a matching token is an unknown caller. */
export const ENV_CONTROL_TOKEN = 'IDX_CHAT_TOKEN';

/**
 * IDX-1127: a chat can search and read its own project's chats and text files.
 * Keyword search over the existing chat full-text index, plus a live file scan. On by default.
 * Vectors ship on (a local hash). A stored off stays off.
 */
export const PROJECT_MEMORY = {
  setting: 'projectMemory',
  labId: 'chats.memory-vectors',
  defaultOn: true,
  queryMaxChars: 400,
  listDefault: 20,
  listMax: 50,
  readMaxChars: 8_000,
  readTurns: 40,
  snippetChars: 240,
  fileMaxBytes: 200_000,
  fileMaxCount: 400,
  dirMaxCount: 80,
  probeBytes: 512,
  embedDims: 64,
  hashPrime: 33,
  /** Blend when the Labs vector switch is on: keyword order still leads. */
  keywordWeight: 0.7,
  vectorWeight: 0.3,
  skipDirs: ['.git', 'node_modules', 'dist', 'out'] as readonly string[],
  binaryExt: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.woff', '.woff2', '.mp4', '.mp3', '.wasm', '.dylib'] as readonly string[],
  copy: {
    label: 'Project memory for agents',
    help: 'A chat can search and read this project’s chats and text files. Read-only, and it stays on this Mac.',
    off: 'Project memory is off in Settings > Tools and memory.',
    noCaller: 'This tool only runs inside a chat, so it stays in that chat’s project.',
    otherProject: 'That chat is in another project. If the person pastes its reference (Copy chat reference) or id into a message in this chat, you can read it.',
    noProject: 'This chat has no project folder to read.',
    notWired: 'Project memory is not available in this app build.',
  },
} as const;

/** Error codes every tool may return (the `code` of a refusal). Stable words an agent can branch on. */
export const CONTROL_ERROR_CODES = ['off', 'switch_off', 'not_allowed', 'bad_input', 'not_found', 'conflict', 'rate_limited', 'too_big', 'needs_person', 'not_running', 'not_verified', 'failed'] as const;
export type ControlErrorCode = (typeof CONTROL_ERROR_CODES)[number];

export const CONTROL_LIMITS = {
  /** Calls per rolling minute, per group of the tool (a busy agent loop is slowed, never the app). */
  perMinute: { read: 240, chatText: 240, settings: 30, chats: 30, dangerous: 20, memory: 20, orchestrate: 30 } as Readonly<Record<ControlGroup, number>>,
  /** Messages sent and chats started per rolling minute, across every caller (a runaway loop cannot start fifty chats). */
  sendsPerMinute: 12,
  createsPerMinute: 6,
  /** A message a CLI sends. */
  textMaxChars: 20_000,
  titleMaxChars: 200,
  /** Rows in one list answer; `limit` is clamped to this. */
  listMax: 200,
  listDefault: 50,
  /** A whole answer, as JSON. Bigger is refused with `too_big` and a hint to ask for less. */
  answerMaxBytes: 128_000,
  /** One setting value, as JSON. */
  valueMaxBytes: 32_000,
  /** The last-answer text in a chat status. */
  answerTextChars: 4_000,
  /** What an approval asks for (command, path), per field. */
  approvalFieldChars: 600,
  /** Repeat a change with the same key within this time and the first answer comes back (nothing runs twice). */
  idempotencyMs: 10 * 60 * 1000,
  idempotencyMax: 500,
  idempotencyKeyChars: 128,
  /** Rows kept in the change log (Settings > Tools and memory > Recent changes). */
  auditMax: 200,
  /** idx_chat_wait: longest and default wait, and how often it looks. */
  waitMaxSec: 120,
  waitDefaultSec: 30,
  waitPollMs: 1_000,
  /** An id echoed back in an error; app error text; a chat's last error; a value in a change sentence. */
  echoIdChars: 64,
  errorChars: 600,
  lastErrorChars: 400,
  shownValueChars: 40,
  /** Questions and options listed per question in an approval. */
  questionsMax: 10,
  optionsMax: 10,
  /** The chat a CLI says it is speaking from. */
  callerChars: 64,
  /** IDX-1271: the token that proves it (hex). */
  tokenChars: 64,
  /** IDX-1271: worker starts per rolling minute for one lead (on top of createsPerMinute for everyone). */
  workerStartsPerMinute: 4,
  /** IDX-1271: memory proposals per rolling hour for one caller, and their sizes. */
  proposalsPerHour: 10,
  memoryTextChars: 1_000,
  memoryWhyChars: 300,
  memoryExpiryMaxDays: 365,
  /** IDX-1271: rows kept in the audit table; reads are logged once per tool and caller per window (busy loops would flood it). */
  auditKeep: 5_000,
  auditShown: 100,
  auditReadSampleMs: 60 * 1000,
  /** IDX-1271: idx_swarm reads this many newest rows of each working chat to say what it is doing. */
  swarmScanRows: 12,
  swarmLineChars: 160,
  /** Phase 2: idx_worker_review steps per page, text per step, files listed; idx_brief size (characters, about 4 per token). */
  reviewStepsDefault: 20,
  reviewStepsMax: 80,
  reviewScanRows: 200,
  reviewStepChars: 240,
  reviewFilesMax: 50,
  briefMinChars: 1_000,
  briefDefaultChars: 6_000,
  briefMaxChars: 24_000,
  /** IDX-1271: bytes of the identity secret; lessons quoted by idx_memory_search; suggestions listed in Settings; load shown to one decimal. */
  secretBytes: 32,
  memoryLessonsMax: 10,
  memoryPendingShown: 50,
  loadDecimals: 10,
  hourMs: 60 * 60 * 1000,
  dayMs: 24 * 60 * 60 * 1000,
} as const;

/**
 * Phase 2: the idx read tool an agent's approval request is about, whatever naming the agent uses, or null. Seen 21 Nov: Claude and Kimi
 * `mcp__idx__x`, Cursor `idx-x:` (its title is `idx-x: x`); Gemini `mcp_idx_x` and Grok `idx__x` per their docs.
 */
export function idxReadToolOf(tool: string, server: string, readTools: readonly string[]): string | null {
  const t = tool.trim().replace(/:$/, '');
  for (const pre of [`mcp__${server}__`, `mcp_${server}_`, `${server}__`, `${server}-`]) {
    if (t.startsWith(pre)) { const name = t.slice(pre.length); return readTools.includes(name) ? name : null; }
  }
  return null;
}

/** IDX-1271: permission modes from strictest to most permissive. A mode an agent asks for is clamped to the strictest of its limits. */
export const MODE_STRICTNESS = ['plan', 'ask', 'accept-edits', 'auto', 'dont-ask', 'bypass'] as const;
export type ModeId = (typeof MODE_STRICTNESS)[number];
/** The stricter of two modes (unknown modes count as `ask`). */
export function stricterMode(a: string, b: string): ModeId {
  const r = (m: string): number => { const i = (MODE_STRICTNESS as readonly string[]).indexOf(m); return i < 0 ? 1 : i; };
  return MODE_STRICTNESS[Math.min(r(a), r(b))]!;
}

/** IDX-1271: words for the orchestration tools, the audit list and memory proposals. */
export const ORCH_MCP = {
  startTool: 'idx_worker_start',
  /**
   * Agents handed the app's own server when a chat starts (Claude through its SDK, the rest in ACP `session/new`). Not Codex
   * (attaching the server makes Codex refuse its write modes) and not Antigravity (it runs in its own window).
   */
  serverAgents: ['claude', 'gemini', 'cursor', 'kimi', 'opencode', 'dsh', 'grok'] as readonly string[],
  /** Phase 2: a worker only on an agent whose approvals the app controls (config-approval-control.ts). */
  uncontrolledCaution: 'This agent may run commands without asking.',
  notControlled: (agent: string, state: string) => state === 'not_controlled'
    ? `Workers cannot run on ${agent}: it runs commands without the app's approval card.`
    : `Workers cannot run on ${agent} yet: the app has not checked that its commands come to the person for approval. Pick another agent.`,
  notVerified: 'This tool works only from a chat the app started (its id and token come from the app). Run it from a chat in the app.',
  notYourWorker: 'That worker belongs to another lead chat.',
  giveOne: 'Give chatId or workerId.',
  otherProject: 'That chat is in another project.',
  briefCut: 'Cut to fit maxChars: ask for more with a bigger maxChars or fetch detail by id.',
  workerCannotLead: 'A worker chat cannot start workers of its own.',
  /** ticket 1916: workers over "Workers at once" wait in the queue; this many may wait per lead, so a runaway lead stops here. */
  queuedWorkersPerLead: 16,
  tooManyWorkers: (n: number) => `This chat already has ${n} workers waiting for a slot. Wait for one to start, or reuse one: send it a note with idx_worker_note.`,
  ownApproval: 'A lead cannot answer requests of its own workers. They come to the person.',
  orchestrationOff: 'Orchestration is off in Labs. Ask the person to turn it on.',
  quotaAsk: (msg: string) => `${msg} The person decides this in the app.`,
  memorySecret: 'Not saved: the text looks like it holds a key or password.',
  memoryProposed: 'Saved as a suggestion. The person keeps or dismisses it in Settings > Tools and memory.',
  auditTitle: 'Agent activity',
  auditNone: 'No agent calls yet.',
  auditHelp: 'Every call an agent made to the app, newest first. Reads are listed once a minute per tool.',
  auditUnverified: 'Unknown caller',
  auditShownFirst: 12,
  callerTitleChars: 60,
  auditShowAll: (n: number) => `Show all ${n}`,
  auditShowFewer: 'Show fewer',
  auditTimes: (n: number) => `${n} times`,
  /** What a refusal or failure code means, in the person's words (ok shows nothing). */
  outcome: {
    off: 'Refused: agent connection off', switch_off: 'Refused: switch off', not_allowed: 'Refused', not_verified: 'Refused: unknown caller',
    bad_input: 'Wrong input', not_found: 'Not found', conflict: 'Already changed', rate_limited: 'Slowed down', too_big: 'Answer too big',
    needs_person: 'Waiting for you', not_running: 'App not running', failed: 'Failed',
  } as Record<string, string>,
  memoryTitle: 'Memory waiting for you',
  memoryNone: 'No suggestions.',
  memoryHelp: 'What agents asked the app to remember. Nothing is used until you keep it.',
  suggestedBy: 'from',
  memoryKeep: 'Keep', memoryDismiss: 'Dismiss', memoryKept: 'Kept', memoryDismissed: 'Dismissed',
  scope: { user: 'For you', project: 'For this project' } as Record<string, string>,
  activity: {
    approve: 'waiting for you to approve', answer: 'waiting for your answer', error: 'stopped with an error', limit: 'waiting for a usage limit to reset',
    queued: 'waiting for a free worker slot', idle: 'idle', writing: 'writing an answer', thinking: 'thinking', command: 'running a command',
    editing: 'editing files', reading: 'reading files', searching: 'searching', web: 'looking something up on the web', agent: 'running a helper agent', tool: 'using a tool',
  },
} as const;

/** One state per chat, the same four words everywhere (phone, sidebar filter, tools): needs you > working > stopped (ended with an error) > idle. */
export type ControlChatState = 'needs_you' | 'working' | 'stopped' | 'idle';
export function controlChatState(status: string, waiting: boolean, running = 0): ControlChatState {
  if (waiting || status === 'needs_you') return 'needs_you';
  // IDX-1587: `running` = helpers, Workers and background jobs that are verifiably alive now. Leftovers and stale records are never counted in it.
  if (status === 'working' || ((status === 'idle' || status === 'done') && running > 0)) return 'working';
  if (status === 'error') return 'stopped';
  return 'idle';
}

/** IDX-1587: what runs inside one chat. `live` counts toward Working; `leftover` (a record nothing confirms) and `stale` (old, no process) never do. */
export interface ChatRunning { helpers: number; jobs: number; leftover?: number | undefined; stale?: number | undefined }
export interface ChatRunningFull { helpers: number; jobs: number; leftover: number; stale: number }
export const NO_RUNNING: ChatRunningFull = { helpers: 0, jobs: 0, leftover: 0, stale: 0 };
/** A count with every field present (a test or an older wiring may leave the leftover and stale counts out). */
export const fullRunning = (b: ChatRunning): ChatRunningFull => ({ helpers: b.helpers, jobs: b.jobs, leftover: b.leftover ?? 0, stale: b.stale ?? 0 });

/**
 * Every host setting, and what a CLI may do with it. `change` = the settings switch (a chat inside the app may change it; IDX-1747);
 * `person` = only the person: a chat's tool server (a scoped caller) is always refused with `PERSON_ONLY.why[row.why]`, and the app's own
 * full-token helpers need the settings switch AND "Act for me"; `dangerous` = the settings switch AND "Act for me", never a scoped caller;
 * `hidden` = never listed, read or written by a CLI (the CLI server's own switches, bookkeeping and records). A setting added to the schema
 * without a row here fails `control-catalogue.test.ts`, so nothing new becomes reachable by accident; a `person` row must name its reason.
 * `default` is what the app uses when the setting was never set (`null` = the built-in behaviour described in `help`).
 */
export type SettingAccess = 'change' | 'person' | 'dangerous' | 'hidden';
/** IDX-1747: why a setting is the person's alone. Each reason is one plain line a refused chat reads. */
export const PERSON_ONLY = {
  why: {
    safety: 'it decides what agents may do without asking (approvals, trust, Run without asking)',
    programs: 'it decides which program runs as an agent',
    email: 'it holds an email key or sender, so it could send mail in your name',
    rules: 'it is text or a switch that reaches every chat',
    tracking: 'it decides what this Mac records, and only you switch recording off',
    alerts: 'it decides how you hear that a chat needs you',
    access: 'it widens what agents can reach',
    spend: 'it decides when spending is flagged or stopped',
    outbound: 'it sends something off this Mac (an address or chat text)',
  },
  /** The refusal an agent reads. */
  refused: (key: string, why: string): string => `"${key}" was not changed: only the person can change it, in the app, because ${why}.`,
  /** idx_settings_list / idx_settings_get: the access word for a person-only row. */
  access: 'only the person, in the app',
} as const;
export type PersonWhy = keyof typeof PERSON_ONLY.why;
export interface SettingRow { access: SettingAccess; help: string; default: unknown; why?: PersonWhy }
export const CONTROL_SETTINGS: Readonly<Record<string, SettingRow>> = {
  sandboxCleanupDays: { access: 'change', default: SANDBOX_CLEANUP_DEFAULT_DAYS, help: 'Archive scratch folders idle this many days when the app starts. 0 = never.' },
  claudePath: { access: 'person', why: 'programs', default: '', help: 'The claude program to run. Empty = find it automatically.' },
  geminiPath: { access: 'person', why: 'programs', default: '', help: 'The gemini program to run. Empty = find it automatically.' },
  grokPath: { access: 'person', why: 'programs', default: '', help: 'The grok program to run. Empty = find it automatically.' },
  codexPath: { access: 'person', why: 'programs', default: '', help: 'The codex program to run. Empty = find it automatically.' },
  codexEnabled: { access: 'hidden', default: false, help: '' },
  kimiPath: { access: 'person', why: 'programs', default: '', help: 'The kimi program to run. Empty = find it automatically.' },
  kimiEnabled: { access: 'hidden', default: true, help: '' },
  agentsOff: { access: 'change', default: [], help: 'Agents switched off: never looked for, never offered, never run. Their chats stay readable.' },
  agentsOffMigrated: { access: 'hidden', default: false, help: '' },
  cursorPath: { access: 'person', why: 'programs', default: '', help: 'The cursor-agent program to run. Empty = find it automatically.' },
  opencodePath: { access: 'person', why: 'programs', default: '', help: 'The opencode program to run. Empty = find it automatically.' },
  opencodeEnabled: { access: 'change', default: true, help: 'Offer OpenCode as an agent in the agent picker.' },
  dshPath: { access: 'person', why: 'programs', default: '', help: 'The dsh program (DeepSeek Harness, preview) to run. Empty = find it automatically.' },
  dshEnabled: { access: 'change', default: false, help: 'Offer DeepSeek Harness (preview) as an agent for new chats. Needs a DeepSeek API key that you add yourself.' },
  mcpReadTools: { access: 'hidden', default: CONTROL_GROUPS.read.default, help: '' },
  mcpWriteSettings: { access: 'hidden', default: CONTROL_GROUPS.settings.default, help: '' },
  mcpReadChats: { access: 'hidden', default: CONTROL_GROUPS.chatText.default, help: '' },
  mcpControlChats: { access: 'hidden', default: CONTROL_GROUPS.chats.default, help: '' },
  mcpDangerous: { access: 'hidden', default: CONTROL_GROUPS.dangerous.default, help: '' },
  mcpProposeMemory: { access: 'hidden', default: CONTROL_GROUPS.memory.default, help: '' },
  mcpOrchestrate: { access: 'hidden', default: CONTROL_GROUPS.orchestrate.default, help: '' },
  /** How many workers one chat runs at once. Hidden from agents so a chat cannot raise its own cap. */
  workersAtOnce: { access: 'hidden', default: LEAD.capDefault, help: '' },
  tellLeadAboutWorkers: { access: 'person', why: 'spend', default: true, help: 'Send an idle lead chat one message when its workers finish, fail or ask. Uses tokens.' },
  // IDX-920: Past chats. A CLI never turns its own access to past chats on or off.
  recallIndex: { access: 'hidden', default: true, help: '' },
  recallTools: { access: 'hidden', default: true, help: '' },
  projectMemory: { access: 'person', why: 'access', default: PROJECT_MEMORY.defaultOn, help: PROJECT_MEMORY.copy.help },
  smartTitlesModel: { access: 'change', default: null, help: SMART_TITLES.copy.modelHelp },
  smartTitlesOffer: { access: 'hidden', default: null, help: '' },
  smartTitles: { access: 'change', default: SMART_TITLES.defaultEngine, help: SMART_TITLES.copy.settingsHelp },
  grokUseClaudeSetup: { access: 'person', why: 'access', default: false, help: 'Grok chats also load your Claude Code MCP servers, skills and hooks.' },
  readAgyUsage: { access: 'person', why: 'tracking', default: true, help: 'Read Antigravity plan usage.' },
  showLocalModels: { access: 'change', default: true, help: 'When Ollama is running on this Mac, list its installed models in the model picker.' },
  readGrokUsage: { access: 'person', why: 'tracking', default: true, help: 'Read Grok plan usage from its saved sign-in.' },
  readCursorUsage: { access: 'person', why: 'tracking', default: true, help: 'Read Cursor plan usage from its saved sign-in.' },
  readKimiUsage: { access: 'person', why: 'tracking', default: true, help: 'Read Kimi plan usage, or the API key balance, from what kimi saved.' },
  phoneAccessDefault: { access: 'person', why: 'access', default: PHONE_ACCESS.defaultChoice, help: 'Whether new chats can be reached from the phone.' },
  chatIdleStopMinutes: { access: 'change', default: CHAT_PROCESSES.idleStopAutomatic, help: 'A chat\'s agent stops after this many idle minutes. 0 = never, -1 = automatic.' },
  approvalTimeoutSec: { access: 'person', why: 'safety', default: null, help: 'Seconds before a safe request is allowed for you (0 = never).' },
  approvalCautionWhenAway: { access: 'person', why: 'safety', default: false, help: 'Also allow caution requests on timeout while no window is in front.' },
  autonomousStart: { access: 'person', why: 'safety', default: false, help: 'New chats start in Autonomous (Run without asking with the held list).' },
  autonomousOffer: { access: 'hidden', default: null, help: '' },
  approvalAwayMinutes: { access: 'person', why: 'safety', default: 0, help: 'Minutes a simple question waits while you are away before it is answered for you with its first option. Plans always wait. 0 = wait for you.' },
  quietFilesAskFirst: { access: 'person', why: 'safety', default: QUIET_FILES.askFirstDefault, help: 'Ask before letting an agent skip its "trust this folder" question.' },
  approvalBypassAskSecrets: { access: 'hidden', default: null, help: '' },
  approvalBypassHeld: { access: 'person', why: 'safety', default: [...BYPASS_HELD.defaultHeld], help: 'The kinds of risky action set to "Hold and ask" in Run without asking; every other kind runs and you are told.' },
  bypassNoticeEmail: { access: 'person', why: 'email', default: '', help: 'Where Run without asking emails what it ran. Empty = no email.' },
  bypassNoticeEmailFrom: { access: 'person', why: 'email', default: '', help: 'The sender of those emails.' },
  bypassNoticeKeyFile: { access: 'person', why: 'email', default: '', help: 'A file holding the email service key (the key itself is never read by an agent).' },
  emailDomain: { access: 'person', why: 'email', default: '', help: 'The domain emails are sent from; each kind of email gets its own sender on it. Empty = the email service test sender.' },
  emailSenders: { access: 'person', why: 'email', default: {}, help: 'Your own sender per kind of email (Alerts, Activity, Releases); empty = the default for the domain.' },
  emailIncludeSaid: { access: 'person', why: 'outbound', default: true, help: 'Emails quote the agent’s last few lines under Why.' },
  emailChatFinished: { access: 'person', why: 'alerts', default: true, help: 'Email when a chat you left running finishes (needs the email address above).' },
  emailChatFailed: { access: 'person', why: 'alerts', default: true, help: 'Email when a chat you left running stops with an error.' },
  emailUsageLimit: { access: 'person', why: 'alerts', default: true, help: 'Email when an account reaches a usage limit.' },
  emailRelease: { access: 'person', why: 'alerts', default: true, help: 'Email what is new the first time this Mac runs a new version.' },
  tidyEmptyChats: { access: 'change', default: true, help: 'Archive chats that never got a message after they sat idle.' },
  dailyRealCliCheck: { access: 'person', why: 'spend', default: false, help: 'Once a day, send one tiny prompt to each installed agent to see that it answers.' },
  usageTracking: { access: 'person', why: 'tracking', default: true, help: 'Record each reply\'s usage on this Mac.' },
  usageArchiveCapGb: { access: 'person', why: 'tracking', default: 20, help: 'Size limit in GB of the archive of agents\' saved chat files kept on this Mac (the archive never deletes; at the limit, new files are not copied).' },
  usageSignals: { access: 'hidden', default: true, help: '' },
  usageSignalsNoticeSeen: { access: 'hidden', default: false, help: '' },
  spendAlerts: { access: 'person', why: 'spend', default: null, help: 'Alert lines in dollars for accounts billed per token (dayUsd, monthUsd, chatUsd; 0 = off) and atMonthLimit: warn or stop.' },
  trackerBaseUrl: { access: 'person', why: 'outbound', default: '', help: 'Where tickets live, for Open ticket: an https:// address with {key} for the ticket key.' },
  supervisorOff: { access: 'person', why: 'alerts', default: [], help: 'Supervisor rules turned off (stuck, failing, loop, budget).' },
  supervisorLimits: { access: 'person', why: 'alerts', default: null, help: 'Supervisor thresholds per rule (whole numbers).' },
  runWatchOff: { access: 'person', why: 'alerts', default: [], help: 'Run watch rules turned off (long, silent, orphan, token, leftover).' },
  runWatchLimits: { access: 'person', why: 'alerts', default: null, help: 'Run watch thresholds per rule (whole numbers: long in hours, silent in minutes, token in thousand tokens).' },
  runWatchPause: { access: 'person', why: 'spend', default: false, help: 'Stop a Worker\'s current reply and ask when it passes the token cap.' },
  notifyAttention: { access: 'person', why: 'alerts', default: true, help: 'Notify when a chat needs you and you are not looking at it.' },
  notifySound: { access: 'person', why: 'alerts', default: true, help: 'The notification plays a sound.' },
  notifyFinished: { access: 'person', why: 'alerts', /** IDX-1593: on (a helpful alert, no spend/delete/publish). It never fires for the chat in front of a focused window. Only a hand-set false turns it off. */ default: true, help: 'Also notify when a reply finishes in a chat you are not looking at.' },
  notifyKindApproval: { access: 'person', why: 'alerts', default: true, help: 'A banner when a chat is waiting for an approval.' },
  notifyKindQuestion: { access: 'person', why: 'alerts', default: true, help: 'A banner when a chat is waiting for an answer.' },
  notifyKindFailure: { access: 'person', why: 'alerts', default: true, help: 'A banner when a chat stops with an error.' },
  notifyKindLimit: { access: 'person', why: 'alerts', default: true, help: 'A banner when an account hits a limit.' },
  notifyKindWorker: { access: 'person', why: 'alerts', default: true, help: 'A banner when a worker is waiting to start or waiting on you.' },
  notifyQuietStart: { access: 'person', why: 'alerts', default: null, help: 'The local hour banners go quiet. Off until an end hour is set too.' },
  notifyQuietEnd: { access: 'person', why: 'alerts', default: null, help: 'The local hour banners start again. The same hour as the start means off.' },
  keepAwake: { access: 'change', default: KEEP_AWAKE.defaultMode, help: 'Keep the Mac awake while chats work: always, ac (on power adapter only) or never.' },
  quickEntryKey: { access: 'change', default: QUICK_ENTRY.defaultKeys, help: 'The key that opens Quick entry from any app, such as ctrl+alt+space. null = no key.' },
  approvalAlwaysAsk: { access: 'person', why: 'safety', default: [], help: 'Kinds of request you are always asked about.' },
  approvalBypassAllowed: { access: 'person', why: 'safety', default: null, help: 'Per project, the held kinds Run without asking stopped asking about.' },
  modelSeen: { access: 'hidden', default: null, help: '' },
  approvalBypassOffered: { access: 'hidden', default: null, help: '' },
  agentsControlMacApps: { access: 'person', why: 'safety', default: false, help: 'Agents may script other Mac apps (osascript).' },
  agentProgressSummaries: { access: 'change', default: true, help: 'A running sub-agent shows a short progress line.' },
  claudeChrome: { access: 'hidden', default: true, help: '' }, // IDX-1566: browser control; only the Settings switch changes it, never a tool
  shellMode: { access: 'person', why: 'safety', default: true, help: '! shell mode in the message box.' },
  composerVim: { access: 'change', default: false, help: 'Vim keys in the message box.' },
  shellModeExplained: { access: 'hidden', default: false, help: '' },
  autoContinueInterrupted: { access: 'change', default: true, help: 'After a restart, chats that were working carry on by themselves. Chats waiting for you ask again.' },
  retryPassingErrors: { access: 'change', default: true, help: 'After a passing error (busy service, network) a chat carries on by itself, at most twice. Uses plan quota.' },
  autoContinueByProject: { access: 'change', default: null, help: 'Per project (id), override of autoContinueInterrupted.' },
  limitAutoContinue: { access: 'change', default: true, help: 'A chat that hits a usage limit continues once by itself at the reset (not in Run without asking or Auto).' },
  limitContinueMode: { access: 'change', default: 'auto', help: 'Automatic: waits for the reset and carries on (the fallback order, if you set one, comes first). Ask me first is a choice.' },
  limitOnHitByProject: { access: 'change', default: null, help: 'Per project, ask or automatic when a usage limit hits. Absent follows the setting.' },
  limitFallbackByProject: { access: 'change', default: null, help: 'Per project, the order of waits, accounts and agents after a usage limit.' },
  workingRulesEnabled: { access: 'person', why: 'rules', default: true, help: 'Send the working rules pack to chats.' },
  workingRules: { access: 'person', why: 'rules', default: null, help: 'Your edits to the working rules (rule id -> on, text). Sent to every chat.' },
  workingRulesByProject: { access: 'person', why: 'rules', default: null, help: 'Per project edits to the working rules.' },
  layeredDefaults: { access: 'person', why: 'rules', default: null, help: 'Your templates and instructions (item id -> text). Sent to chats.' },
  layeredDefaultsByProject: { access: 'person', why: 'rules', default: null, help: 'Per project templates and instructions.' },
  intelFilesEnabled: { access: 'person', why: 'rules', default: false, help: 'Write notes for agents into project folders.' },
  intelFiles: { access: 'hidden', default: null, help: '' },
  // Ticket 1747 (phase 1a): the sidebar prefs the host owns. A chat may change all of them (layout only; nothing is deleted).
  uiSidebarItems: { access: 'change', default: {}, help: 'Which optional parts of the sidebar are shown or hidden (part id -> true/false). Only differences from the default are kept.' },
  uiSidebarFolds: { access: 'change', default: {}, help: 'Which sidebar sections are open or folded (section id -> open). Only differences from the default are kept.' },
  uiNestFolds: { access: 'change', default: {}, help: 'Which lead chats and tries show their workers in the sidebar (chat id -> open).' },
  uiSidebarSectionOrder: { access: 'change', default: [], help: 'The order of the sidebar sections when you moved one (empty = the default order).' },
  uiChatOrder: { access: 'change', default: null, help: 'How chats are ordered in the sidebar: recent (latest activity) or created (newest first). Null = the default.' },
  uiChatListPerProject: { access: 'change', default: null, help: 'Chats listed per project in the sidebar before "See more". Null = the default.' },
  uiChatsSectionShown: { access: 'change', default: null, help: 'Chats listed under Chats in the sidebar before "See more". Null = the default.' },
  uiChatIdleHideHours: { access: 'change', default: null, help: 'Hours of no activity before a chat leaves the sidebar list. Null = the default.' },
  uiProjectQuietDays: { access: 'change', default: null, help: 'Days of no activity before a project folds into Quiet projects. Null = the default.' },
  uiCliMarkColour: { access: 'change', default: null, help: 'Agent marks in company colours (true or null) or monochrome (false).' },
  uiShowRowModel: { access: 'change', default: null, help: 'Show the short model name on chat rows (true or null) or the agent mark only (false).' },
  uiRowLine: { access: 'change', default: null, help: 'The one line under each chat row: on (true or null) or off (false).' },
  uiChatSections: { access: 'change', default: [], help: 'The sections made in the sidebar chat list: id, name, open, and the chat ids in it. A chat is in one section at most.' },
  uiAccentByProject: { access: 'change', default: {}, help: 'Each project\'s chosen colour slot, 1 to 7 (project id -> slot). A project not listed has the calm default.' },
  uiPrefsImported: { access: 'hidden', default: false, help: '' },
};

/**
 * Ticket 1747 (phase 1a): the window prefs the host owns now. `host` is the HostSettings key; `empty` is what an absent host value means
 * (the pref's own default). The window keeps a copy in local storage for its first paint and as a mirror an older build can still read.
 */
export const UI_HOST_PREFS = {
  sidebarItems: { host: 'uiSidebarItems', empty: {} },
  sidebarFolds: { host: 'uiSidebarFolds', empty: {} },
  nestFolds: { host: 'uiNestFolds', empty: {} },
  sidebarSectionOrder: { host: 'uiSidebarSectionOrder', empty: [] },
  chatOrder: { host: 'uiChatOrder', empty: null },
  chatListPerProject: { host: 'uiChatListPerProject', empty: null },
  chatsSectionShown: { host: 'uiChatsSectionShown', empty: null },
  chatIdleHideHours: { host: 'uiChatIdleHideHours', empty: null },
  projectQuietDays: { host: 'uiProjectQuietDays', empty: null },
  cliMarkColour: { host: 'uiCliMarkColour', empty: null },
  showRowModel: { host: 'uiShowRowModel', empty: null },
  rowLine: { host: 'uiRowLine', empty: null },
  chatSections: { host: 'uiChatSections', empty: [] },
  accentByProject: { host: 'uiAccentByProject', empty: {} },
} as const;
export type UiHostPrefKey = keyof typeof UI_HOST_PREFS;
export const UI_HOST_PREF_KEYS = Object.keys(UI_HOST_PREFS) as UiHostPrefKey[];
/** The host key that records the one-time import of the window's older local copy. */
export const UI_PREFS_IMPORTED_KEY = 'uiPrefsImported';

/**
 * IDX-1334, loosened by IDX-1747: tools an agent's tool server (a scoped connection) may never run, whatever the switches say: they approve
 * something or change the person's phone alerts. Settings tools and Undo are allowed for a chat since IDX-1747, held by the setting's class
 * (`person` and `dangerous` rows are refused) and, for Undo, by "only a change this chat made, never a person-only one". `idx_chat_set` is
 * refused only when it asks for a mode (a model change is fine). A new chat or worker never gets more than the default mode from a scoped
 * caller (`Act for me` counts as off for it).
 */
export const SCOPED_REFUSED_TOOLS: readonly string[] = ['idx_approval_answer', 'idx_alerts_set'];
/**
 * IDX-1334: the switches an agent's tool server can never use (its calls are scoped), so Settings does not show them as working switches. The
 * settings themselves stay (a full-token caller of the app's own still reads them). IDX-1747: "Change settings" works for a chat again.
 */
export const SCOPED_DEAD_GROUPS: readonly string[] = ['dangerous'];
export const SCOPED_COPY = {
  /** Settings ▸ What agents may do: said once above the switches. */
  onlyYou: 'Agents may change ordinary settings, and you see each change with Undo. Only you answer approvals and change trust, tracking, needs-you alerts, program paths and rules.',
  refused: 'Only the person can do this, in the app. An agent cannot approve, change phone alerts or change a chat\'s mode.',
  mode: 'Only the person can change a chat\'s mode, in the app. The model can be changed without a mode.',
  /** IDX-1747: a chat may undo only an ordinary setting it changed itself; anything else is the person's to undo. */
  undoNotOwn: 'A chat can undo only a change it made itself.',
  undoOnlySettings: 'A chat can undo only an ordinary setting it changed. The person undoes the rest, in the app.',
  undoPersonOnly: 'That change is to a setting only the person changes. Only the person can undo it, in the app.',
} as const;

/** IDX-1747: the window's line when a chat changed a setting (one toast, with Undo). Words only; the toast look is the app's. */
export const SETTINGS_CHANGED = {
  line: (chat: string, setting: string): string => `${chat} changed ${setting}`,
  someChat: 'A chat',
  undo: 'Undo',
  undone: 'Put back',
  undoFailed: 'Could not undo: it has changed since',
} as const;

export const CONTROL_COPY = {
  switchOff: (label: string) => `"${label}" is off in Settings > Tools and memory > Let agents talk to ${PRODUCT_NAME}. Ask the person to turn it on.`,
  hiddenSetting: (key: string) => `"${key}" is not a setting an agent may use. Call idx_settings_list for the ones it may.`,
  badValue: (key: string, why: string) => `"${key}" was not changed: ${why}`,
  notFound: (what: string, id: string) => `No ${what} with id "${id}". List them first.`,
  rateLimited: (seconds: number) => `Too many calls. Try again in ${seconds} s.`,
  tooBig: 'The answer is too big. Ask for fewer rows (limit) or one item.',
  selfTarget: 'A chat cannot do this to itself.',
  /** ticket 1761: a chat's own id is not found by its CLI session id or a guess: say what its own id is. */
  ownIdHint: (own: string) => `Your own chat id is ${own}; leave chatId out to act on this chat.`,
  /** ticket 1761: a chat changing a chat of another project: only a chat the person named in their own typed text. */
  otherProjectChange: 'That chat is in another project. Ask the person to name it in a message to you (its id or link), or ask them to do it.',
  /** IDX-1411: the account list could not be read, or the account cannot be used. */
  accountsUnknown: 'The app could not read its accounts, so it cannot check this one. Try again.',
  accountUnusable: 'That account is switched off or not available on this Mac.',
  /** IDX-1411: an agent's message into a chat that may do more than the sender may give. */
  targetNeedsActForMe: `That chat may do more without asking than the default allows. Turn on "${CONTROL_GROUPS.dangerous.label}" in Settings to send to it from here.`,
  targetMorePermissiveAuto: 'That chat may do more without asking than this chat may hand out. A coordinator sends a note to such a chat only while it answers a message the person wrote. Ask the person to write to you first, or to send it themselves.',
  targetMorePermissive: 'That chat is allowed to do more without asking than this chat may hand out. Ask the person to send it.',
  /** IDX-1420: Antigravity runs in its own terminal and its terms forbid typed prompts from another app. */
  antigravityNoSend: 'Antigravity chats run in their own terminal, and the app never types into them. Open the chat and type there.',
  /** IDX-1420: an agent may allow another chat's request only when its own mode would run it without asking. */
  approvalAboveCaller: 'This chat may not allow that: it would let the other chat do more than this chat may do without asking. Deny it, or leave it for the person.',
  approvalHeld: 'That request is on the held list. Only the person can allow it.',
  needsMetered: 'That account is billed per token and this project has not been confirmed for it. The person confirms it once in the app.',
  /** ticket 1739: told to the agent when a chat it started took its settings from the calling chat. */
  inherited: (parts: readonly string[]): string => `Not named, so this chat took the ${parts.join(', ')} of the chat that started it. Name one to choose another.`,
  bypassNeedsDangerous: `Starting or switching a chat to Run without asking needs "${CONTROL_GROUPS.dangerous.label}".`,
  replayed: 'Same key as an earlier call: the first answer is returned and nothing ran again.',
  undoNotPossible: 'This change cannot be undone.',
  undoStale: 'Not undone: it has changed since.',
  undoDone: 'Undone.',
  failed: 'The app could not do that.',
} as const;

/**
 * Ticket 1747 (parity ratchet): every chat action a person has (`CHAT_ACTIONS`) is reachable from a chat through a tool, is a plain read
 * the read tools already give, is the person's alone with a stated reason, or is pending a named phase. A new chat action without a row here
 * fails `control-catalogue.test.ts`; `pending` may only shrink (the test pins the list). `tool` must be a row of `CONTROL_TOOLS`.
 */
export type ChatActionParity =
  | { tool: string }
  | { read: string }
  | { person: string }
  | { pending: string };
export const CHAT_ACTION_PARITY: Readonly<Record<ChatActionId, ChatActionParity>> = {
  rename: { tool: 'idx_chat_rename' },
  useDefaultName: { pending: 'phase 1c: idx_chat_rename takes no empty title yet' },
  pin: { tool: 'idx_chat_pin' },
  unpin: { tool: 'idx_chat_pin' },
  fork: { pending: 'phase 3: chat tools (fork)' },
  forkTo: { pending: 'phase 3: chat tools (fork to another agent)' },
  continueElsewhere: { pending: 'phase 3: chat tools (continue in another agent)' },
  retry: { pending: 'phase 3: chat tools (retry)' },
  rewind: { person: 'it puts files back to an earlier state, so it is the person\'s click' },
  stop: { tool: 'idx_chat_interrupt' },
  dismissError: { tool: 'idx_chat_dismiss_error' },
  archive: { tool: 'idx_chat_archive' },
  showTerminal: { pending: 'phase 3: window actions (UiCommandHub)' },
  showChat: { pending: 'phase 3: window actions (UiCommandHub)' },
  popOut: { pending: 'phase 3: window actions (UiCommandHub)' },
  dockBack: { pending: 'phase 3: window actions (UiCommandHub)' },
  goToWindow: { pending: 'phase 3: window actions (UiCommandHub)' },
  openColumn: { pending: 'phase 3: window actions (UiCommandHub)' },
  copyAnswer: { read: 'idx_chat_status returns the last answer; the clipboard itself is not needed' },
  copyTranscript: { read: 'idx_read_chat returns the text; the clipboard itself is not needed' },
  copyMarkdown: { read: 'idx_read_chat returns the text; the clipboard itself is not needed' },
  runShell: { person: 'it runs a command in the person\'s own shell' },
  copyId: { read: 'every chat tool already gives the chat id' },
  copyResume: { read: 'the resume command is built from the chat id, which every chat tool gives' },
  bringBack: { tool: 'idx_chat_bring_back' },
  markUnread: { person: 'it is the person\'s own reminder to look again, so only they set it' },
  summarise: { pending: 'phase 3: chat tools (summarise)' },
  sideQuestion: { read: 'idx_read_chat gives the chat, and the asking chat answers with its own model; nothing is added to it' },
};
