import { z } from 'zod';
import { quickKeysAllowed } from '../config-quick-entry.js';
import { AWAY_ANSWER } from '../config-away.js';
import { LEAD } from '../config-lead.js';
import { SPEND_ALERTS } from '../config-spend.js';
import { validTrackerBase } from '../time-ledger.js';
import { ACCOUNT_KINDS, ACCOUNTS, CLAUDE_CLI, CONNECTIONS, PERMISSION_MODE_IDS, PHONE_ACCESS, PHONE_REMOTE, SANDBOX_CLEANUP_MAX_DAYS, GEMINI_CLI, GROK_CLI, CURSOR_CLI, CODEX_CLI, KIMI_CLI, OPENCODE_CLI, DSH_CLI, CHAT_PROCESSES, APPROVALS, WORKING_RULES, KEEP_AWAKE, USAGE_SAMPLES, SMART_TITLES } from '../config.js';

export const Id = z.string().min(1);
/**
 * Project ids are host-made UUIDs (`randomUUID`). Anything else is refused at the RPC boundary (11 Oct open item:
 * any non-empty string was accepted), so a project id can never smuggle a path or a prototype key into the host.
 */
export const ProjectId = z.guid();
/** Epoch milliseconds. */
export const Timestamp = z.number().int().nonnegative();

export const ProjectKind = z.enum(['repo', 'sandbox']);
export type ProjectKind = z.infer<typeof ProjectKind>;
/** IDX-174: 'you' = archived by the user; 'idle' = the startup sweep archived an idle sandbox; 'empty' (IDX-176) = a chat that never got a message. */
export const ArchiveReason = z.enum(['you', 'idle', 'empty']);
export type ArchiveReason = z.infer<typeof ArchiveReason>;

export const Project = z.object({
  id: ProjectId,
  name: z.string().min(1),
  path: z.string().min(1),
  kind: ProjectKind,
  createdAt: Timestamp,
  lastOpenedAt: Timestamp,
  pinned: z.boolean(),
  /** IDX-76: a pinned project's place in the manual Pinned order (1 = top). Absent when not pinned. */
  pinRank: z.number().int().positive().optional(),
  archived: z.boolean(),
  /** IDX-174: when it was archived and why. Absent = archived before the host recorded it. */
  archivedAt: Timestamp.optional(),
  archivedReason: ArchiveReason.optional(),
  /**
   * IDX-110: a sandbox (kind 'sandbox', a folder IDX owns) still listed under Quick chats: one chat, never pinned or kept.
   * It shows as a Sandbox under Projects once it has a second chat or is pinned, and never goes back. Always false for a
   * repo. Absent = a host before v0.1.16, whose sandboxes were all quick chats.
   */
  quick: z.boolean().optional(),
});
export type Project = z.infer<typeof Project>;

export const Provider = z.enum(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'acp']);
export type Provider = z.infer<typeof Provider>;
/** IDX-68: what kind of sign-in an account is (see ACCOUNT_KIND_INFO). */
export const AccountKind = z.enum(ACCOUNT_KINDS);
export type AccountKind = z.infer<typeof AccountKind>;
const ConfigText = z.string().trim().max(4096);
/**
 * IDX-68: an account's settings. Plain fields are stored as-is; secret fields (ACCOUNTS.secretFields) are sealed in
 * the secret store and come back masked (`••••ab`) or absent. Which fields apply depends on the kind.
 */
export const AccountConfig = z.object({
  /** claude-subscription (advanced): use this existing Claude Code config folder instead of one IDX makes. */
  configDir: ConfigText.optional(),
  /** claude-subscription (advanced): CLAUDE_SECURESTORAGE_CONFIG_DIR, picks the Keychain slot. */
  secureStorageDir: ConfigText.optional(),
  /** gemini-google (advanced): an existing GEMINI_CLI_HOME instead of one IDX makes. */
  geminiHome: ConfigText.optional(),
  apiKey: ConfigText.optional(),
  awsProfile: ConfigText.optional(),
  awsAccessKeyId: ConfigText.optional(),
  awsSecretAccessKey: ConfigText.optional(),
  awsSessionToken: ConfigText.optional(),
  awsBearerToken: ConfigText.optional(),
  /** Bedrock AWS_REGION / Vertex CLOUD_ML_REGION / Gemini GOOGLE_CLOUD_LOCATION. */
  region: ConfigText.optional(),
  /** Vertex ANTHROPIC_VERTEX_PROJECT_ID / Gemini GOOGLE_CLOUD_PROJECT (also Code Assist Standard/Enterprise). */
  gcpProject: ConfigText.optional(),
  /** GOOGLE_APPLICATION_CREDENTIALS (a file path; IDX passes it on and never opens it). */
  gcpCredentialsFile: ConfigText.optional(),
  googleApiKey: ConfigText.optional(),
  /** Pinned model ids (ANTHROPIC_MODEL / ANTHROPIC_DEFAULT_*_MODEL), typed by the user; never seeded. */
  model: ConfigText.optional(),
  opusModel: ConfigText.optional(),
  sonnetModel: ConfigText.optional(),
  haikuModel: ConfigText.optional(),
  /** IDX-78 claude-custom: the Anthropic-compatible base URL (ANTHROPIC_BASE_URL). */
  baseUrl: ConfigText.optional(),
  /** IDX-1688 Claude subscription: optional gateway address (ANTHROPIC_BASE_URL only; the sign-in stays the credential). */
  gatewayUrl: ConfigText.optional(),
  /** IDX-78 claude-custom: the endpoint's token (secret; ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY per authHeader). */
  authToken: ConfigText.optional(),
  /** IDX-78 claude-custom: `bearer` (ANTHROPIC_AUTH_TOKEN, default) or `x-api-key` (ANTHROPIC_API_KEY). */
  authHeader: ConfigText.optional(),
  /** IDX-78 claude-custom: model ids the endpoint serves, comma separated; the first is the default. */
  models: ConfigText.optional(),
  /** IDX-78 claude-custom: `local` (free, never metered) or `gateway` (metered rules apply). */
  endpointMode: ConfigText.optional(),
  /** IDX-275 antigravity-google: a label only (`personal` | `workspace`); nothing changes in how agy runs. */
  googleAccountType: ConfigText.optional(),
  /** IDX-275 antigravity-google: the Google account the user signs in with, typed by them as a reminder; never checked. */
  googleEmail: ConfigText.optional(),
  /** IDX-285 gemini-google: `yes` = the user notes this Google account has a Code Assist Standard / Enterprise licence (never checked). */
  codeAssistLicence: ConfigText.optional(),
  /** An added agent's id (the row that names its command). */
  acpAgentId: ConfigText.optional(),
  /** The name shown for an added agent. */
  acpName: ConfigText.optional(),
  /** Two-letter mark for an added agent. */
  acpMark: ConfigText.optional(),
  /** Optional variable that points at this account's folder. */
  acpHomeEnv: ConfigText.optional(),
});
export type AccountConfig = z.infer<typeof AccountConfig>;

export const Profile = z.object({
  id: Id,
  label: z.string().min(1),
  provider: Provider,
  env: z.record(z.string(), z.string()),
  /** A model alias the user picked from the provider's runtime list; never seeded (no hardcoded model IDs). */
  model: z.string().min(1).optional(),
  /** IDX-68. Absent on an old host = the provider's default account. */
  kind: AccountKind.optional(),
  /** IDX-68: masked config (secret fields as `••••ab`). */
  config: AccountConfig.optional(),
  /** IDX-68: billed per token (ACCOUNT_KIND_INFO). */
  metered: z.boolean().optional(),
  /** IDX-68: projects where the user confirmed this metered account. */
  consentedProjects: z.array(z.string()).optional(),
  /** IDX-68: the CLI folder IDX made for this account (subscription / Google sign-in), for display. */
  folder: z.string().optional(),
  /** IDX-277: who made that folder: `idx-made` (IDX created it) or `adopted` (the user's own, used as it is). */
  folderOrigin: z.enum(['idx-made', 'adopted']).optional(),
  /** IDX-277: when the folder was recorded for this account (epoch ms); the folder's own creation time for older rows. */
  folderCreatedAt: Timestamp.optional(),
  /** IDX-277: the newest chat that ran on this account (epoch ms); absent = no chat yet. */
  lastUsedAt: Timestamp.optional(),
  /** IDX-277: the last Check of this account (epoch ms); absent = never checked. */
  lastCheckedAt: Timestamp.optional(),
  /** Ticket 279: how an app-made sign-in account uses the user's own setup; absent when sharing does not apply to it. */
  sharingMode: z.enum(['share', 'clean', 'selected']).optional(),
  /** Ticket 1384: false when this account's agent is not installed or does not work on this Mac. Absent = usable or not known yet. */
  available: z.boolean().optional(),
  /** Ticket 1387: the person switched this account's agent off (Settings › Agents and accounts). Also `available: false`. Old phones ignore it. */
  off: z.boolean().optional(),
});
export type Profile = z.infer<typeof Profile>;

/** Ticket 282: what the host can add to the info panel; everything else comes from the account row and the CLI's own check. */
export const AccountInfo = z.object({
  id: Id,
  agent: z.enum(['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'acp']),
  version: z.string().optional(),
  usedBy: z.object({ projects: z.number().int().nonnegative(), chats: z.number().int().nonnegative(), lastUsedAt: Timestamp.optional() }),
  models: z.object({ count: z.number().int().nonnegative(), listedAt: Timestamp }).optional(),
  note: z.string().optional(),
});
export type AccountInfo = z.infer<typeof AccountInfo>;

/** Ticket 281: the checks table for "Use an existing folder". `ok` = nothing blocks it (warnings allow). */
export const FolderValidation = z.object({
  path: z.string(),
  ok: z.boolean(),
  checks: z.array(z.object({ id: z.string(), state: z.enum(['ok', 'warn', 'block']), text: z.string() })),
});
export type FolderValidation = z.infer<typeof FolderValidation>;

/** IDX-1340: a Claude sign-in folder in the home folder (`~/.claude-<name>`), found by names only. `usedBy` = the account that already uses it. */
export const ClaudeSignInCandidate = z.object({
  path: z.string(),
  name: z.string(),
  kind: z.enum(['slot', 'config']),
  usedBy: z.string().optional(),
});
export type ClaudeSignInCandidate = z.infer<typeof ClaudeSignInCandidate>;

/** Ticket 279: "What this account inherits". `target` is the path inside the account's folder (absent for a settings layer). */
export const AccountSharing = z.object({
  applicable: z.boolean(),
  mode: z.enum(['share', 'clean', 'selected']),
  selected: z.array(z.string()),
  rows: z.array(z.object({
    id: z.string(), label: z.string(), state: z.enum(['linked', 'own', 'not-shared', 'missing', 'copy-clean', 'refreshed', 'broken']),
    source: z.string(), target: z.string().optional(), detail: z.string().optional(),
  })),
  note: z.string().optional(),
});
export type AccountSharing = z.infer<typeof AccountSharing>;

/** IDX-277: what the host can tell about an account's folder right now (nothing in it is read, only names and times). */
export const AccountFolderState = z.object({
  id: Id,
  path: z.string().optional(),
  exists: z.boolean(),
  /** A lock file of the CLI is fresh: a session may be using the folder. */
  inUse: z.boolean(),
  /** Plain-words warnings (allowed, never blocking): same sign-in as another account, default already signed in as this. */
  warnings: z.array(z.object({ kind: z.enum(['same-identity', 'same-as-default', 'in-use']), text: z.string() })),
});
export type AccountFolderState = z.infer<typeof AccountFolderState>;

/** IDX-277: a folder left on disk by an account that was removed (the quiet "Folders IDX no longer uses" list). */
export const RetiredFolder = z.object({
  path: z.string(),
  label: z.string(),
  provider: Provider,
  origin: z.enum(['idx-made', 'adopted']),
  removedAt: Timestamp,
  lastUsedAt: Timestamp.optional(),
  exists: z.boolean(),
  inUse: z.boolean(),
  /** Size in bytes counted up to a cap; `sizeComplete` false = "more than". */
  sizeBytes: z.number().int().nonnegative().optional(),
  sizeComplete: z.boolean().optional(),
});
export type RetiredFolder = z.infer<typeof RetiredFolder>;
/** IDX-68: an account is a profile with a kind. */
export const Account = Profile;
export type Account = Profile;

/** IDX-68: an account's sign-in, from safe checks only (`claude auth status --json`, env, Gemini settings' chosen type). */
export const AccountState = z.enum(['signed-in', 'not-signed-in', 'expired', 'configured', 'incomplete', 'unknown']);
export type AccountState = z.infer<typeof AccountState>;
export const AccountStatus = z.object({
  id: Id,
  state: AccountState,
  /** One calm line, e.g. "Claude Max · ra…@example.com" or "Needs a region". */
  detail: z.string().optional(),
  checkedAt: Timestamp,
  /** IDX-78: the parts of `detail`, for the auto label (absent from an older host). */
  details: z.lazy(() => AccountDetails).optional(),
  /**
   * IDX-274: why a check could not say signed in / signed out: `timed-out` (the CLI did not answer in time), `cli-missing`,
   * `error` (it ran and failed; `detail` has the redacted tail), `no-answer` (it ran but printed nothing usable).
   */
  problem: z.enum(['timed-out', 'cli-missing', 'error', 'no-answer']).optional(),
  /** IDX-274: how long the check took (ms), so "Timed out after 8 s" and "Checked in 0.3 s" are facts, not guesses. */
  elapsedMs: z.number().int().nonnegative().optional(),
});
export type AccountStatus = z.infer<typeof AccountStatus>;

/**
 * IDX-274: Settings ▸ Accounts ▸ Diagnose. Everything is a fact the host measured; no token, key or login file is opened
 * (a credentials file is reported by whether it exists, never by content). `text` is the same report as plain lines, to copy.
 */
export const AccountDiagnosis = z.object({
  id: Id,
  label: z.string(),
  kind: z.string(),
  at: Timestamp,
  folder: z.string().optional(),
  folderExists: z.boolean(),
  /** Names (not contents) of what the CLI left in the folder: `.claude.json`, `projects`… */
  folderHas: z.array(z.string()),
  cliPath: z.string().optional(),
  cliVersion: z.string().optional(),
  statusExitCode: z.number().int().nullable().optional(),
  statusTimedOut: z.boolean().optional(),
  statusElapsedMs: z.number().int().nonnegative().optional(),
  /** The last lines the CLI printed on stderr (long token-like strings replaced by [redacted]). */
  statusStderrTail: z.string().optional(),
  /** The CLI's own `configDirectory` (Claude Code 2.1.268 or later) and whether it is the folder IDX gave it. */
  reportedConfigDirectory: z.string().optional(),
  folderMatches: z.boolean().optional(),
  loggedIn: z.boolean().optional(),
  authMethod: z.string().optional(),
  /** Names of variables in this app's environment that would outrank this account's login (values never shown). */
  outranking: z.array(z.string()),
  credentialsNote: z.string(),
  text: z.string(),
  /** IDX-289: how the account signs in (a `ACCOUNT_DIAGNOSE.classLabel` key) and the folder's state. */
  signInClass: z.enum(['subscription', 'api-key', 'cloud', 'none']).optional(),
  folderState: z.enum(['ok', 'missing', 'unreadable', 'not-a-folder']).optional(),
  /** IDX-289: each shared-setup link: where it points and whether it is intact. */
  links: z.array(z.object({ id: z.string(), label: z.string(), target: z.string(), source: z.string(), state: z.string(), ok: z.boolean() })).optional(),
  /** IDX-289: who the CLI reports (or the app last knew), the plan/usage line, and when the app last checked. Never a token. */
  identity: z.string().optional(),
  usageLine: z.string().optional(),
  lastCheckedAt: Timestamp.optional(),
  /** IDX-289: a key or token is saved for a key/cloud account (present or not; never the value). */
  credentialPresent: z.boolean().optional(),
  /** IDX-289: one plain next step per problem; a Repair only where it is small and local. */
  findings: z.array(z.object({
    id: z.string(), title: z.string(), next: z.string(),
    repair: z.object({ id: z.string(), label: z.string(), willDo: z.string() }).optional(),
  })).optional(),
});
export type AccountDiagnosis = z.infer<typeof AccountDiagnosis>;

/**
 * IDX-78: what the CLI itself says about an account (`claude auth status --json`, SDK `accountInfo()`, Gemini's env /
 * settings), for the auto label "Claude · Max · me@…". Never a token. Last known values are kept on disk.
 */
export const AccountDetails = z.object({
  /** "Max", "Pro", "Team"… (subscriptionType), or "API key", "Bedrock", "Local"… for other kinds. */
  plan: z.string().max(80).optional(),
  email: z.string().max(320).optional(),
  organization: z.string().max(200).optional(),
  /** Claude: claude.ai / api_key / …; Gemini: "API key" / "Google sign-in" / "Vertex". */
  authMethod: z.string().max(80).optional(),
  apiProvider: z.string().max(40).optional(),
  /** Gemini / Vertex project, Bedrock profile. */
  project: z.string().max(200).optional(),
  location: z.string().max(80).optional(),
  /** claude-custom: the endpoint host (never its token). */
  endpoint: z.string().max(300).optional(),
  updatedAt: Timestamp.optional(),
});
export type AccountDetails = z.infer<typeof AccountDetails>;

/** IDX-78: one usage window from Claude's own rate_limit_event (percent 0–100; resetsAt epoch ms). */
export const UsageWindow = z.object({
  id: z.string().max(60),
  percent: z.number().min(0).max(1000).optional(),
  resetsAt: Timestamp.optional(),
  /** Ticket 770: dollars left and the cap, when the usage API reports money rather than a percent. */
  left: z.number().nonnegative().optional(),
  cap: z.number().nonnegative().optional(),
  status: z.enum(['allowed', 'allowed_warning', 'rejected']).optional(),
  /** IDX-364: when `status` is rejected, extra usage was allowed or in use at that time, so the CLI can still send. */
  covered: z.boolean().optional(),
  /** IDX-364: when the rejection was reported (epoch ms); a rejection with no reset time expires from here. */
  statusAt: Timestamp.optional(),
  /**
   * When THIS window's figure was last reported (epoch ms). A report that names other windows only does not move it, so a window kept
   * from an older report shows its own age. Absent on figures stored before it was tracked (the account's `updatedAt` stands in).
   */
  at: Timestamp.optional(),
});
export type UsageWindow = z.infer<typeof UsageWindow>;
/** IDX-747: the last attempt to read an account's usage (event, poll or Re-check). `reportedAt` = when the figures were measured; a failure keeps the old figures. */
export const UsageCheck = z.object({
  /** When this attempt finished (epoch ms): "Checked N min ago". */
  at: Timestamp,
  source: z.enum(USAGE_SAMPLES.sources),
  basis: z.enum(USAGE_SAMPLES.basis),
  ok: z.boolean(),
  /** A failed attempt: the kind (a `USAGE_SAMPLES.copy.failure` key) and the plain words. Never a stack or a path. */
  failure: z.object({ kind: z.string().max(40), message: z.string().max(300) }).optional(),
  /** When the next automatic reading is due, when the poll is on (epoch ms). */
  nextAt: Timestamp.optional(),
});
export type UsageCheck = z.infer<typeof UsageCheck>;
/** IDX-78: the last usage Claude reported for an account (persisted). IDX-747: `check` says how and when it was last read. */
export const AccountUsage = z.object({
  accountId: Id,
  /** The window the latest event was about. */
  current: z.string().max(60).optional(),
  status: z.enum(['allowed', 'allowed_warning', 'rejected']).optional(),
  windows: z.array(UsageWindow),
  /** Extra usage (overage) as reported, e.g. "rejected"; absent when not reported. */
  overageStatus: z.string().max(40).optional(),
  /** IDX-364: the newest rate-limit event exactly as received (Diagnostics explains a false positive from it). */
  last: z.object({
    status: z.string().max(40),
    type: z.string().max(60).optional(),
    percent: z.number().min(0).max(1000).optional(),
    resetsAt: Timestamp.optional(),
    overageStatus: z.string().max(40).optional(),
    isUsingOverage: z.boolean().optional(),
    at: Timestamp,
  }).optional(),
  /** IDX-747: absent on figures stored before readings were tracked. */
  check: UsageCheck.optional(),
  updatedAt: Timestamp,
});
export type AccountUsage = z.infer<typeof AccountUsage>;
/** IDX-747: one stored reading of one window. `percent` is absent when the report did not carry one (never 0 for unknown). */
export const UsageSample = z.object({
  accountId: Id,
  windowId: z.string().max(60),
  percent: z.number().min(0).max(1000).optional(),
  resetsAt: Timestamp.optional(),
  source: z.enum(USAGE_SAMPLES.sources),
  basis: z.enum(USAGE_SAMPLES.basis),
  measuredAt: Timestamp,
});
export type UsageSample = z.infer<typeof UsageSample>;
/** IDX-747: what Re-check did for one account. */
export const UsageRecheckRow = z.object({ accountId: Id, ok: z.boolean(), check: UsageCheck, usage: AccountUsage.optional() });
export type UsageRecheckRow = z.infer<typeof UsageRecheckRow>;
export const AccountLabel = z.string().trim().min(1).max(ACCOUNTS.labelMax);

export const SessionKind = z.enum(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'acp', 'shell']);
export type SessionKind = z.infer<typeof SessionKind>;
export const SessionStatus = z.enum(['idle', 'working', 'needs_you', 'done', 'error']);
/** Ticket 1750: a stop the driver names itself (today only a refused prompt), so the card never guesses from the words. `model` is already checked against the chat's own model list. */
export const StopInfo = z.object({ kind: z.literal('refusal'), model: z.string().max(64).optional() });
export type StopInfo = z.infer<typeof StopInfo>;
export type SessionStatus = z.infer<typeof SessionStatus>;
export const PermissionMode = z.enum(PERMISSION_MODE_IDS);
export type PermissionMode = z.infer<typeof PermissionMode>;
export const EffortId = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type EffortId = z.infer<typeof EffortId>;
/** ticket 202: a Claude chat's effort / fast mode / output style (absent = the CLI's own default). */
export const ChatOptions = z.object({
  effort: EffortId.optional(),
  fastMode: z.boolean().optional(),
  outputStyle: z.string().min(1).max(100).optional(),
  /** IDX-557: Grok only. The window asked for on session/new (`GROK_CONTEXT`). */
  contextWindow: z.union([z.literal(256_000), z.literal(500_000)]).optional(),
  /** ticket 2009: Claude only. `autoCompactWindow` for this chat (`CONTEXT_RING.summarise`); absent = the agent's own default. */
  autoCompactWindow: z.number().int().min(100_000).max(1_000_000).optional(),
});
export type ChatOptions = z.infer<typeof ChatOptions>;
/** IDX-702: rule-derived facts about one chat. Every field is optional; an empty object is never stored. */
export const ChatLabels = z.object({
  ticket: z.string().max(40).optional(),
  branch: z.string().max(200).optional(),
  /** Top folders of the files the chat changed, most files first. */
  areas: z.array(z.string().max(200)).max(8).optional(),
  cli: z.string().max(40).optional(),
  model: z.string().max(120).optional(),
  pr: z.number().int().positive().optional(),
  /** The "did" line facts: files changed (distinct), lines added and removed over the chat. */
  did: z.object({ files: z.number().int().nonnegative(), add: z.number().int().nonnegative(), del: z.number().int().nonnegative() }).optional(),
});
export type ChatLabels = z.infer<typeof ChatLabels>;
/** IDX-1132: one saved smart pass, plus the few versions before it. */
export const ChatSmartVersion = z.object({
  title: z.string().max(SMART_TITLES.titleStoredMax).optional(),
  summary: z.string().max(SMART_TITLES.summaryMax),
  tags: z.array(z.string().max(SMART_TITLES.tagMax)).max(SMART_TITLES.tagsMax),
  at: Timestamp,
});
export const ChatSmart = z.object({
  title: z.string().max(SMART_TITLES.titleStoredMax).optional(),
  summary: z.string().max(SMART_TITLES.summaryMax),
  tags: z.array(z.string().max(SMART_TITLES.tagMax)).max(SMART_TITLES.tagsMax),
  updatedAt: Timestamp,
  /** Newest message time included in this pass. The next pass reads only later turns. */
  throughTs: Timestamp,
  history: z.array(ChatSmartVersion).max(SMART_TITLES.historyKeep).optional(),
});
export type ChatSmart = z.infer<typeof ChatSmart>;
export const Session = z.object({
  id: Id,
  projectId: ProjectId,
  profileId: Id,
  kind: SessionKind,
  /** IDX-180: always the SHORT display title (one line); never the user's sentence. */
  title: z.string(),
  /** IDX-180: who set `title`. user (a rename) > cli (the CLI's own generated title) > auto-local (cleaned from the first message). Absent = not yet classified. */
  titleSource: z.enum(['auto-local', 'cli', 'user']).optional(),
  /** IDX-180: the uncut text behind an auto/cli title (tooltip, rename field). Absent when the title is the whole text. */
  titleFull: z.string().optional(),
  status: SessionStatus,
  providerSessionId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  permissionMode: PermissionMode.optional(),
  /** IDX extension: reason shown with "Resume failed · Retry". */
  lastError: z.string().optional(),
  /** Ticket 1750: why the chat stopped, as a kind the card can pick on (never read from the text). Kept in memory by the host, not stored. */
  lastStop: StopInfo.optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  lastEventAt: Timestamp,
  /** IDX-653: the last real activity (a message sent or a reply with text). Absent = never (a host before v28 or a chat with nothing said). */
  lastActivityAt: Timestamp.optional(),
  /** IDX-1163: when the running turn began; set only while the chat is working. Absent = not working, or a host before this field (readers fall back to lastActivityAt). */
  turnStartedAt: Timestamp.optional(),
  /** The running turn's latest tool step in plain present tense ("Running pnpm test") and when it began. Set only while the chat is working; absent on an older host (readers say "Working" and count from the turn start). */
  activity: z.object({ step: z.string().max(200), since: Timestamp }).optional(),
  pinned: z.boolean(),
  archived: z.boolean(),
  /** IDX-174: when it was archived and why. Absent = archived before the host recorded it. */
  archivedAt: Timestamp.optional(),
  archivedReason: ArchiveReason.optional(),
  /** IDX-655: the name of the project this chat came from, set when that project was deleted (the chat is kept, archived). */
  fromProject: z.string().optional(),
  /** IDX-63: per-chat phone access (Remote Control). Absent = follow Settings ▸ Chats default. */
  phoneAccess: z.boolean().optional(),
  /** ticket 202 (Claude chats): effort / fast mode / output style, remembered per chat. */
  chatOptions: ChatOptions.optional(),
  /** IDX-76: the first user message, whitespace-collapsed and cut to LISTS.previewChars (tells same-titled chats apart). */
  preview: z.string().optional(),
  /**
   * IDX-77: the chat is continuing in a terminal (one writer at a time). While set, IDX never runs or sends to this
   * chat; Return to chat (or closing that terminal tab) clears it. Survives a relaunch.
   */
  handoff: z.object({ terminalId: z.string().min(1).optional(), since: Timestamp, /** IDX-1669: the CLI typed into the tab: starting until its hooks report it, failed after the wait. */ agent: z.enum(['starting', 'started', 'failed']).optional(), /** IDX-1847: why the start is called failed (plain words, from the tab's own screen). */ agentWhy: z.string().max(600).optional(), /** IDX-1847: the tab's last printable line, cleaned and clipped; shown only as text in its own block. */ agentLastLine: z.string().max(400).optional() }).optional(),
  /**
   * IDX-422: the chat was working or waiting when IDX restarted (update, quit, crash, host restart): "Interrupted by restart" with
   * a Continue action. `was`: 'working' = a turn was running; 'waiting' = it waited on an approval or an answer (asked again, never
   * answered for the user). Cleared by Continue, Dismiss, or any new message in the chat.
   * Ticket 1382: `last` = the chat's last activity before the restart (the stale window is measured from it); `held` = why it was not
   * carried on by itself (absent while it may still be, or once Continue ran). A chat with `held` shows under Needs you on the phone.
   */
  /** ticket 1959: messages of this chat that did not go and wait for the person. Absent = none. */
  unsent: z.number().int().positive().optional(),
  restartInterrupt: z.object({
    at: Timestamp, was: z.enum(['working', 'waiting']), last: Timestamp.optional(),
    held: z.enum(['off', 'stale', 'app-loop', 'chat-loop', 'stopped', 'metered', 'antigravity', 'terminal', 'no-resume', 'failed', 'limit']).optional(),
    /** Ticket 1916: the finished chat had only servers or watchers running: never carried on by itself. */
    endless: z.literal(true).optional(),
    /** ticket 1921: the person dismissed the Needs you row; the mark (Continue) stays. */
    seen: z.literal(true).optional(),
  }).optional(),
  /** IDX-702: facts the host read from this chat by rules (no model). Absent = not read yet or nothing found. */
  labels: ChatLabels.optional(),
  /** IDX-1132: model title, description and tags. Absent until a smart update succeeds. A user title still wins on screen. */
  smart: ChatSmart.optional(),
  /** IDX-1587: `master` = the project's master chat (it only delegates and tracks). Absent = an ordinary chat. */
  role: z.literal('master').optional(),
  /** IDX-1587 slice 4: with `role: 'master'`, `all` = the app-level master (above every project), not a project's master. */
  masterScope: z.literal('all').optional(),
  /** IDX-1587 (rename): with `role: 'master'`, the person's own name for the coordinator. Absent = the default name (CEO or Team Lead). */
  masterName: z.string().optional(),
});
export type Session = z.infer<typeof Session>;

/** IDX-63: phone access (Remote Control) of one chat, as the running CLI reports it. */
export const PhoneState = z.object({
  status: z.enum(['off', 'connecting', 'on', 'error']),
  /** claude.ai/code link to the chat (open it on the phone, or in the Claude app). */
  url: z.string().optional(),
  error: z.string().optional(),
});
export type PhoneState = z.infer<typeof PhoneState>;

/** IDX-624 S2: one kind of phone alert (a permission or question waiting, a finished reply, an error, a stopped turn). */
export const PhoneAlertKind = z.enum(PHONE_REMOTE.push.kinds);
export type PhoneAlertKind = z.infer<typeof PhoneAlertKind>;
/** IDX-916: one request Bypass ran with something risky in it (Settings ▸ Diagnostics ▸ What Bypass did). `told` = how the person was told. */
export const BypassNoticeLogEntry = z.object({
  id: z.string(), ts: Timestamp, sessionId: z.string(), project: z.string(), chat: z.string(), tool: z.string(), command: z.string(),
  kinds: z.array(z.string()), reasons: z.array(z.string()), told: z.array(z.enum(['phone', 'email'])),
  /** IDX-1512: the step of the command that named IDX's own data. */
  line: z.string().optional(),
});
export type BypassNoticeLogEntry = z.infer<typeof BypassNoticeLogEntry>;
/** IDX-624 S2: how alerts reach a phone (a subscription is stored per phone and channel). */
export const PhonePushChannel = z.enum(PHONE_REMOTE.push.channels);
export type PhonePushChannel = z.infer<typeof PhonePushChannel>;
export const PhoneAlertKinds = z.object({ approval: z.boolean(), finished: z.boolean(), failed: z.boolean(), stopped: z.boolean(), supervisor: z.boolean().default(true), limit: z.boolean().default(true), bypass: z.boolean().default(true) } satisfies Record<PhoneAlertKind, z.ZodType>);
export type PhoneAlertKinds = z.infer<typeof PhoneAlertKinds>;
/** IDX-624 S2: a phone's alerts as Settings and the phone show them (every value has a default; `custom` = something differs from it). */
export const PhoneAlertState = z.object({
  /** Any channel has a subscription. */
  subscribed: z.boolean(),
  channels: z.array(PhonePushChannel),
  enabled: z.boolean(),
  kinds: PhoneAlertKinds,
  custom: z.boolean(),
  /** The last delivery problem: `gone` (the phone dropped the subscription) or the push service's HTTP status. */
  problem: z.union([z.literal('gone'), z.number().int()]).optional(),
  lastSentAt: Timestamp.optional(),
});
export type PhoneAlertState = z.infer<typeof PhoneAlertState>;
/**
 * IDX-747 P6: what the phone's Usage screen reads. Composed on the Mac from `account.usage` and the account labels: no account ids,
 * no secrets. `enabled: false` while Labs ▸ Phone usage is Off (the phone then shows how to turn it on). A window with no figure has
 * no `percent` (the phone says "Unknown", never 0%).
 */
export const PhoneUsageAccount = z.object({
  label: z.string(),
  provider: z.string(),
  windows: z.array(z.object({ id: z.string(), percent: z.number().min(0).max(1000).optional(), resetsAt: Timestamp.optional(), status: z.enum(['allowed', 'allowed_warning', 'rejected']).optional() })),
  /** When the CLI last reported (epoch ms); absent = never reported. */
  reportedAt: Timestamp.optional(),
});
export type PhoneUsageAccount = z.infer<typeof PhoneUsageAccount>;
export const PhoneUsage = z.object({ enabled: z.boolean(), accounts: z.array(PhoneUsageAccount) });
export type PhoneUsage = z.infer<typeof PhoneUsage>;
/** What `phone.alerts.*` answer: the state plus the VAPID public key (base64url) a phone subscribes with. `channels` stays webpush-only. */
export const PhoneAlerts = PhoneAlertState.extend({ deviceId: Id, publicKey: z.string().min(1) });
export type PhoneAlerts = z.infer<typeof PhoneAlerts>;
/** IDX-1134: Android alerts. Only `phone.alerts.fcm.*` uses this. `channels` is `fcm` or empty, never `webpush`. */
export const PhoneFcmSubscription = z.object({
  token: z.string().regex(/^ExponentPushToken\[[A-Za-z0-9_-]{10,180}\]$/),
  platform: z.literal('android'),
});
export type PhoneFcmSubscription = z.infer<typeof PhoneFcmSubscription>;
export const PhoneFcmAlerts = z.object({
  deviceId: Id,
  subscribed: z.boolean(),
  channels: z.array(z.enum([PHONE_REMOTE.push.fcmChannel])),
});
export type PhoneFcmAlerts = z.infer<typeof PhoneFcmAlerts>;
/** IDX-624 S2: `PushSubscription.toJSON()` from the phone (p256dh = 65-byte P-256 point, auth = 16 bytes, both base64url). */
export const PhonePushSubscription = z.object({
  endpoint: z.string().min(1).max(PHONE_REMOTE.push.maxEndpointChars),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{86,88}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{22,24}$/) }),
});
export type PhonePushSubscription = z.infer<typeof PhonePushSubscription>;
/** IDX-624: a paired phone (the token itself never leaves the host; only its hash is stored). */
export const PhoneDevice = z.object({
  id: Id,
  name: z.string().min(1),
  pairedAt: Timestamp,
  lastSeenAt: Timestamp.optional(),
  /** How it last connected: through Tailscale (or another HTTPS proxy on this Mac) or straight over home Wi-Fi. */
  lastVia: z.enum(['tailscale', 'lan', 'away', 'relay']).optional(),
  /** Phone sockets open now. */
  connected: z.number().int().nonnegative(),
  /** IDX-624 S2: this phone's alert settings (defaults filled in) and whether it has a push subscription. */
  alerts: PhoneAlertState.optional(),
  /** IDX-746: the app version this phone last reported (handshake or pairing), and a notice when it and this Mac cannot work together. */
  appVersion: z.string().optional(),
  compat: z.enum(['phone-old', 'mac-old']).optional(),
  /** IDX-1335: this phone registered a step-up key when it paired (it can confirm Run without asking once the Mac allows it). */
  stepUp: z.boolean().optional(),
  /** IDX-1347: paired from a QR inside the seal, and has since opened a sealed session with its secret and the token from that pairing. */
  sealed: z.boolean().optional(),
  /** IDX-1347: an iPhone app not paired with the seal: pairing it again from a QR encrypts home Wi-Fi (Settings shows one line). */
  pairAgain: z.boolean().optional(),
  /** IDX-1347: when this pairing replaced an earlier pairing of the same phone (Settings shows one dated line). */
  replacedAt: z.number().optional(),
  /** IDX-1365: this phone connected (or paired) since this Mac app started. The sheet keeps the QR up until one has. */
  seenThisRun: z.boolean().optional(),
  /** IDX-1365: paired inside the seal, but the phone has not opened its first sealed session yet (undone if it never does). */
  pending: z.boolean().optional(),
  /**
   * IDX-1365: this pairing cannot connect as things are: it was made without encryption (for example copied from the regular IDX app,
   * or a phone paired before encrypted home Wi-Fi), unencrypted home Wi-Fi is off and Tailscale does not run. Nothing is removed.
   */
  cannotConnect: z.literal('plainOff').optional(),
  /** IDX-1373: what the phone said about itself (model, name, iOS, channel, build); absent for a pairing from before. Cleaned on the Mac. */
  device: z.object({
    kind: z.string().max(40).optional(), model: z.string().max(40).optional(), name: z.string().max(40).optional(), os: z.string().max(40).optional(),
    channel: z.enum(['nightly', 'stable']).optional(), build: z.string().max(40).optional(), js: z.string().max(40).optional(),
  }).optional(),
});
export type PhoneDevice = z.infer<typeof PhoneDevice>;


/** IDX-624: read-only Tailscale facts (IDX never installs, signs in or changes it). */
export const PhoneTailscale = z.object({
  installed: z.boolean(),
  /** BackendState is Running. */
  running: z.boolean(),
  /** This Mac's MagicDNS name without the trailing dot, e.g. `mac.tail1234.ts.net`. */
  dnsName: z.string().optional(),
  /** This Mac's Tailscale login (`User[Self.UserID].LoginName` from `status --json`). Absent when Tailscale did not say. */
  selfLogin: z.string().optional(),
  /** `tailscale serve` already forwards HTTPS to the phone port (unknown = absent). */
  serving: z.boolean().optional(),
  /** IDX-1684: the CLI the probe found (a full path), so the commands Settings shows run as written. Absent when only the app was found. */
  cliPath: z.string().optional(),
  /** IDX-1684: Tailscale's own state word (`NeedsLogin`, `Stopped`, `Running`, ...); absent when it did not answer. */
  backendState: z.string().optional(),
  /** IDX-1684: the tailnet issues HTTPS certificates (`status --json` CertDomains is not empty); absent when unknown. */
  httpsCerts: z.boolean().optional(),
  serveCommand: z.string(),
});
export type PhoneTailscale = z.infer<typeof PhoneTailscale>;
export const PhoneRemoteStatus = z.object({
  enabled: z.boolean(),
  /** "Also allow home Wi-Fi": listen on every network instead of 127.0.0.1 only. */
  lan: z.boolean(),
  port: z.number().int().positive(),
  listening: z.enum(['off', 'loopback', 'lan']),
  error: z.string().optional(),
  /** Addresses a phone on the same Wi-Fi can open (only while `lan`). */
  lanUrls: z.array(z.string()),
  /** IDX-1364: the encrypted listener's port, while it listens (only the sealed link and find answer there). */
  sealedPort: z.number().int().positive().optional(),
  /** IDX-1364: this Mac's local addresses on the encrypted listener (a QR pairs there with unencrypted home Wi-Fi off and no Tailscale). */
  sealedUrls: z.array(z.string()).optional(),
  /** IDX-1364: the stored port, when it was taken and the host listens on another (`port`). */
  wantedPort: z.number().int().positive().optional(),
  /** IDX-1113: the away address the person entered (https), if any. */
  awayAddress: z.string().optional(),
  /** Relay server base. Absent means the field is empty. */
  relayAddress: z.string().optional(),
  /** What the relay link is doing. Present while phone access is on. */
  relayState: z.enum(['off', 'connecting', 'waiting', 'online', 'unreachable']).optional(),
  tailscale: PhoneTailscale,
  /** Too many wrong pairing codes: pairing is refused until a new code is shown (a new code starts a fresh budget). */
  pairingLocked: z.boolean().optional(),
  /** IDX-1335 (finding 5): Run without asking from the phone is allowed (Settings ▸ Phone; on by default). */
  bypassFromPhone: z.boolean().optional(),
  /** IDX-1347: false = unsealed home Wi-Fi connections are refused (Settings ▸ Phone). Absent = allowed, as before. */
  plainHome: z.boolean().optional(),
  /**
   * IDX-1356: the one Settings switch "Allow unencrypted home Wi-Fi" = `lan && plainHome !== false` (today's stored values; nothing is
   * rewritten until the owner flips it). Sealed home Wi-Fi and finding the Mac need no switch: they follow phone access.
   */
  unencryptedHome: z.boolean().optional(),
  /** IDX-1356 R4-6: the find listener and advert are on (phones on this Wi-Fi can find this Mac). */
  findOn: z.boolean().optional(),
  /** A NEW phone may pair by finding this Mac ("Let a new phone pair by finding this Mac"; default off: pair by QR). */
  findPair: z.boolean().optional(),
  /**
   * IDX-1356: a phone on the same Wi-Fi asks to pair (found by Bonjour, one tap on the phone). At most one at a time. The Mac shows three
   * 6-digit numbers in random order (the exchange's code and two decoys; which one is real is never sent here); the phone shows its code;
   * the owner clicks the one his phone shows. Present only while it waits for the click.
   */
  findRequest: z.object({ id: z.string().min(1), name: z.string(), choices: z.array(z.string().regex(/^\d{6}$/)).length(3), expiresAt: z.number() }).optional(),
  /** IDX-1356: phones turned away three times ("Not this phone"); ignored until cleared in Settings ▸ Phone. */
  findIgnored: z.array(z.object({ id: z.string().min(1), name: z.string(), at: z.number() })).optional(),
  /** IDX-1356: this Mac's name in its Bonjour advert, while it advertises. */
  findName: z.string().optional(),
  /**
   * IDX-1365: the last pairing attempt that reached this Mac and was refused, in the last 15 minutes, and why. `appOld` = it tried to
   * pair without encryption on the Wi-Fi while unencrypted home Wi-Fi is off (an iPhone app older than this Mac expects, or a browser).
   */
  pairRefusal: z.object({ at: z.number(), reason: z.enum(['appOld', 'wrong', 'expired', 'limited', 'full', 'failed']), /** IDX-1369: attempts with this reason in the window. */ count: z.number().int().positive().optional() }).optional(),
  /**
   * IDX-1369 (review 3, F-1): when the live pairing code was last ended because an iPhone app sent it in the clear on the Wi-Fi. A sheet or
   * Settings page that shows that QR drops it and makes a new one.
   */
  pairCodeEndedAt: z.number().optional(),
  devices: z.array(PhoneDevice),
});
export type PhoneRemoteStatus = z.infer<typeof PhoneRemoteStatus>;
/** IDX-624: a one-time pairing code and the address to open; `qr` is the QR module matrix for `url#code` (rows of booleans). */
export const PhonePairing = z.object({
  code: z.string().min(1),
  url: z.string().min(1),
  expiresAt: Timestamp,
  qr: z.array(z.array(z.boolean())),
  /** IDX-1347: the exact text inside the QR (it may carry the sealed path's one-time secret, so the desktop never prints it). */
  scan: z.string().optional(),
});
export type PhonePairing = z.infer<typeof PhonePairing>;
/** IDX-624: a folder a phone may turn into a project (a subfolder of a folder that already holds projects). */
export const PhoneFolder = z.object({ path: z.string().min(1), name: z.string().min(1), parent: z.string().min(1), git: z.boolean(), modifiedAt: Timestamp });
export type PhoneFolder = z.infer<typeof PhoneFolder>;

/** IDX-63: a Claude Code conversation on this Mac (usually started in a terminal) for a project folder. */
export const TerminalChat = z.object({
  providerSessionId: Id,
  title: z.string(),
  lastModified: Timestamp,
  projectId: ProjectId,
  gitBranch: z.string().optional(),
  firstPrompt: z.string().optional(),
  /** The IDX chat that already holds it, if any (open that instead of importing twice). */
  sessionId: Id.optional(),
});
export type TerminalChat = z.infer<typeof TerminalChat>;

/** IDX-63: what new chats inherit from the user's Claude settings (~/.claude/settings.json), read at chat start. */
export const ClaudeDefaults = z.object({
  /** `permissions.defaultMode` mapped to an IDX mode; null when unset or unknown. */
  permissionMode: PermissionMode.nullable(),
  remoteControlAtStartup: z.boolean(),
  showThinkingSummaries: z.boolean(),
  /** IDX-1269: how many `permissions.allow` rules the user's Claude settings hold (count only; the rules never leave the host). They run without a card in Ask first. */
  allowRuleCount: z.number().int().nonnegative().optional(),
});
export type ClaudeDefaults = z.infer<typeof ClaudeDefaults>;

export const TextPart = z.object({ type: z.literal('text'), text: z.string(),
  /** ticket 823: a prompt typed on the paired phone (absent = typed in this window). */
  via: z.enum(['phone']).optional(),
  /** ticket 1758: typed by the person (a window or the paired phone), not sent by an agent or the app. Only a person's words can name a chat of another project for an agent to read. Absent = unknown, never counted. */
  by: z.enum(['person']).optional() });
export const ImagePart = z.object({ type: z.literal('image'), path: z.string().min(1) });
export const ToolUsePart = z.object({ type: z.literal('tool_use'), id: Id, name: z.string().min(1), input: z.unknown() });
export const ToolResultPart = z.object({ type: z.literal('tool_result'), id: Id, output: z.string(), isError: z.boolean(),
  /** IDX-1656: the output so far of a command still running (never stored); the real result replaces it. */
  streaming: z.boolean().optional(),
  /** ticket 243: the tool's structured result, small, for the tools the app reads (task rows, CronCreate / CronDelete / CronList / ScheduleWakeup). */
  data: z.unknown().optional(),
  /** ticket 271: pictures the tool returned (a Read of a PNG, a screenshot), as files in IDX's image folder. */
  images: z.array(z.object({ path: z.string().min(1), mime: z.string().min(1) })).max(20).optional(),
  /** IDX-1899: only on the copy a phone gets (never stored): `output` is just the end; `lines` and `chars` are the whole output's size, `failure` a failed step's plain sentence read from all of it. */
  cut: z.object({ lines: z.number().int().nonnegative(), chars: z.number().int().nonnegative(), failure: z.string().optional() }).optional() });
export const ThinkingPart = z.object({ type: z.literal('thinking'), text: z.string() });
export const WorkedPart = z.object({
  type: z.literal('worked'),
  durationMs: z.number().int().nonnegative(),
  toolCount: z.number().int().nonnegative(),
  /**
   * ticket 1380: the model that ran this turn, stamped by the host when the turn ends (the agent's own report, else the model the
   * turn was sent with). It names the reply's model for agents that report no usage (Cursor, a zero-token turn). Absent on older turns.
   */
  model: z.string().min(1).optional(),
});
/**
 * IDX-30: a turn's usage, from the CLI's result message. `inputTokens` / `outputTokens` are this turn's (cache reads
 * and writes count as input); `costUsd` is this turn's share of `totalCostUsd`, the CLI's running estimate for the
 * session (API-equivalent, not a bill). `totalTokens` is the session's running total across every model call.
 */
export const UsagePart = z.object({
  type: z.literal('usage'),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  /** IDX-1167: null = the CLI did not report a cost (Codex never does). Unknown is never 0: 0 would read as free. */
  costUsd: z.number().nonnegative().nullable(),
  totalCostUsd: z.number().nonnegative().nullable(),
  /** IDX-1519: set only by the one-time repair of old rows: the cost this reply was first stored with, kept beside the corrected `costUsd` so the repair can be audited and undone. Its presence also marks the reply as already corrected. */
  costAsStoredUsd: z.number().nonnegative().nullable().optional(),
  totalTokens: z.number().int().nonnegative(),
  /**
   * IDX-505: a many-step turn makes several model calls and `inputTokens` adds every call's prompt together, so it can be many times the
   * context window. `calls` = how many calls the turn made (absent = one or unknown); `lastInputTokens` = the prompt size of its LAST call,
   * the figure the context meter shows. The footer leads with it and calls the sum "processed" (`TURN_USAGE`).
   */
  calls: z.number().int().positive().optional(),
  lastInputTokens: z.number().int().nonnegative().optional(),
  /** IDX-662: the turn time the CLI itself reported (Claude `result.duration_ms`), kept beside IDX's own clock (`durationMs`) to check it. Absent = not reported. */
  cliDurationMs: z.number().int().nonnegative().optional(),
  /**
   * IDX-155: the model that answered this turn, as its CLI reported it (Claude: the main thread's assistant
   * `message.model`; Gemini: the model the driver ran), else the chat's model when the turn ended. Absent on older turns.
   */
  model: z.string().min(1).optional(),
  /**
   * ticket 166: what the chat asked for when the turn started (the chip: an alias like `auto`/`default` or an id), kept
   * beside the real `model` so the footer can say "Auto → <model>" and an audit can see a request that was not honoured.
   */
  requestedModel: z.string().min(1).optional(),
  /** ticket 1860: set by the host on the one turn where the chat's alias first answered as a newer model: the id it answered as before. */
  previousModel: z.string().min(1).optional(),
  /** IDX-155: the account (profile id) the turn ran on, stamped by the host. Absent on older turns. */
  profileId: z.string().min(1).optional(),
  /**
   * IDX-496: the parts of `inputTokens` the CLI reported apart (all optional; absent = the CLI did not say, never 0).
   * `inputTokens` stays the whole prompt so nothing that shows it changes. Uncached input = inputTokens - cacheReadTokens - cacheWriteTokens.
   */
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheWriteTokens: z.number().int().nonnegative().optional(),
  /** IDX-626: how long the cache entry this turn wrote lasts, from the CLI's own `cache_creation` split (5m / 1h; the shorter when both were written). Absent = the turn wrote nothing or did not say. */
  cacheTtl: z.enum(['5m', '1h']).optional(),
  /** IDX-496: thinking / reasoning tokens when the CLI reports them; counted in `outputTokens` or beside it per CLI (see the adapter docs). */
  reasoningTokens: z.number().int().nonnegative().optional(),
  /** ticket 202: effort / fast mode / output style the turn ran with (Claude), stamped by the host. */
  effort: EffortId.optional(),
  fastMode: z.boolean().optional(),
  outputStyle: z.string().min(1).max(100).optional(),
});
export const FileChange = z.object({
  path: z.string().min(1),
  add: z.number().int().nonnegative(),
  del: z.number().int().nonnegative(),
  /** ticket 1918: found on disk after the turn, not from an edit the agent reported (a command, a script). */
  found: z.boolean().optional(),
  /** ticket 1918: another chat worked in the folder during the turn, or hand edits cannot be ruled out: not counted as this chat's. */
  shared: z.boolean().optional(),
});
export type FileChange = z.infer<typeof FileChange>;
export const FilesChangedPart = z.object({
  type: z.literal('files_changed'),
  files: z.array(FileChange),
  /** Set by the host when it holds before/after snapshots for the turn; "Open diff" shows only then. */
  diff: z.boolean().optional(),
  /** IDX-1166: `cli` = the CLI reported these edits; `snapshot` = the host read them from the shadow store at turn end (a CLI that reports none). Absent = `cli`. */
  source: z.enum(['cli', 'snapshot']).optional(),
});
/** IDX-1166: the review comments a user message carries (its text part is what the agent got); the transcript shows them as one bubble. */
export const ReviewCommentsPart = z.object({
  type: z.literal('review_comments'),
  items: z.array(z.object({ id: z.string().min(1), path: z.string().min(1), line: z.number().int().positive(), endLine: z.number().int().positive(), text: z.string() })),
});
/** IDX-1166: the note IDX put in front of the owner's message after a revert or undo (the transcript shows "Told the agent: …"). */
export const AgentNotePart = z.object({ type: z.literal('agent_note'), text: z.string() });
/** IDX-63: "Updated from terminal" marker before turns IDX read back from the transcript (terminal edits). */
export const SyncedPart = z.object({
  /** IDX-650: `self` = turns the chat's own running CLI ran on its own (a timer or background job woke it), not a terminal. */
  type: z.literal('synced'), source: z.enum(['terminal', 'self']), count: z.number().int().nonnegative(),
  /** IDX-1703: the turns answer the note IDX sent after an app restart (the marker says "App restarted · resumed this chat"). */
  restart: z.boolean().optional(),
  /** IDX-77: why the turns themselves are not shown (agy keeps its history encrypted). */
  note: z.string().optional(),
  /** IDX-77: the terminal continued from an earlier point than the chat: the rows above and below are two branches. */
  fork: z.boolean().optional(),
  /** IDX-77 (Claude fork): the chat branch's newest transcript entry, so the chat's branch can be continued instead. */
  chatLeaf: z.string().optional(),
});
/**
 * IDX-62: one Claude Code task (a subagent, a background shell, a monitor, a workflow), from the SDK's task_started /
 * task_progress / task_updated / task_notification messages. Stored as the only part of the system message
 * `task:<taskId>`, re-upserted on every change, so the card and the Running tray restore after a restart.
 */
export const TaskStatus = z.enum(['running', 'completed', 'failed', 'stopped']);
export type TaskStatus = z.infer<typeof TaskStatus>;
export const TaskPart = z.object({
  type: z.literal('task'),
  taskId: Id,
  /** The tool call that started it (an Agent call for a subagent, a Bash call for a shell). */
  toolUseId: z.string().optional(),
  /** SDK task_type: local_agent, local_bash, monitor, local_workflow… (an open set). */
  taskType: z.string(),
  /** Agent type of a subagent, e.g. "Explore". */
  subagentType: z.string().optional(),
  description: z.string(),
  /**
   * IDX-1404: the plain sentence the agent wrote on the call that started it (a Bash call's `description`), kept on the task itself so
   * its row keeps that name when the call is no longer among the loaded messages (only the newest page is loaded).
   */
  purpose: z.string().optional(),
  status: TaskStatus,
  /** Runs in the background (the turn did not wait for it). */
  background: z.boolean(),
  startedAt: Timestamp,
  endedAt: Timestamp.optional(),
  tokens: z.number().int().nonnegative().optional(),
  toolUses: z.number().int().nonnegative().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  lastTool: z.string().optional(),
  /** Latest one-line progress, or the final summary. */
  summary: z.string().optional(),
  outputFile: z.string().optional(),
  error: z.string().optional(),
  parentTaskId: z.string().optional(),
  /** IDX-237: a Claude Workflow run's facts; every field present only when Claude Code reported it. */
  workflow: z.object({
    name: z.string().optional(),
    runId: z.string().optional(),
    /** Phases declared in the script's `meta.phases` literal (titles only; which one runs is not reported). */
    phases: z.array(z.object({ title: z.string(), detail: z.string().optional() })).optional(),
    transcriptDir: z.string().optional(),
    scriptPath: z.string().optional(),
  }).optional(),
  /** IDX-1886: started by the Monitor tool; `persistent` = it runs until the session ends (the tool's own result says so). */
  monitor: z.boolean().optional(),
  persistent: z.boolean().optional(),
  /** IDX-398: a job a shell command left running (`… &`); IDX found it in the command and watches its process, the agent does not track it. */
  detached: z.boolean().optional(),
  /** IDX-398: the detached job's process id (printed by the call, or matched by command and start time). */
  pid: z.number().int().positive().optional(),
  /** IDX-398: it ended but its exit code cannot be known (not IDX's child process). */
  exitUnknown: z.boolean().optional(),
  /**
   * IDX-1627: set by the host when this failed job needs the person (its chat is idle, no helper runs and the agent did not pick the result up).
   * Absent = nobody needs to act: the row shows a quiet "Failed" mark, counted nowhere.
   */
  needsYou: z.boolean().optional(),
});
export type TaskPart = z.infer<typeof TaskPart>;
/**
 * IDX-357: a command the user ran with `!` in the message box. Stored on a system message, so it survives a relaunch and a replay.
 * `output` is the kept text (the start and the end of a long run); `omittedChars` is what was cut from the middle.
 * `context` says whether the agent has it: `pending` goes with the next message, `sent` already went, `unsupported` this agent cannot take it.
 */
export const ShellRunStatus = z.enum(['running', 'done', 'failed', 'stopped']);
export type ShellRunStatus = z.infer<typeof ShellRunStatus>;
export const ShellPart = z.object({
  type: z.literal('shell'),
  command: z.string(),
  cwd: z.string(),
  status: ShellRunStatus,
  output: z.string(),
  omittedChars: z.number().int().nonnegative().optional(),
  exitCode: z.number().int().nullable().optional(),
  startedAt: Timestamp,
  endedAt: Timestamp.optional(),
  durationMs: z.number().int().nonnegative().optional(),
  context: z.enum(['pending', 'sent', 'unsupported']),
  /** The command could not start (no such folder, no shell). */
  error: z.string().optional(),
});
export type ShellPart = z.infer<typeof ShellPart>;
/**
 * IDX-62: a quiet system row: a background task finished, the conversation was compacted, a hook spoke or blocked,
 * a usage limit, or an informational line from Claude Code.
 */
export const NoticeKind = z.enum(['task_done', 'compact', 'hook', 'limit', 'info', 'stopped', 'rewind', 'restarted']);
export type NoticeKind = z.infer<typeof NoticeKind>;
export const NoticePart = z.object({
  type: z.literal('notice'),
  kind: NoticeKind,
  title: z.string(),
  /** Collapsed by default. */
  detail: z.string().optional(),
  tone: z.enum(['info', 'warning', 'error']).optional(),
  taskId: z.string().optional(),
  /** IDX-1886: `/clear` started a new conversation here: a divider, and the context figures before it no longer apply. */
  cleared: z.boolean().optional(),
  /** IDX-1888: what Claude recorded about the chat's `/goal`. `set` / `progress` = active (not drawn in the chat); the rest ended it. */
  goal: z.object({ state: z.enum(['set', 'progress', 'met', 'failed', 'cleared']), condition: z.string(), reason: z.string().optional() }).optional(),
  /** IDX-1886: a background task's end: its previous process left it behind / it was a sub-agent. */
  orphan: z.boolean().optional(),
  agent: z.boolean().optional(),
  /** IDX-227 rewind: the other branch (the chat this one was rewound from, or the new chat), so it stays one click away. */
  linkSessionId: z.string().optional(),
  linkLabel: z.string().optional(),
  /** IDX-739: "Stop asking for <label> in this project?" after enough Allows of one held kind in Bypass. `answer` once he chose. */
  /** IDX-742: IDX answered a question or plan for the person while they were away; `chose` is the option it picked (the row offers Change). */
  awayChoice: z.object({ chose: z.string().max(300) }).optional(),
  /**
   * IDX-1546: the record of a question, plan, form or approval once it is over: what was asked, what the person did, who and when.
   * The title carries the one-line version; the fold opens to this. Built by the host from the stored request (`@idx/protocol/decision-record`).
   */
  decision: z.object({
    kind: z.enum(['question', 'plan', 'form', 'approval']),
    outcome: z.enum(['answered', 'skipped', 'away', 'allowed', 'denied', 'always', 'approved', 'kept_planning']),
    who: z.enum(['mac', 'phone', 'agent', 'rule', 'away', 'none']),
    /** The phone's name, or the words of the rule that answered. */
    by: z.string().max(200).optional(),
    at: Timestamp,
    /** What was asked: the question text, the plan, the command, a form's message. */
    asked: z.string().max(4000),
    questions: z.array(z.object({
      header: z.string().max(200).optional(),
      question: z.string().max(2000),
      multiSelect: z.boolean(),
      options: z.array(z.object({ label: z.string().max(300), description: z.string().max(600).optional(), chosen: z.boolean() })).max(20),
      /** What the person typed instead of an option. */
      other: z.string().max(2000).optional(),
    })).max(10).optional(),
    note: z.string().max(2000).optional(),
  }).optional(),
  /** ticket 824: what a Bypass chat's request was for: the whole command, the verdict and the rule the app already recorded. */
  approval: z.object({ command: z.string().max(4000), level: z.enum(['safe', 'caution', 'serious']), reason: z.string().max(500), ruleId: z.string().max(100).optional() }).optional(),
  /** IDX-916: the request ran in Bypass with something risky in it (the person was told): its kinds and how to undo it, when that is possible. */
  bypassRan: z.object({ kinds: z.array(z.string().max(40)).max(12), undo: z.string().max(1000).optional() }).optional(),
  /** IDX-729: the summary card of a finished child chat (Labs ▸ Orchestration). `detail` holds the child's own last answer, quoted. */
  childResult: z.object({ childId: z.string(), outcome: z.enum(['done', 'failed', 'stopped']), cli: z.string(), model: z.string().nullable(), filesChanged: z.number().int().nonnegative(), branch: z.string().optional(), files: z.array(z.string().max(400)).max(30).optional(), broughtIn: z.boolean().optional() }).optional(),
  bypassOffer: z.object({ projectId: z.string(), key: z.string().max(200), label: z.string(), project: z.string(), answer: z.enum(['yes', 'no']).optional() }).optional(),
  /** compact: tokens before and after (after is absent on older CLIs). */
  preTokens: z.number().int().nonnegative().optional(),
  postTokens: z.number().int().nonnegative().optional(),
  /** limit: allowed | allowed_warning | rejected, and when the window resets (epoch ms). */
  limitStatus: z.string().optional(),
  /** ticket 1648: on a limit notice, the account the CLI that reported it was started with (absent on older notices). */
  accountId: z.string().max(200).optional(),
  resetsAt: Timestamp.optional(),
  /** ticket 1380: on a "Model changed to …" notice, the model id the chat changed to, so replies after it can be named. Absent on older notices. */
  switchedModel: z.string().min(1).optional(),
  /** ticket 1380: on that notice, the model the last reply before it ran on (so older replies before the change can be named). */
  switchedFrom: z.string().min(1).optional(),
  /** IDX-1608: a coordinator chat started a new conversation by rule. `detail` holds the brief exactly as it was handed over (the row opens to it). */
  fresh: z.object({ reason: z.enum(['share', 'idle', 'manual']), at: Timestamp, delivered: z.boolean() }).optional(),
});
export type NoticePart = z.infer<typeof NoticePart>;
/** IDX-62: context-window use after a turn or a compaction (SDK getContextUsage, summary detail). Not rendered as a row. */
export const ContextPart = z.object({
  type: z.literal('context'),
  usedTokens: z.number().int().nonnegative(),
  maxTokens: z.number().int().nonnegative(),
  /** 0–100, as the CLI reports it. */
  percentage: z.number().nonnegative(),
  /** ticket 2009: the tokens at which the CLI said it summarises by itself; absent = not reported. */
  compactAt: z.number().int().positive().optional(),
  /** ticket 2009: why a chat's own choice would do nothing: the person's environment variable outranks it, or summarising is off. */
  compactBlock: z.enum(['env', 'off']).optional(),
});
export type ContextPart = z.infer<typeof ContextPart>;
export const Part = z.discriminatedUnion('type', [
  TextPart, ImagePart, ToolUsePart, ToolResultPart, ThinkingPart, WorkedPart, FilesChangedPart, UsagePart,
  TaskPart, NoticePart, ContextPart, SyncedPart, ShellPart, ReviewCommentsPart, AgentNotePart,
]);
export type Part = z.infer<typeof Part>;

export const Role = z.enum(['user', 'assistant', 'tool', 'system']);
export type Role = z.infer<typeof Role>;
export const Message = z.object({
  id: Id,
  sessionId: Id,
  role: Role,
  parts: z.array(Part),
  ts: Timestamp,
  /** File checkpoint attached to a user message (the target for "undo to here"). */
  checkpointId: z.string().min(1).optional(),
  /** IDX-63: sent while a turn ran and not yet delivered to Claude (never stored; editable/cancellable). */
  queued: z.boolean().optional(),
  /**
   * ticket 1878: with `queued`: the agent never read this and nothing sends it by itself; it waits in its place for the person (Resume, Edit,
   * Remove). `resumeAt` = it goes out on its own at that limit reset (the chat's continue-at-reset is set).
   */
  paused: z.object({ reason: z.string(), resumeAt: Timestamp.optional() }).optional(),
  /** IDX-199: how a queued message was sent: 'next' = folded in at the agent's next step, 'now' = cuts the response being written. */
  queuedAs: z.enum(['next', 'now']).optional(),
  /** ticket 1874: a user row's sender id (see `UserInput.clientId`). */
  clientId: z.string().optional(),
  /** IDX-199: who holds a queued message: the agent's CLI (default) or IDX itself (an agent that cannot take a message mid-turn: Gemini). */
  heldBy: z.enum(['cli', 'host']).optional(),
  /** IDX-505: with `queued` in an agent that has its own queue (Grok): queued messages ahead of this one (0 = runs next). */
  queuePosition: z.number().int().min(0).optional(),
  /** IDX-739: a message sent while the agent worked that the CLI has now received (the chat shows a quiet "Delivered" chip). */
  delivered: z.boolean().optional(),
  /** IDX-62: set on a subagent's own steps: the Agent tool call they run under. */
  parentToolUseId: z.string().min(1).optional(),
  /** IDX-1870: still being written (in the host's memory, not stored yet). Only in `session.messages`; later deltas continue it. */
  partial: z.boolean().optional(),
});
export type Message = z.infer<typeof Message>;

/** What a user can answer. */
export const PermissionDecision = z.enum(['allow', 'deny', 'always']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;
/** How a permission ended: a decision, or cancelled by the driver (turn interrupted, session ended, resume). */
export const PermissionResolution = z.enum(['allow', 'deny', 'always', 'cancelled']);
export type PermissionResolution = z.infer<typeof PermissionResolution>;
/** IDX-234: an MCP server asking the user for input (form fields or a URL). Carried by a Permission whose tool is ELICITATION.tool. */
export const ElicitationRequest = z.object({
  serverName: z.string().min(1).max(200),
  message: z.string().max(4000),
  mode: z.enum(['form', 'url']),
  url: z.string().max(4000).optional(),
  elicitationId: z.string().max(200).optional(),
  requestedSchema: z.record(z.string(), z.unknown()).optional(),
  propertyOrder: z.array(z.string()).optional(),
});
export type ElicitationRequest = z.infer<typeof ElicitationRequest>;
export const ElicitationValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);
export const ElicitationAnswer = z.object({
  action: z.enum(['accept', 'decline', 'cancel']),
  content: z.record(z.string(), ElicitationValue).optional(),
});
export type ElicitationAnswer = z.infer<typeof ElicitationAnswer>;
/** IDX-585: the host judge's verdict on a tool request (`judgeTool`): shown on the card, the Needs-you rail and the sidebar row. Absent for questions, plans and MCP forms. */
/** IDX-660: `ruleId` (the judge's rule) lets the card tell a delete or a spend (red) from other serious requests (amber). */
export const PermissionRisk = z.object({ level: z.enum(['safe', 'caution', 'serious']), reason: z.string(), ruleId: z.string().optional() });
export type PermissionRisk = z.infer<typeof PermissionRisk>;
export const Permission = z.object({
  /** IDX-234: set for an MCP elicitation card. */
  elicitation: ElicitationRequest.optional(),
  id: Id,
  sessionId: Id,
  tool: z.string().min(1),
  input: z.unknown(),
  suggestions: z.array(z.unknown()).optional(),
  resolvedAs: PermissionResolution.optional(),
  ts: Timestamp,
  // Optional detail from the SessionDriver contract, for the permission card.
  toolUseId: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  displayName: z.string().optional(),
  blockedPath: z.string().optional(),
  decisionReason: z.string().optional(),
  allowAlways: z.boolean().optional(),
  defaultToNo: z.boolean().optional(),
  isQuestion: z.boolean().optional(),
  /** IDX-1736 (Claude Auto mode): the mode's own safety check did not run for this call; never answered by a timer. */
  autoModeUnchecked: z.boolean().optional(),
  /** ticket 1921: the helper (sub-agent) that asks. */
  worker: z.string().optional(),
  /** ticket 190: when the judge will allow this request itself (a SAFE one, after the timeout); absent = it waits for the user. Not stored. */
  autoAllowAt: Timestamp.optional(),
  /** IDX-585: how risky the judge thinks this is, with the reason. Computed by the host when the request is sent or read back; not stored. */
  risk: PermissionRisk.optional(),
  /** The project folder and home the host judged this request against. Computed, not stored. Cards use these and no stand-in path. */
  judgeCwd: z.string().min(1).optional(),
  judgeHome: z.string().min(1).optional(),
  /** IDX-739: the chat is in Bypass and this request is on the held list (why, in plain words). Computed by the host; not stored. */
  held: z.object({ reason: z.string(), label: z.string(), key: z.string() }).optional(),
});
export type Permission = z.infer<typeof Permission>;

export const Bounds = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type Bounds = z.infer<typeof Bounds>;
/** IDX-1247: `reports` is the project's HTML reports, its own tab (a browser is a browser). */
export const RightPanel = z.enum(['files', 'browser', 'diff', 'terminal', 'details', 'reports', 'info', 'agents', 'work']);
export type RightPanel = z.infer<typeof RightPanel>;
/** Loose: the renderer may add keys without a protocol change. */
export const PanelLayout = z.looseObject({
  sidebarCollapsed: z.boolean().optional(),
  /** IDX-13 sizes (px), per window, restored on launch. Clamped by the renderer to config `LAYOUT`. */
  sidebarWidth: z.number().positive().optional(),
  rightPanel: RightPanel.nullable().optional(),
  rightPanelWidth: z.number().positive().optional(),
  /** IDX-13: the composer text area's max height (px), dragged by its top edge. Clamped by the renderer (config LAYOUT). */
  composerMaxHeight: z.number().positive().optional(),
  activeSessionByProject: z.record(z.string(), z.string()).optional(),
  /** Ticket 719: main or detached, and the display the window sat on (so a moved display keeps the window). */
  windowRole: z.enum(['main', 'detached']).optional(),
  displayId: z.number().optional(),
  displayOriginX: z.number().optional(),
  displayOriginY: z.number().optional(),
  /** IDX-217: a project's chat columns (`{ slots: (chatId | null)[], focus, weights?, place? }`); the renderer validates the shape. */
  chatColumns: z.record(z.string(), z.unknown()).optional(),
});
export type PanelLayout = z.infer<typeof PanelLayout>;
/** IDX-7: a project window (strip, sidebar, panel) or a view window (one popped-out view, slim chrome). */
export const WindowKind = z.enum(['project', 'view']);
export type WindowKind = z.infer<typeof WindowKind>;
export const AppWindow = z.object({
  id: Id,
  /** IDX-7: absent = 'project' (every window saved before IDX-7). A view window has no projects of its own. */
  kind: WindowKind.optional(),
  bounds: Bounds,
  projectIds: z.array(Id),
  activeProjectId: Id.nullable(),
  layout: PanelLayout,
  /**
   * IDX-731 / IDX-576: set on a live echo of a save (the push number and the renderer change it includes).
   * Absent on a row read back from disk. A renderer drops an echo whose numbers are older than a change it already sent.
   */
  seq: z.number().optional(),
  rev: z.number().optional(),
});
export type AppWindow = z.infer<typeof AppWindow>;

export const AttentionKind = z.enum(['permission', 'question', 'done', 'error']);
export type AttentionKind = z.infer<typeof AttentionKind>;
export const Attention = z.object({
  sessionId: Id,
  projectId: ProjectId,
  kind: AttentionKind,
  since: Timestamp,
  /** Optional one-line summary for the needs-you rail (subsystem D). */
  summary: z.string().optional(),
  /** IDX-1627: the failed background job this `error` item is about (so Tell the agent / View log act on that job). */
  jobId: z.string().optional(),
  /** ticket 1879: a `done` item the person asked for (Mark unread): it stays until the chat is opened again. */
  marked: z.boolean().optional(),
  /** ticket 1918: a `done` item the person has had in front: no unread mark any more, still to review until they judge it. */
  seen: z.boolean().optional(),
  /** IDX-1627: that job's plain name (for Tell the agent). */
  jobName: z.string().optional(),
});
export type Attention = z.infer<typeof Attention>;

/**
 * IDX-62: what a working chat is doing right now that no message shows (not persisted): an API retry, a compaction.
 * `none` clears it.
 */
export const Activity = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('compacting') }),
  z.object({
    kind: z.literal('retry'), attempt: z.number().int().nonnegative(), maxRetries: z.number().int().nonnegative(),
    delayMs: z.number().int().nonnegative(), error: z.string().optional(),
  }),
  /** IDX-839: what the CLI itself said about a quiet turn ("Still waiting on Gemini. It retries quietly…"); gone with its next output. */
  z.object({ kind: z.literal('note'), text: z.string() }),
]);
export type Activity = z.infer<typeof Activity>;

/**
 * IDX-404: what the CLI has reported so far of the turn that is running, for the live line. Every key is optional: absent = the CLI did not say
 * (never 0, never a guess). `inputTokens` = the prompt of the newest model call (the context in use); `outputTokens` = written so far in the turn.
 * Cost is not here: no CLI streams one mid-turn.
 */
export const LiveUsage = z.object({ inputTokens: z.number().int().nonnegative().optional(), outputTokens: z.number().int().nonnegative().optional() });
export type LiveUsage = z.infer<typeof LiveUsage>;

export const UserInput = z.object({
  text: z.string(),
  images: z.array(z.string().min(1)).optional(),
  /** IDX-199: 'queue' = Send (folded in at the agent's next step), 'now' = Send now (cuts the response being written), 'redirect' = stop and send. */
  delivery: z.enum(['queue', 'now', 'redirect']).optional(),
  /** ticket 823: set by the phone gateway; the prompt is then marked as typed on the phone. */
  via: z.enum(['phone']).optional(),
  /** ticket 1874: the sender's name for this message. The same one again for the same chat is the same message, never a second turn. Absent (older phones, tools): the host makes one. */
  clientId: z.uuid().optional(),
  /** ticket 1878: the person pressed Resume: the paused message with this `clientId` is sent now. Without it the same id sends nothing. */
  resume: z.boolean().optional(),
});
export type UserInput = z.infer<typeof UserInput>;

export const FileEntry = z.object({
  name: z.string(),
  path: z.string(),
  /** 'other' = FIFO, socket or device: listed so the tree is honest, never offered for read or watched. */
  kind: z.enum(['file', 'dir', 'other']),
  size: z.number().int().nonnegative().optional(),
  mtimeMs: z.number().optional(),
  /** Ticket 1779: this entry is a symbolic link. `target` is what it points at as written; `outside` = it leads out of the project; `broken` = nothing is there. */
  link: z.object({ target: z.string(), outside: z.boolean(), broken: z.boolean() }).optional(),
  /** Ticket 1782: git (or the default heavy folders) ignores this entry; the tree shows it dimmed. Absent = not ignored. */
  ignored: z.boolean().optional(),
});
export type FileEntry = z.infer<typeof FileEntry>;

/** One watched-filesystem change, path relative to the watched root. */
export const FsChange = z.object({ type: z.enum(['add', 'change', 'unlink', 'addDir', 'unlinkDir']), path: z.string(), /** Ticket 1782: the path is ignored by git (its row shows dimmed). */ ignored: z.boolean().optional() });
export type FsChange = z.infer<typeof FsChange>;

const SafeProviderId = z.string().regex(/^[A-Za-z0-9-]+$/);
/** What a terminal runs after the login shell starts. */
export const TerminalLaunch = z.discriminatedUnion('type', [
  z.object({ type: z.literal('shell') }),
  z.object({ type: z.literal('claude'), resumeId: SafeProviderId.optional(), remoteControl: z.boolean().optional(), /** IDX-1540: this conversation started in Claude Code's Code Mode, so a resume must set it too. */ codeMode: z.boolean().optional() }),
  /** Host pauses the chat driver (one-writer rule), then runs `claude --resume <providerSessionId>`. */
  z.object({ type: z.literal('claude-handoff'), sessionId: Id, remoteControl: z.boolean().optional() }),
  z.object({ type: z.literal('command'), file: Id, args: z.array(z.string()) }),
  /** IDX-68: the account's CLI sign-in (`claude auth login` / `gemini`), run by the host with that account's env. */
  /** IDX-78: `logout` = the CLI's own sign-out instead (`claude auth logout`), with the same account env. */
  z.object({ type: z.literal('account-login'), accountId: Id, logout: z.boolean().optional() }),
]);
export type TerminalLaunch = z.infer<typeof TerminalLaunch>;

/**
 * IDX-7 (option B): a view is one session, terminal, diff, file or browser tab (IDX-65), with a stable id, owned by
 * the host. A window only places views. Phase 1 keeps a row only for a view that is popped out of its project
 * window (`windowId` = its view window); no row = the view is at home in its project window. Hard rule: one row per
 * target (`viewTargetKey`), so a view is never in two windows at once.
 */
export const ViewKind = z.enum(['session', 'terminal', 'diff', 'file', 'browser']);
export type ViewKind = z.infer<typeof ViewKind>;
export const ViewRef = z.object({
  sessionId: Id.optional(),
  terminalId: Id.optional(),
  /** The terminal's launch spec, so a docked-back terminal tab (or a restart) reopens the same kind of terminal. */
  launch: TerminalLaunch.optional(),
  /** Project-relative path of a file view. */
  path: z.string().min(1).optional(),
  /** IDX-65: the browser tab a browser view shows (tab ids persist across relaunch). */
  tabId: Id.optional(),
  /** IDX-1587: a CEO ('app') or Team Lead ('project') chat popped out by role, so it can leave before its first message and keeps one window after it. */
  master: z.enum(['project', 'app']).optional(),
});
export type ViewRef = z.infer<typeof ViewRef>;
export const ViewSpec = z.object({ kind: ViewKind, projectId: Id, ref: ViewRef }).refine(
  (v) => viewTargetKey(v) !== null,
  { message: 'a session view needs ref.sessionId, a terminal view ref.terminalId, a file view ref.path and a browser view ref.tabId' },
);
export type ViewSpec = z.infer<typeof ViewSpec>;
export const View = z.object({
  id: Id,
  kind: ViewKind,
  projectId: Id,
  ref: ViewRef,
  /** The window that shows it now. */
  windowId: Id,
  /** The project window it was popped out of ("Dock back" goes there while it still holds the project). */
  homeWindowId: Id.nullable(),
  createdAt: Timestamp,
});
export type View = z.infer<typeof View>;

/** The one-placement key: two views with the same key are the same thing. null = the spec names no target. */
export function viewTargetKey(v: { kind: ViewKind; projectId: string; ref: { sessionId?: string | undefined; terminalId?: string | undefined; path?: string | undefined; tabId?: string | undefined; master?: 'project' | 'app' | undefined } }): string | null {
  switch (v.kind) {
    case 'session': return v.ref.sessionId ? `session:${v.ref.sessionId}` : v.ref.master ? `master:${v.ref.master === 'app' ? 'app' : v.projectId}` : null;
    case 'terminal': return v.ref.terminalId ? `terminal:${v.ref.terminalId}` : null;
    case 'diff': return `diff:${v.projectId}`;
    case 'file': {
      if (!v.ref.path) return null;
      const path = normalizeViewPath(v.ref.path);
      if (path === null) return null;
      return `file:${v.projectId}:${path}`;
    }
    case 'browser': return v.ref.tabId ? `browser:${v.ref.tabId}` : null;
  }
}

/**
 * `./src/a.ts`, `src//a.ts` and `src/x/../a.ts` are the same file view as `src/a.ts`.
 * A `..` that would leave the project is not a project file (`null`), so it cannot share the key of an in-project path.
 */
export function normalizeViewPath(path: string): string | null {
  const out: string[] = [];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

/**
 * Contents of <root>/host.json: how to find the host (pid, port). IDX-1334: the full token is never here. `bridgeToken` is the bridge-only
 * credential for a tool server outside the app: it reaches `mcp.call` / `toolbox.bridge` and nothing else. A current host also writes it as
 * `token`, so an older build still parses the lock and sees the host is alive; `token === bridgeToken` means "no full token here". An older
 * lockfile's `token` (different from `bridgeToken`, or alone) is that host's full token.
 */
export const HostLock = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().positive(),
  token: z.string().min(16).optional(),
  bridgeToken: z.string().min(16).optional(),
  version: z.string(),
  protocol: z.number().int(),
  startedAt: Timestamp,
  /** IDX-701: the address the host listens on (absent = 127.0.0.1) and this data folder's stable host id. */
  address: z.string().optional(),
  hostId: z.string().optional(),
  /** IDX-1838: this engine may outlive the app that started it, and the main file it runs (which build it is). */
  stays: z.literal(true).optional(),
  entry: z.string().optional(),
});
export type HostLock = z.infer<typeof HostLock>;
/** IDX-1334: the full token a lockfile holds: only an older host's (`token` without a matching `bridgeToken`). */
export const lockFullToken = (lock: { token?: string | undefined; bridgeToken?: string | undefined }): string | undefined =>
  lock.token !== undefined && lock.token !== lock.bridgeToken ? lock.token : undefined;

/**
 * IDX-701 ("the machine is just a value"): a path on one host. Today every path a host returns is on that host; a client
 * that talks to several hosts (B2) keys paths by `{ host, path }` with `host` = that host's `host.info` id.
 */
export const HostPath = z.object({ host: z.string().min(1), path: z.string() });
export type HostPath = z.infer<typeof HostPath>;

/** IDX-701: which machine a client is talking to. */
export const HostInfo = z.object({
  hostId: z.string().min(1),
  platform: z.string(),
  headless: z.boolean(),
  address: z.string(),
  version: z.string(),
  /** The Mac's own short name, for "Asked 2 min ago · Studio". Absent on an older host. */
  name: z.string().min(1).optional(),
});
export type HostInfo = z.infer<typeof HostInfo>;

/** `/` menu entry, fed by the SDK's `supportedCommands()` (subsystem D). */
export const SlashCommand = z.object({
  name: z.string().min(1), description: z.string(), argumentHint: z.string().optional(),
  /** IDX-45: bound to the CLI's own terminal UI (login, plugin, …); IDX opens a terminal for it. */
  terminalOnly: z.boolean().optional(),
  /** When set, the message box inserts this text instead of `/name`. */
  insert: z.string().optional(),
});
export type SlashCommand = z.infer<typeof SlashCommand>;
/** Model picker entry, fed by the SDK's `supportedModels()`; never hardcoded (subsystem D). */
/** An MCP server of the Claude CLI (audit Later: Settings ▸ Connections). `status` is an open set. */
export const McpServer = z.object({
  name: z.string().min(1),
  status: z.string().min(1),
  scope: z.string().optional(),
  toolCount: z.number().int().nonnegative(),
  toolNames: z.array(z.string()).optional(),
  error: z.string().optional(),
  serverVersion: z.string().optional(),
});
export type McpServer = z.infer<typeof McpServer>;

/** Ticket 203: one read of Settings > Connections. Words are already chosen. Nothing here is a command to run. */
const ConnectionText = z.string().max(CONNECTIONS.textMax);
export const ConnectionsOverview = z.object({
  accounts: z.array(z.object({
    id: Id,
    label: ConnectionText,
    cli: ConnectionText,
    signIn: ConnectionText,
    plan: ConnectionText,
    lastCheck: ConnectionText,
  })).max(CONNECTIONS.maxAccounts),
  projects: z.array(z.object({
    id: ProjectId,
    name: ConnectionText,
    servers: z.array(z.object({ name: ConnectionText, state: ConnectionText })).max(CONNECTIONS.maxServers),
  })).max(CONNECTIONS.maxProjects),
  phone: z.object({
    paired: z.number().int().nonnegative(),
    names: z.array(ConnectionText).max(CONNECTIONS.maxPhones),
    reachable: z.boolean(),
    address: ConnectionText,
    line: ConnectionText,
  }),
  clis: z.array(z.object({
    id: z.string().min(1).max(20),
    label: ConnectionText,
    version: ConnectionText,
    hint: ConnectionText,
  })).max(8),
  next: ConnectionText,
});
export type ConnectionsOverview = z.infer<typeof ConnectionsOverview>;

/** IDX-537: one row of the context map (a server, a rule file, an agent), as the CLI named it. */
export const ContextItem = z.object({ name: z.string(), tokens: z.number().int().nonnegative() });
export type ContextItem = z.infer<typeof ContextItem>;
/** IDX-537: one slice of the context window. `key` picks the colour and the label (CONTEXT_MAP); `label` is set only for an `other` row the app could not classify. */
export const ContextSlice = z.object({
  key: z.enum(['system', 'tools', 'mcp', 'skills', 'agents', 'rules', 'messages', 'other', 'buffer', 'free']),
  label: z.string().optional(),
  tokens: z.number().int().nonnegative(),
  items: z.array(ContextItem).optional(),
  /** Rows beyond `CONTEXT_MAP.itemsMax`, summed into `moreTokens`. */
  more: z.number().int().positive().optional(),
});
export type ContextSlice = z.infer<typeof ContextSlice>;
/**
 * IDX-537: what fills a chat's context window, per CLI. `level` says how much the CLI told us (CONTEXT_MAP.cli): `breakdown` = `slices`
 * are the CLI's own categories; `total` = only `usedTokens` / `maxTokens`; `none` = nothing. `waiting` = a breakdown CLI whose process is not running.
 */
export const ContextMap = z.object({
  sessionId: Id,
  cli: z.string(),
  level: z.enum(['breakdown', 'total', 'none']),
  waiting: z.boolean().optional(),
  model: z.string().optional(),
  usedTokens: z.number().int().nonnegative().optional(),
  maxTokens: z.number().int().nonnegative().optional(),
  slices: z.array(ContextSlice),
  /** Tokens of tool descriptions the CLI keeps out of the window until needed (not part of `usedTokens`). */
  deferredTokens: z.number().int().nonnegative().optional(),
  takenAt: Timestamp,
});
export type ContextMap = z.infer<typeof ContextMap>;

/**
 * IDX-239: what a CLI loaded for a chat. A group is `listed` (the CLI said; an empty list means none) or `notReported` (the CLI did not say:
 * never shown as "none"). `path` is set only for a file that exists on disk, so "Open in editor" never opens a guess.
 */
export const LoadedKind = z.enum(['memory', 'hooks', 'skills', 'agents', 'commands']);
export type LoadedKind = z.infer<typeof LoadedKind>;
export const LoadedItem = z.object({
  name: z.string(),
  /** One line: what it does, or a hook's command. */
  detail: z.string().optional(),
  path: z.string().optional(),
  scope: z.enum(['user', 'project', 'plugin', 'builtin', 'other']).optional(),
  /** The CLI's own words for where it came from (a hook's source label, a plugin's name). */
  source: z.string().optional(),
  disabled: z.boolean().optional(),
});
export type LoadedItem = z.infer<typeof LoadedItem>;
export const LoadedGroup = z.object({
  kind: LoadedKind,
  status: z.enum(['listed', 'notReported']),
  items: z.array(LoadedItem),
  /** Rows beyond `CLI_LOADED.itemsMax`. */
  more: z.number().int().positive().optional(),
});
export type LoadedGroup = z.infer<typeof LoadedGroup>;
export const CliLoaded = z.object({
  sessionId: Id,
  cli: z.string(),
  /** A CLI that only answers from a running process whose process is not running. */
  waiting: z.boolean().optional(),
  groups: z.array(LoadedGroup),
  takenAt: Timestamp,
});
export type CliLoaded = z.infer<typeof CliLoaded>;

export const ModelInfo = z.object({
  value: z.string().min(1),
  /** ticket 202: what the CLI says about the model (SDK ModelInfo.supportsEffort / supportedEffortLevels / supportsFastMode). */
  supportsEffort: z.boolean().optional(),
  effortLevels: z.array(EffortId).optional(),
  supportsFastMode: z.boolean().optional(),
  /** Ticket 499 (Grok): the model the CLI started on (what Auto runs); an ordinary row in the menu. */
  cliDefault: z.boolean().optional(),
  displayName: z.string(),
  description: z.string().optional(),
  /** Canonical model id the alias resolves to, as reported by the CLI (never typed by IDX). */
  resolvedModel: z.string().min(1).optional(),
  /** The CLI's own default row (`value === MODELS.defaultAlias`). */
  isDefault: z.boolean().optional(),
  /**
   * IDX-1370: plain facts the model's own server reported (a local Ollama list: size on disk, parameter count, quantisation, context).
   * Shown on the picker's quiet second line; never guessed from the name.
   */
  facts: z.object({
    local: z.boolean().optional(),
    sizeBytes: z.number().nonnegative().optional(),
    parameterSize: z.string().max(32).optional(),
    quantization: z.string().max(32).optional(),
    contextTokens: z.number().int().positive().optional(),
  }).optional(),
  /**
   * IDX-1700: what Venice's own model list says about a `venice/*` OpenCode model (host-joined, never stored with the remembered list).
   * A number or tier that Venice did not report is left out: absent = not reported, never 0.
   */
  venice: z.object({
    inputPerM: z.number().nonnegative().optional(),
    outputPerM: z.number().nonnegative().optional(),
    privacy: z.enum(['private', 'anonymized', 'e2ee']).optional(),
    uncensored: z.boolean().optional(),
  }).optional(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;
/** One file's unified patch for a single assistant turn (subsystem D). */
export const FileDiff = z.object({
  path: z.string().min(1),
  patch: z.string(),
  /** `binary` / `too_large`: no patch, the view says so. Absent = text. */
  kind: z.enum(['text', 'binary', 'too_large']).optional(),
  /** IDX-1183: bytes of a `binary` / `too_large` file as it is now (before it, for a deleted one), when the host had them at hand. */
  size: z.number().int().nonnegative().optional(),
  add: z.number().int().nonnegative(),
  del: z.number().int().nonnegative(),
  /** IDX-1166: the status letter of the file (A, M, D, R); absent from an older host. */
  status: z.enum(['added', 'modified', 'deleted', 'renamed']).optional(),
  /** IDX-1166: the old path of a renamed file. */
  oldPath: z.string().min(1).optional(),
  /** IDX-1166: a generated file (lock file, build output): folded by default. */
  generated: z.boolean().optional(),
  /** IDX-1166: sha1 of each hunk's text, in order; a revert or accept sends one so a changed diff is refused, never misapplied. */
  hunkHashes: z.array(z.string().min(1)).optional(),
  /** ticket 1918: see `FileChange.found`. No copy from before the edit is kept, so it is not put back one file at a time. */
  found: z.boolean().optional(),
  /** ticket 1918: sha1 of the file's bytes now ('absent' = gone). A revert against the last commit sends it back and is refused if it moved. */
  nowHash: z.string().optional(),
});
export type FileDiff = z.infer<typeof FileDiff>;

/**
 * Where profile secrets live right now (IDX-34). `keychain` = unlocked with a key the OS keychain protects;
 * `locked` = the key is not loaded yet (it is loaded lazily, when a saved key is needed or one is saved);
 * `unavailable` = no usable store, saving is refused (`message` says why and what to do); `insecure` =
 * IDX_INSECURE_SECRETS=1 test key. `sealed` = encrypted keys exist; `keyRequested` = the host is waiting for the key.
 */
// IDX-701: a headless host unlocks itself: `secret-service` = the key is in the system Secret Service (as safe as `keychain`);
// `keyfile` = no keyring answered, the key is an owner-only file next to idx.db (`message` says so, shown as a warning).
export const SecretsState = z.enum(['keychain', 'locked', 'unavailable', 'insecure', 'secret-service', 'keyfile']);
export type SecretsState = z.infer<typeof SecretsState>;
export const SecretsStatus = z.object({
  state: SecretsState,
  message: z.string().optional(),
  sealed: z.boolean(),
  keyRequested: z.boolean(),
});
export type SecretsStatus = z.infer<typeof SecretsStatus>;

/** IDX-547: one layer's opinion on one working rule. */
export const WorkingRuleOverride = z.object({ on: z.boolean().optional(), text: z.string().max(WORKING_RULES.textMaxChars).optional() });
export type WorkingRuleOverride = z.infer<typeof WorkingRuleOverride>;

/** Host-side settings (persisted in the host DB, applied by the host). */
export const HostSettings = z.object({
  /** Archive sandboxes idle for this many days when the host starts; 0 = never. */
  sandboxCleanupDays: z.number().int().min(0).max(SANDBOX_CLEANUP_MAX_DAYS),
  /** IDX-46/47: an explicit `claude` path (Settings ▸ Claude Code). Empty or absent = find it automatically. */
  claudePath: z.string().max(CLAUDE_CLI.pathMaxLength).optional(),
  /** IDX-38: an explicit `gemini` path (Settings). Empty or absent = find it automatically. */
  geminiPath: z.string().max(GEMINI_CLI.pathMaxLength).optional(),
  /** IDX-458: an explicit `grok` path (Settings). Empty or absent = find it automatically. */
  grokPath: z.string().max(GROK_CLI.pathMaxLength).optional(),
  /** Ticket 831: the CLI server's switches (Settings > Connections). Read tools default on, settings-write and chat titles default off. Never in a CLI's own allow-list. */
  mcpReadTools: z.boolean().optional(),
  mcpWriteSettings: z.boolean().optional(),
  mcpReadChats: z.boolean().optional(),
  /** IDX-932: the "Run chats" and "Act for me" switches (CONTROL_GROUPS, config-control.ts). Absent = off. */
  mcpControlChats: z.boolean().optional(),
  mcpDangerous: z.boolean().optional(),
  /** Kept so an old value still parses. The per-chat switch replaced it; a missing row there means on. */
  mcpOrchestrate: z.boolean().optional(),
  /** How many workers one chat runs at once. Absent = the default. */
  workersAtOnce: z.number().int().min(LEAD.capMin).max(LEAD.capMax).optional(),
  /** ticket 1889: tell an idle lead chat when its workers end or ask. It costs tokens. Absent = on. */
  tellLeadAboutWorkers: z.boolean().optional(),
  /** IDX-1271: Suggest memories (on by default; the person keeps or dismisses each). */
  mcpProposeMemory: z.boolean().optional(),
  /** IDX-920: Settings > Data, the past-chats index (absent = on), and Settings > Connections, its two read-only tools for chats (absent = on). */
  recallIndex: z.boolean().optional(),
  recallTools: z.boolean().optional(),
  /** IDX-1127: a chat may search and read its own project's chats and text files. Absent = on. */
  projectMemory: z.boolean().optional(),
  /** IDX-1763: the one-time offer to turn titles on when the stored engine is Off. Absent = not answered. */
  smartTitlesOffer: z.enum(['yes', 'no']).optional(),
  /** IDX-1132: smart titles. Absent = the default engine (Claude when usable, else local). */
  smartTitles: z.enum(SMART_TITLES.engines).optional(),
  /** IDX-1553: which installed Ollama model writes smart titles. Null or absent = Automatic (the smallest installed chat model). */
  smartTitlesModel: z.string().min(1).max(SMART_TITLES.modelNameMax).nullable().optional(),
  /** ticket 458: Grok chats also load the user's Claude Code MCP servers, skills and hooks. Absent / false = lean (the default). */
  grokUseClaudeSetup: z.boolean().optional(),
  /** IDX-459: an explicit `cursor-agent` path. Empty or absent = find it automatically. */
  cursorPath: z.string().max(CURSOR_CLI.pathMaxLength).optional(),
  /** IDX-1167: an explicit `codex` path. Empty or absent = find it automatically. */
  codexPath: z.string().max(CODEX_CLI.pathMaxLength).optional(),
  /** IDX-1167: Codex is offered in the CLI picker when this is on. Absent = on when a signed-in `codex` is found, else off. */
  codexEnabled: z.boolean().optional(),
  /** IDX-969: an explicit `kimi` path. Empty or absent = find it automatically. */
  kimiPath: z.string().max(KIMI_CLI.pathMaxLength).optional(),
  /** Kimi is listed unless this is stored false. A missing value means listed. */
  kimiEnabled: z.boolean().optional(),
  /** Ticket 1387: agents the person switched off (Settings › Agents and accounts). Off = never looked for, never offered, never run. Kept across updates. */
  agentsOff: z.array(z.string().max(32)).max(24).optional(),
  /** Ticket 1387: the model picker's old Hide list was moved into `agentsOff` once. */
  agentsOffMigrated: z.boolean().optional(),
  /** IDX-970: an explicit `opencode` path. Empty or absent = find it automatically. */
  opencodePath: z.string().max(OPENCODE_CLI.pathMaxLength).optional(),
  /** OpenCode is listed unless this is stored false. A missing value means listed. */
  opencodeEnabled: z.boolean().optional(),
  /** IDX-971: an explicit `dsh` path. Empty or absent = find it automatically. */
  dshPath: z.string().max(DSH_CLI.pathMaxLength).optional(),
  /** IDX-971: DeepSeek Harness (preview) is offered when this is on. Absent = off: the person adds a DeepSeek key first. */
  dshEnabled: z.boolean().optional(),
  /** Ticket 795: run `agy -p /usage`. Absent = on. */
  readAgyUsage: z.boolean().optional(),
  /** IDX-1371: offer the models of a local Ollama (loopback, default port) in the model picker when no Ollama account exists. Absent = on. */
  showLocalModels: z.boolean().optional(),
  /** Ticket 795: Grok plan usage from the saved sign-in. Absent = on. */
  readGrokUsage: z.boolean().optional(),
  /** IDX-1267: read Kimi plan usage (or the API key balance) from what kimi saved. Absent = on. */
  readKimiUsage: z.boolean().optional(),
  /** Ticket 795: Cursor plan usage from the saved sign-in. Absent = on. */
  readCursorUsage: z.boolean().optional(),
  /** IDX-63: phone access for new chats; absent = follow-claude. */
  phoneAccessDefault: z.enum(PHONE_ACCESS.defaults).optional(),
  /** IDX-157: a chat's CLI stops after this many idle minutes (0 = never); -1 or absent = Automatic (IDX-164: follows free memory). */
  chatIdleStopMinutes: z.number().int().min(CHAT_PROCESSES.idleStopAutomatic).max(CHAT_PROCESSES.idleStopMinutesMax).optional(),
  /** ticket 190: seconds before the judge answers a SAFE request for you (5-120; 0 = never). */
  approvalTimeoutSec: z.number().int().min(0).max(APPROVALS.timeout.maxSec).refine((n) => n === 0 || n >= APPROVALS.timeout.minSec).optional(),
  /** ticket 190: also allow CAUTION requests on timeout, only while no window is focused. */
  approvalCautionWhenAway: z.boolean().optional(),
  /** IDX-742: the global trust level "Autonomous" (Bypass + the held list) is what the person chose, not plain Bypass. */
  autonomousStart: z.boolean().optional(),
  /** ticket 1860: per account, per alias, the exact model that last answered. Written by the host only. */
  modelSeen: z.record(z.string().max(100), z.record(z.string().max(40), z.object({
    model: z.string().max(200),
    at: z.number(),
    tops: z.record(z.string().max(100), z.string().max(200)),
    change: z.object({ model: z.string().max(200), was: z.string().max(200), at: z.number(), messageId: z.string().max(200).optional() }).optional(),
  }))).optional(),
  /** IDX-742: the one-time "Start new chats in Autonomous?" card: yes, or not now (absent = not shown yet). */
  autonomousOffer: z.enum(['yes', 'later']).optional(),
  /** IDX-742 / IDX-786: minutes a non-critical question or plan waits while the person is away. 0 or absent = wait for the person. */
  approvalAwayMinutes: z.number().min(AWAY_ANSWER.offMinutes).max(AWAY_ANSWER.maxMinutes).optional(),
  /** IDX-851: ask before IDX lets Claude Code / Gemini CLI skip their "trust this folder" question (absent = QUIET_FILES.askFirstDefault, off). */
  quietFilesAskFirst: z.boolean().optional(),
  /** IDX-660: retired by IDX-916 (the secret kind's Bypass row decides); kept so an old stored value still parses. Never read. */
  approvalBypassAskSecrets: z.boolean().optional(),
  /** IDX-916 (was ticket 838): the kinds set to "Hold and ask" in Bypass (default: BYPASS_HELD.defaultHeld, none: every kind runs and is reported). */
  approvalBypassHeld: z.array(z.enum(['publish', 'secret', 'spend', 'force-push', 'delete-outside', 'remote-delete', 'system', 'guardrail', 'write-outside', 'pipe-to-shell', 'download', 'app-data'])).max(12).optional(),
  /** IDX-916: where Bypass emails what it ran (absent or empty = no email), the sender, and an optional file holding RESEND_API_KEY. */
  bypassNoticeEmail: z.string().max(200).optional(),
  bypassNoticeEmailFrom: z.string().max(200).optional(),
  bypassNoticeKeyFile: z.string().max(1000).optional(),
  /** IDX-933: the domain emails are sent from (verified at Resend). Each purpose sends as `IDX <Purpose> <purpose@domain>` unless overridden below. */
  emailDomain: z.string().max(200).optional(),
  /** IDX-933: the person's own sender per purpose ("Name <address>"); absent = the default for the domain (Reset clears it). */
  emailSenders: z.object({ alerts: z.string().max(200).optional(), activity: z.string().max(200).optional(), releases: z.string().max(200).optional() }).optional(),
  /** IDX-933: emails quote the agent's own last words under Why (absent = on). */
  emailIncludeSaid: z.boolean().optional(),
  /** IDX-957: one switch per kind of event email (absent = on; an email still needs an address and a key). */
  emailChatFinished: z.boolean().optional(),
  emailChatFailed: z.boolean().optional(),
  emailUsageLimit: z.boolean().optional(),
  emailRelease: z.boolean().optional(),
  /** Archive chats that never got a message after they sat idle. A missing value means on (the host default). A stored false stays off. */
  tidyEmptyChats: z.boolean().optional(),
  /** IDX-709: once a day, send one tiny prompt to each installed CLI and record whether it answers (Settings > Diagnostics). Absent = off. */
  dailyRealCliCheck: z.boolean().optional(),
  /** IDX-496: the local usage ledger records each turn. Absent = on; off records nothing new (saved rows stay until reset). */
  usageTracking: z.boolean().optional(),
  /** IDX-1595: the size limit of the archive of agents' chat files, in GB. Absent = the default (USAGE_LEDGER_STORE.capGb). */
  usageArchiveCapGb: z.number().min(1).max(2000).optional(),
  /** Ticket 1583: send the daily anonymous usage counts (`SIGNALS_DOC`). Absent = on. Never changed by a chat or tool. */
  usageSignals: z.boolean().optional(),
  /** Ticket 1583: the one quiet line about the usage counts was shown. */
  usageSignalsNoticeSeen: z.boolean().optional(),
  /** IDX-747 P5 (Labs ▸ Spend alerts): alert lines for metered accounts in dollars (absent field = SPEND_ALERTS.defaults, 0 = off) and what happens at the month line. */
  spendAlerts: z.object({
    dayUsd: z.number().min(0).max(SPEND_ALERTS.maxUsd).optional(),
    monthUsd: z.number().min(0).max(SPEND_ALERTS.maxUsd).optional(),
    chatUsd: z.number().min(0).max(SPEND_ALERTS.maxUsd).optional(),
    atMonthLimit: z.enum(['warn', 'stop']).optional(),
  }).optional(),
  /** IDX-732 P3: where tickets live, for "Open ticket" on a worklog suggestion: an https:// address with `{key}` for the ticket key, or the part before the key. Absent / empty = ask once. */
  /** IDX-1747: an outbound address, so only empty or an https address `ticketUrl` can use is stored. */
  trackerBaseUrl: z.string().max(300).refine((v) => v === '' || validTrackerBase(v), { message: 'An https:// address, with {key} for the ticket key.' }).optional(),
  /** ticket 506: supervisor rule ids the person turned off (absent = every rule on). */
  supervisorOff: z.array(z.enum(['stuck', 'failing', 'loop', 'budget'])).max(8).optional(),
  /** ticket 506: thresholds the person changed (whole numbers inside each rule's range; absent = the default). */
  supervisorLimits: z.partialRecord(z.enum(['stuck', 'failing', 'loop', 'budget']), z.number().int().min(0).max(100_000)).optional(),
  /** IDX-1604: Run watch rule ids the person turned off (absent = every rule on). */
  runWatchOff: z.array(z.enum(['long', 'silent', 'orphan', 'token', 'leftover'])).max(8).optional(),
  /** IDX-1604: thresholds the person changed (long: hours, silent: minutes, token: thousand tokens; absent = the default). */
  runWatchLimits: z.partialRecord(z.enum(['long', 'silent', 'orphan', 'token', 'leftover']), z.number().int().min(0).max(1_000_000)).optional(),
  /** IDX-1604: opt-in. A Worker that passes the token cap has its current turn stopped and the person is asked. Absent = off. */
  runWatchPause: z.boolean().optional(),
  /** IDX-416 / IDX-636: macOS notification + Dock bounce when a chat needs him while he is not looking at it. Absent = on. */
  notifyAttention: z.boolean().optional(),
  /** IDX-416: the notification plays a sound (macOS Do Not Disturb silences it). Absent = off. */
  notifySound: z.boolean().optional(),
  /** Also notify when a reply finishes in a chat you are not looking at. A missing value means on. A stored false stays off. */
  notifyFinished: z.boolean().optional(),
  /** Banners for an approval. Absent = on. The master switch still has to be on. */
  notifyKindApproval: z.boolean().optional(),
  /** Banners for a question. Absent = on. */
  notifyKindQuestion: z.boolean().optional(),
  /** Banners for a failure. Absent = on. */
  notifyKindFailure: z.boolean().optional(),
  /** Banners for a usage limit. Absent = on. */
  notifyKindLimit: z.boolean().optional(),
  /** Banners for a worker that is waiting. Absent = on. */
  notifyKindWorker: z.boolean().optional(),
  /** Quiet hours, local clock, 0–23. Absent or null = off. The same hour on both sides is off. */
  notifyQuietStart: z.number().int().min(0).max(23).nullable().optional(),
  notifyQuietEnd: z.number().int().min(0).max(23).nullable().optional(),
  /** IDX-699: keep the Mac awake while chats work. Absent = KEEP_AWAKE.defaultMode (On power adapter only). */
  keepAwake: z.enum(KEEP_AWAKE.modes).optional(),
  /** ticket 1908: the key that opens Quick entry from any app, as the app writes keys ("ctrl+alt+space"). Absent = the default; null = no key. */
  quickEntryKey: z.string().max(40).refine(quickKeysAllowed, 'not a usable key').nullable().optional(),
  /** ticket 190: rule ids the user wants to be asked about every time ("Always ask for this kind"). */
  approvalAlwaysAsk: z.array(z.string().max(64)).max(100).optional(),
  /** IDX-739: per project, the held kinds (learn keys) the person told Bypass to stop asking for. Never secrets, spending or deletes outside. */
  approvalBypassAllowed: z.record(z.string().max(300), z.array(z.string().max(200)).max(100)).optional(),
  /** IDX-739: per project, the learn keys already offered once (never offered again). */
  approvalBypassOffered: z.record(z.string().max(300), z.array(z.string().max(200)).max(100)).optional(),
  /** IDX-209 Automation guard: agents may script other Mac apps (osascript). Absent = off (new installs). */
  agentsControlMacApps: z.boolean().optional(),
  /** IDX-342: a running sub-agent's chip shows a short model-written progress line (Claude). Absent or true = on; applies to chats started after the change. */
  agentProgressSummaries: z.boolean().optional(),
  /** IDX-1566: Claude chats start with `--chrome` (Claude in Chrome). Absent or false = off; applies to chats started or resumed after the change. */
  claudeChrome: z.boolean().optional(),
  /** IDX-357: `!` shell mode in the message box. Absent or true = on. */
  shellMode: z.boolean().optional(),
  /** Ticket 359: vim keys in the message box. Absent or false = off. */
  composerVim: z.boolean().optional(),
  /** IDX-357: the first-use explanation was accepted. */
  shellModeExplained: z.boolean().optional(),
  /** IDX-422: after a restart, chats that were working carry on by themselves. Absent = off. */
  autoContinueInterrupted: z.boolean().optional(),
  /** IDX-1899: after a passing error (busy service, network) the chat carries on by itself, at most twice. Absent or true = on. */
  retryPassingErrors: z.boolean().optional(),
  /** IDX-897: a chat that hits a usage limit continues once at the reset by itself (LIMIT_CARD.resume). Absent = on. Kept so an old value still parses. The continue mode below decides; this switch no longer arms a wait. */
  limitAutoContinue: z.boolean().optional(),
  /** When a usage limit hits: ask, or follow the project's fallback order. Absent = ask. */
  limitContinueMode: z.enum(['ask', 'auto']).optional(),
  /** Per project, ask or automatic. A project not listed follows limitContinueMode. */
  limitOnHitByProject: z.record(z.string().max(64), z.enum(['ask', 'auto'])).optional(),
  /** Per project, the ordered fallback (wait, another account, another agent). At most eight steps. Empty = wait on this account when automatic. */
  limitFallbackByProject: z.record(z.string().max(64), z.array(z.union([
    z.object({ kind: z.literal('wait') }),
    z.object({ kind: z.literal('account'), profileId: z.string().min(1).max(64) }),
    z.object({ kind: z.literal('agent'), agent: z.string().min(1).max(32), profileId: z.string().min(1).max(64).optional() }),
  ])).max(8)).optional(),
  /** IDX-422: per-project override of autoContinueInterrupted (true = on, false = off); a project not listed follows the setting. */
  autoContinueByProject: z.record(z.string().max(64), z.boolean()).optional(),
  /** IDX-547: master switch for the Working rules pack. Absent or true = on; false sends nothing. */
  workingRulesEnabled: z.boolean().optional(),
  /** IDX-547: the user's layer: per rule id, on/off and edited text. Absent = built-in. */
  workingRules: z.record(z.string().max(64), WorkingRuleOverride).optional(),
  /** IDX-547: per-project layer (project id -> rule id -> override); wins over the user's layer. */
  workingRulesByProject: z.record(z.string().max(64), z.record(z.string().max(64), WorkingRuleOverride)).optional(),
  /** IDX-509: the user's layer for templates and instructions (item id -> text). Working-rule texts stay in `workingRules`. */
  layeredDefaults: z.record(z.string().max(100), z.string().max(8000)).optional(),
  /** IDX-509: per-project layer (project id -> item id -> text); wins over the user's layer. Kept in IDX's own data, never in the project folder. */
  layeredDefaultsByProject: z.record(z.string().max(64), z.record(z.string().max(100), z.string().max(8000))).optional(),
  /** Ticket 487: master switch for writing notes for agents into projects. Absent = off. */
  intelFilesEnabled: z.boolean().optional(),
  /** Ticket 487: what the app added per project (project id -> record); removal reads this and nothing else. */
  intelFiles: z.record(z.string().max(64), z.object({
    /** The file in the project folder that got the block. */
    file: z.string().max(64),
    /** true: the app created the file; false: the block was appended to the person's own file. */
    created: z.boolean(),
    at: z.number(),
  })).optional(),
  /**
   * Ticket 1747 (phase 1a): the sidebar prefs the HOST owns. A window keeps a local copy only for its first paint (`UI_HOST_PREFS` in
   * config-control.ts maps each window pref to its key here). Absent = the default; null = the default for a pref that can be unset.
   */
  uiSidebarItems: z.record(z.string().max(64), z.boolean()).optional(),
  uiSidebarFolds: z.record(z.string().max(64), z.boolean()).optional(),
  uiNestFolds: z.record(z.string().max(128), z.boolean()).optional(),
  uiSidebarSectionOrder: z.array(z.string().max(32)).max(8).optional(),
  uiChatOrder: z.enum(['recent', 'created']).nullable().optional(),
  uiChatListPerProject: z.number().int().min(0).max(1000).nullable().optional(),
  uiChatsSectionShown: z.number().int().min(0).max(1000).nullable().optional(),
  uiChatIdleHideHours: z.number().int().min(0).max(100_000).nullable().optional(),
  uiProjectQuietDays: z.number().int().min(0).max(100_000).nullable().optional(),
  uiCliMarkColour: z.boolean().nullable().optional(),
  uiShowRowModel: z.boolean().nullable().optional(),
  uiRowLine: z.boolean().nullable().optional(),
  /** The sections the person made in the chat list: name, open, and the chats in it. */
  uiChatSections: z.array(z.object({ id: z.string().min(1).max(64), name: z.string().max(40), open: z.boolean(), chatIds: z.array(z.string().max(128)).max(2000) })).max(30).optional(),
  /** A project's chosen colour slot (project id -> slot). */
  uiAccentByProject: z.record(z.string().max(64), z.number().int().min(1).max(16)).optional(),
  /** Set once the window's older local copy of these prefs was handed to the host (the import never runs twice). */
  uiPrefsImported: z.boolean().optional(),
});
export type HostSettings = z.infer<typeof HostSettings>;

/** IDX-157: one live process group IDX started (Settings ▸ Diagnostics ▸ Running now). Never content. */
export const RunningProcess = z.object({
  pid: z.number().int(),
  kind: z.enum(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'agy', 'probe', 'pty', 'other']),
  sessionId: z.string().optional(),
  title: z.string().optional(),
  projectName: z.string().optional(),
  /** Resident memory of every process in the group (the CLI plus its children). */
  rssBytes: z.number().nonnegative(),
  processCount: z.number().int().nonnegative(),
  startedAt: z.number(),
  /** Chats: time since last use; absent for probes and terminals. */
  idleMs: z.number().nonnegative().optional(),
  /** Chats: why it keeps running now (working, waiting for you…); absent = it stops once idle. */
  busy: z.string().optional(),
  /** IDX-1567: the CLI version the host knew when this process started; absent = not known. */
  startedVersion: z.string().optional(),
});
export type RunningProcess = z.infer<typeof RunningProcess>;
export const RunningProcesses = z.object({
  /** Chat CLIs and model probes (terminal shells are summed in `terminals`). */
  processes: z.array(RunningProcess),
  terminals: z.object({ count: z.number().int().nonnegative(), rssBytes: z.number().nonnegative() }),
  totalRssBytes: z.number().nonnegative(),
  /** The idle stop in effect (minutes, 0 = never) and the live cap. */
  idleStopMinutes: z.number().nonnegative(),
  maxLive: z.number().int().positive(),
  /** IDX-164: where those two come from. `automatic` = the idle time follows free memory (the user picked no number). */
  budget: z.object({
    automatic: z.boolean(),
    pressure: z.enum(['normal', 'warn', 'critical']),
    totalBytes: z.number().nonnegative(),
    availableBytes: z.number().nonnegative(),
    perChatBytes: z.number().nonnegative(),
    /** maxLive x perChatBytes: what the limit may use. */
    maxBytes: z.number().nonnegative(),
    /** IDX-1446: Claude terminal tabs open now; each takes one place of the limit (`maxLive` is what is left for chats). */
    agentTerminals: z.number().int().nonnegative().optional(),
  }),
});
export type RunningProcesses = z.infer<typeof RunningProcesses>;
/** IDX-1567: the version a running chat's CLI started with and the newer one installed since. Null = unknown (never a guess). */
export const RunningVersion = z.object({ agent: z.string().nullable(), started: z.string().nullable(), newer: z.string().nullable() });
export type RunningVersion = z.infer<typeof RunningVersion>;
export const ReleaseResult = z.object({ stopped: z.boolean(), reason: z.string().optional() });
export type ReleaseResult = z.infer<typeof ReleaseResult>;

/** Where the `claude` CLI was found (IDX-46 resolution order). */
export const ClaudeCliSource = z.enum(['setting', 'env', 'login-shell', 'common']);
export type ClaudeCliSource = z.infer<typeof ClaudeCliSource>;

/** IDX-47 pre-flight: is Claude Code installed, which version, and is it signed in. */
export const ClaudeCheck = z.object({
  found: z.boolean(),
  path: z.string().optional(),
  source: ClaudeCliSource.optional(),
  /** `claude --version`, e.g. "2.1.295". */
  version: z.string().optional(),
  /** From `claude auth status --json`; null when it could not be determined. */
  signedIn: z.boolean().nullable(),
  authMethod: z.string().optional(),
  /** The Settings / env path that was set but is not an executable (another source was used, or none). */
  ignoredPath: z.string().optional(),
  /** Every location looked at, in order (for "where did you look?"). */
  tried: z.array(z.string()),
  /** Why the binary was unusable or the check failed, in words. */
  error: z.string().optional(),
});
export type ClaudeCheck = z.infer<typeof ClaudeCheck>;

/**
 * The environment every child of the host starts from (Dock launch fix): where its PATH came from and how long the
 * login-shell probe took. Variable names only, never values (PATH aside, which is shown in Settings / Diagnostics).
 */
export const ShellEnvStatus = z.object({
  /** `login-shell` = `$SHELL -ilc env` answered; `fallback` = it failed or timed out, common dirs were prepended. */
  source: z.enum(['login-shell', 'fallback']),
  shell: z.string(),
  /** The PATH children now get. */
  path: z.string(),
  resolvedAt: z.number(),
  durationMs: z.number().nonnegative(),
  timedOut: z.boolean(),
  /** Why the login shell gave no env (fallback only). */
  error: z.string().optional(),
  /** Names taken from (or changed by) the login shell. */
  imported: z.array(z.string()),
});
export type ShellEnvStatus = z.infer<typeof ShellEnvStatus>;

/** IDX-38: how the `gemini` CLI is signed in, detected without reading any token (env + Gemini settings' selected type). */
export const GeminiAuth = z.enum(['api-key', 'google-login', 'vertex', 'gateway', 'none']);
export type GeminiAuth = z.infer<typeof GeminiAuth>;

/** IDX-38 pre-flight for Gemini: installed? version? signed in how? (`agy` is reported for the terminal fallback.) */
export const GeminiCheck = z.object({
  found: z.boolean(),
  path: z.string().optional(),
  source: ClaudeCliSource.optional(),
  /** `gemini --version`, e.g. "0.63.0". */
  version: z.string().optional(),
  auth: GeminiAuth,
  /** Where the sign-in was found, in words (e.g. "GEMINI_API_KEY in the Gemini profile"). */
  authDetail: z.string().optional(),
  /** Antigravity CLI (`agy`) is installed: Gemini can still open in the terminal. */
  agyFound: z.boolean(),
  /**
   * IDX-70: the Antigravity pre-flight. `chat` = this profile's agy chats run in the chat view (business sign-in);
   * `terminal` = they open in the terminal (personal Google account: Google does not support agy inside other apps on
   * consumer plans). `signedIn` comes from `agy models` (no sign-in flow); absent = unknown.
   */
  agy: z.object({
    path: z.string().optional(),
    version: z.string().optional(),
    where: z.enum(['chat', 'terminal']),
    signedIn: z.boolean().optional(),
  }).optional(),
  ignoredPath: z.string().optional(),
  tried: z.array(z.string()),
  error: z.string().optional(),
});
export type GeminiCheck = z.infer<typeof GeminiCheck>;

/** IDX-458: how Grok is signed in. Read from the environment and the presence of `~/.grok/auth.json` only (the file is never opened). */
export const GrokAuth = z.enum(['api-key', 'login', 'none']);
export type GrokAuth = z.infer<typeof GrokAuth>;

/** IDX-458 pre-flight for Grok Build: installed? version? signed in (as far as it can be known without opening a token)? */
export const GrokCheck = z.object({
  found: z.boolean(),
  path: z.string().optional(),
  source: ClaudeCliSource.optional(),
  /** `grok --version`, e.g. "0.2.99". */
  version: z.string().optional(),
  auth: GrokAuth,
  authDetail: z.string().optional(),
  tried: z.array(z.string()),
  error: z.string().optional(),
});
export type GrokCheck = z.infer<typeof GrokCheck>;

/** IDX-459 pre-flight for Cursor: installed? which binary? signed in? (`cursor-agent status`, never a login, never a token read.) */
export const CursorCheck = z.object({
  found: z.boolean(),
  path: z.string().optional(),
  /** The binary name found (`cursor-agent` or `agent`), so the hint names the right command. */
  binary: z.string().optional(),
  source: ClaudeCliSource.optional(),
  /** `cursor-agent --version`, a build id such as "2026.01.23-916f423". */
  version: z.string().optional(),
  /** CURSOR_API_KEY set in the account's env counts as signed in (key itself never read here). */
  signedIn: z.boolean().optional(),
  signInHint: z.string().optional(),
  ignoredPath: z.string().optional(),
  tried: z.array(z.string()),
  error: z.string().optional(),
});
export type CursorCheck = z.infer<typeof CursorCheck>;

/**
 * IDX-969 pre-flight for Kimi Code: installed? version? signed in? Same shape as the Cursor one. `kimi` has no status command, so
 * `signedIn` comes from whether Kimi's own config holds a provider key or a saved login (presence only; the key is never read or sent).
 */
export const KimiCheck = CursorCheck;
/**
 * IDX-1167 pre-flight for Codex: installed? version? signed in? Same shape as the Cursor one. `signedIn` comes from `codex login status` (exit 0 = signed in;
 * a read-only command, never a sign-in). `tooOld` = a version below `CODEX_CLI.minVersion` ("Update Codex to use it in IDX").
 */
export const CodexCheck = CursorCheck.extend({ tooOld: z.boolean().optional() });
export type CodexCheck = z.infer<typeof CodexCheck>;

/**
 * IDX-1167 (safety follow-up): what the Codex gate says now. `verified` = a live check is recorded for the installed build. `blocked` = reasons the
 * owner's own Codex setup could act with no IDX approval (allow rules, MCP tools); every mode that writes is refused while any exists.
 * `modes` is the list the Mode menu is built from (plus `blocked:<kind>` markers). Read only; nothing here starts Codex.
 */
export const CodexSafety = z.object({
  enabled: z.boolean(),
  verified: z.boolean(),
  verifiedVersion: z.string().optional(),
  installedVersion: z.string().optional(),
  blocked: z.array(z.object({ kind: z.enum(['rules', 'mcp']), reason: z.string(), detail: z.string().optional() })),
  modes: z.array(z.string()),
  /** Why the live check was not recorded (`codex.verify` only). */
  problems: z.array(z.string()).optional(),
});
export type CodexSafety = z.infer<typeof CodexSafety>;
export type KimiCheck = CursorCheck;

/**
 * IDX-970 pre-flight for OpenCode: installed? version? Same shape as the Cursor one. `opencode` has no status command and its free models need no
 * sign-in, so `signedIn` is never set; a missing provider key shows up as an error on send.
 */
export const OpenCodeCheck = CursorCheck;
export type OpenCodeCheck = CursorCheck;

/** IDX-971 pre-flight for DeepSeek Harness (preview): installed? version? is a DeepSeek key in sight? Only `--version` runs; the key's content is never read. */
export const DshCheck = z.object({
  found: z.boolean(),
  path: z.string().optional(),
  source: ClaudeCliSource.optional(),
  /** `dsh --version`, e.g. "0.2.2-rc.1". */
  version: z.string().optional(),
  /** DEEPSEEK_API_KEY is set, or the harness's credentials file exists. Existence only. */
  keyFound: z.boolean(),
  /** The Settings switch (off until the person turns it on). */
  enabled: z.boolean(),
  tried: z.array(z.string()),
  error: z.string().optional(),
});
export type DshCheck = z.infer<typeof DshCheck>;

/** IDX-547: one working rule as resolved for a scope (Settings ▸ Working rules). */
export const WorkingRuleView = z.object({
  id: z.string(), title: z.string(), summary: z.string(),
  on: z.boolean(), text: z.string(), defaultText: z.string(), defaultOn: z.boolean(),
  source: z.enum(['built-in', 'user', 'project']), edited: z.boolean(),
});
export type WorkingRuleView = z.infer<typeof WorkingRuleView>;
export const WorkingRulesState = z.object({
  /** The master switch. */
  enabled: z.boolean(),
  rules: z.array(WorkingRuleView),
  /** The exact text that would be sent now (empty = nothing). */
  pack: z.string(),
});
export type WorkingRulesState = z.infer<typeof WorkingRulesState>;
/** IDX-509: one layered item as resolved for a scope (Settings ▸ Working rules ▸ Defaults and overrides). */
export const LayeredItemView = z.object({
  id: z.string(), kind: z.enum(['rules', 'templates', 'instructions']), title: z.string(), summary: z.string(),
  text: z.string(), defaultText: z.string(),
  source: z.enum(['project', 'user', 'remote', 'built-in']),
  layers: z.array(z.enum(['project', 'user', 'remote', 'built-in'])),
  edited: z.boolean(),
  /** The text this scope's own layer holds (absent = none). */
  ownText: z.string().optional(),
  /** What applies without this scope's layer: for a project the user/remote/built-in text, for the user layer the remote/built-in text. */
  inheritedText: z.string(),
});
export type LayeredItemView = z.infer<typeof LayeredItemView>;
export const LayeredDefaultsState = z.object({
  /** Labs switch state for this scope (templates and instructions apply only when true). */
  on: z.boolean(),
  items: z.array(LayeredItemView),
});
export type LayeredDefaultsState = z.infer<typeof LayeredDefaultsState>;
/** IDX-547: what one chat got (or will get): the chat's disclosure. */
export const ChatRules = z.object({
  channel: z.enum(['system-prompt', 'first-turn', 'none']),
  /** Nothing is sent: switched off, or no rule is on. */
  enabled: z.boolean(),
  /** What was actually handed to the CLI; absent until it happened. */
  sent: z.object({ at: z.number(), text: z.string(), ruleIds: z.array(z.string()) }).optional(),
  /** What would be sent now, if nothing was sent yet. */
  pending: z.string(),
});
export type ChatRules = z.infer<typeof ChatRules>;

/** Ticket 487: one file a write would touch, with the exact lines that go out and come in. */
export const IntelFilePlan = z.object({
  where: z.enum(['project', 'data']),
  /** `AGENTS.md` for the project file; the full path for a file in the app's data folder. */
  path: z.string(),
  action: z.enum(['create', 'append', 'update', 'unchanged', 'blocked']),
  reason: z.string().optional(),
  removed: z.array(z.string()),
  added: z.array(z.string()),
  /** Rough size of the text this file would add. */
  tokens: z.number(),
});
export type IntelFilePlan = z.infer<typeof IntelFilePlan>;
export const IntelPreview = z.object({
  projectId: z.string(),
  name: z.string(),
  files: z.array(IntelFilePlan),
  /** Nothing can be written: the project file is blocked. */
  blocked: z.boolean(),
});
export type IntelPreview = z.infer<typeof IntelPreview>;
export const IntelRemoveResult = z.object({
  /** Projects that were cleaned. */
  projects: z.array(z.string()),
  /** Notes the person should see (a file kept because it holds their own text; a marker that could not be paired). */
  notes: z.array(z.string()),
});
export type IntelRemoveResult = z.infer<typeof IntelRemoveResult>;
