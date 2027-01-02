/**
 * The single SessionDriver contract shared by the host (consumer) and every adapter (implementer).
 * Lives in @idx/protocol so neither side depends on the other. Derived from the Claude Agent SDK
 * 0.3.296 types; see docs/superpowers/plans/2026-10-11-B-adapter-claude.md for the rationale.
 */
import type { EventEmitter } from 'node:events';
import type { PermissionModeId } from './config.js';
import type { CliLoaded, ContextMap, LiveUsage } from './schemas/entities.js';

export type SessionStatus = 'idle' | 'working' | 'needs_you' | 'done' | 'error';
export type AttentionKind = 'permission' | 'question' | 'done' | 'error';
/**
 * IDX permission modes, one per SDK 0.3.296 `PermissionMode`:
 * ask→default, accept-edits→acceptEdits, plan→plan, auto→auto, dont-ask→dontAsk, bypass→bypassPermissions.
 * Order and labels live in config (`PERMISSION_MODES`).
 */
export type IdxPermissionMode = PermissionModeId;

export interface FileChange { path: string; add: number; del: number }

/** ticket 271: an image a tool returned, kept as a file (never as base64 in the chat record). */
export interface ToolImage { path: string; mime: string }

export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; path: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean; /** IDX-1656: the output so far of a command that is still running; the step stays open and the real result replaces it. */ streaming?: boolean; /** ticket 243 */ data?: unknown; /** ticket 271: pictures the tool returned (a Read of a PNG, a screenshot), saved as files in IDX's image folder. */ images?: ToolImage[] }
  | { type: 'thinking'; text: string }
  /** ticket 1380: `model` = the model that ran the turn (stamped by the host; see schemas WorkedPart). */
  | { type: 'worked'; durationMs: number; toolCount: number; model?: string }
  /** IDX-30: tokens, time and cost of the turn (see schemas UsagePart). */
  | { type: 'usage'; inputTokens: number; outputTokens: number; durationMs: number; costUsd: number | null; totalCostUsd: number | null; totalTokens: number;
      /** IDX-505: model calls in the turn, and the prompt size of the last one (see schemas UsagePart). */ calls?: number; lastInputTokens?: number; /** IDX-662 */ cliDurationMs?: number;
      /** IDX-155: the model that answered (as the CLI reported it); the host stamps `profileId` and fills a missing model. */
      model?: string; /** IDX-496: reported apart; absent = the CLI did not say. */ cacheReadTokens?: number; cacheWriteTokens?: number; /** IDX-626 */ cacheTtl?: '5m' | '1h'; reasoningTokens?: number; /** ticket 166: the chat's chip value when the turn started. */ requestedModel?: string; profileId?: string; /** ticket 202 */ effort?: EffortId; fastMode?: boolean; outputStyle?: string }
  /** `diff` is set by the host once it holds before/after snapshots for this turn. */
  | { type: 'files_changed'; files: FileChange[]; diff?: boolean | undefined }
  /** IDX-63: "Updated from terminal" marker; `count` = messages the terminal added (see schemas SyncedPart). */
  | { type: 'synced'; source: 'terminal' | 'self'; count: number }
  | TaskPartShape
  | NoticePartShape
  | { type: 'context'; usedTokens: number; maxTokens: number; percentage: number };

export type TaskStatusShape = 'running' | 'completed' | 'failed' | 'stopped';
export interface TaskPartShape {
  type: 'task';
  taskId: string;
  toolUseId?: string | undefined;
  taskType: string;
  subagentType?: string | undefined;
  description: string;
  /** IDX-1404: see TaskPart.purpose. */
  purpose?: string | undefined;
  status: TaskStatusShape;
  background: boolean;
  startedAt: number;
  endedAt?: number | undefined;
  tokens?: number | undefined;
  toolUses?: number | undefined;
  durationMs?: number | undefined;
  lastTool?: string | undefined;
  summary?: string | undefined;
  outputFile?: string | undefined;
  error?: string | undefined;
  parentTaskId?: string | undefined;
  detached?: boolean | undefined;
  pid?: number | undefined;
  exitUnknown?: boolean | undefined;
  /** IDX-237: see TaskPart.workflow. */
  workflow?: WorkflowFactsShape | undefined;
  /** IDX-1886: see TaskPart.monitor / persistent. */
  monitor?: boolean | undefined;
  persistent?: boolean | undefined;
}
export interface WorkflowFactsShape {
  name?: string | undefined;
  runId?: string | undefined;
  phases?: { title: string; detail?: string | undefined }[] | undefined;
  transcriptDir?: string | undefined;
  scriptPath?: string | undefined;
}
export interface NoticePartShape {
  type: 'notice';
  kind: 'task_done' | 'compact' | 'hook' | 'limit' | 'info' | 'stopped';
  title: string;
  /** IDX-1886: see NoticePart.cleared / orphan / agent. */
  cleared?: boolean | undefined;
  /** IDX-1888: see NoticePart.goal. */
  goal?: { state: 'set' | 'progress' | 'met' | 'failed' | 'cleared'; condition: string; reason?: string | undefined } | undefined;
  orphan?: boolean | undefined;
  agent?: boolean | undefined;
  detail?: string | undefined;
  tone?: 'info' | 'warning' | 'error' | undefined;
  taskId?: string | undefined;
  preTokens?: number | undefined;
  postTokens?: number | undefined;
  limitStatus?: string | undefined;
  resetsAt?: number | undefined;
  /** ticket 1380: on a "Model changed to …" notice, the model id the chat changed to (see schemas NoticePart). */
  switchedModel?: string | undefined;
  /** ticket 1380: the model the chat's last reply ran on before that change. */
  switchedFrom?: string | undefined;
}
/** IDX-62: transient activity (schemas Activity). */
export type ActivityShape =
  | { kind: 'none' }
  | { kind: 'compacting' }
  | { kind: 'retry'; attempt: number; maxRetries: number; delayMs: number; error?: string | undefined }
  /** IDX-839: a working CLI's own note about a quiet turn (its status `detail` while working). */
  | { kind: 'note'; text: string };

/**
 * id rules: user = IDX uuid (also the SDKUserMessage.uuid); assistant = Anthropic message.id;
 * tool = `tool:<tool_use_id>`; turn summary (worked/files_changed) = `turn:<result.uuid>`, role 'system'.
 * 'message' events are UPSERTS by id (assistant messages grow block by block).
 */
export interface DriverMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  parts: Part[];
  ts: number;
  /** True while a streamed message is still growing; the host broadcasts but does not persist partials. */
  partial?: boolean | undefined;
  /**
   * IDX-63: a user message sent while a turn runs, waiting to be folded into it (terminal "queued"). The host
   * broadcasts it but does not persist it; once delivered the driver re-emits it without the flag.
   */
  queued?: boolean | undefined;
  /** IDX-199: with `queued`: 'now' was sent as Send now (default 'next'). */
  queuedAs?: 'next' | 'now' | undefined;
  /** IDX-505: with `queued`, for an agent with its own queue (Grok): how many queued messages are ahead of this one (0 = runs next). Re-emitted whenever the agent reports a change. */
  queuePosition?: number | undefined;
  /** IDX-62: a subagent's own step; the Agent tool call it runs under. */
  parentToolUseId?: string | undefined;
  /** IDX-1886: the CLI's own fields say this reply is not a usage limit, so its words are never read as one. Not stored. */
  limitRuledOut?: boolean | undefined;
}

export type PermissionResolution = 'allow' | 'deny' | 'always' | 'cancelled';

/** IDX-234: an MCP server's request for input (SDK `ElicitationRequest`), as the driver reports it. */
export interface DriverElicitation {
  serverName: string;
  message: string;
  mode: 'form' | 'url';
  url?: string | undefined;
  elicitationId?: string | undefined;
  /** JSON Schema of the requested fields (form mode). */
  requestedSchema?: Record<string, unknown> | undefined;
  /** The server's own order of the schema's properties, when the SDK knows it. */
  propertyOrder?: string[] | undefined;
}
export type DriverElicitationValue = string | number | boolean | string[];

export interface DriverPermission {
  /** IDX-234: set when this is an MCP elicitation, not a tool approval. */
  elicitation?: DriverElicitation | undefined;
  id: string;
  sessionId: string;
  tool: string;
  input: Record<string, unknown>;
  suggestions: unknown[];
  toolUseId: string;
  title?: string | undefined;
  description?: string | undefined;
  displayName?: string | undefined;
  blockedPath?: string | undefined;
  decisionReason?: string | undefined;
  allowAlways: boolean;
  defaultToNo: boolean;
  isQuestion: boolean;
  /** IDX-1736 (Claude Auto mode): the mode's own safety check did not run for this call; only the person answers it (no timer, no "always"). */
  autoModeUnchecked?: boolean | undefined;
  /** ticket 1921: the helper (sub-agent) that asks, by its own task line. Absent = the chat's main agent, or a CLI that does not say. */
  worker?: string | undefined;
}

export type PermissionAnswer =
  | {
      decision: 'allow';
      updatedInput?: Record<string, unknown> | undefined;
      answers?: Record<string, string | string[]> | undefined;
      response?: string | undefined;
      /** Also switch the session to this mode (plan approval). Sent as an SDK `setMode` permission update. */
      mode?: IdxPermissionMode | undefined;
    }
  | { decision: 'always' }
  | { decision: 'deny'; message?: string | undefined }
  /** IDX-234: the answer to an MCP elicitation (MCP `ElicitResult`). Never produced by a rule or a timer. */
  | { decision: 'elicitation'; action: 'accept' | 'decline' | 'cancel'; content?: Record<string, DriverElicitationValue> | undefined };

/** Ticket 1750: a stop named by the driver (a refused prompt). The card picks on this, never on the words of `detail`. */
export interface DriverStop { kind: 'refusal'; model?: string | undefined }
export interface StatusEvent { status: SessionStatus; attention?: AttentionKind | undefined; detail?: string | undefined; stop?: DriverStop | undefined }
export interface DeltaEvent { messageId: string; kind: 'text' | 'thinking'; text: string }
export interface InitInfo {
  providerSessionId: string;
  model: string;
  permissionMode: string;
  claudeCodeVersion: string;
  slashCommands: string[];
  terminalSlashCommands: string[];
  capabilities: string[];
  /** ticket 202 (Claude system/init): the output style and fast-mode state the CLI reports. */
  outputStyle?: string | undefined;
  fastModeState?: 'off' | 'cooldown' | 'on' | undefined;
  fastModeDisabledReason?: string | undefined;
}
/** ticket 202: a chat's Claude-only knobs (SDK effort, fast mode, output style); absent = the CLI's own default. */
export type EffortId = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export interface ChatOptions { effort?: EffortId | undefined; fastMode?: boolean | undefined; outputStyle?: string | undefined; /** IDX-557: Grok context window in tokens (256000 or 500000). */ contextWindow?: 256000 | 500000 | undefined; /** ticket 2009: Claude `autoCompactWindow`; applied at launch only. */ autoCompactWindow?: number | undefined }
/** ticket 202: what the running CLI reports about those knobs (system/init + initializationResult). */
export interface ChatOptionsInfo {
  outputStyle?: string | undefined;
  availableOutputStyles: string[];
  fastModeState?: 'off' | 'cooldown' | 'on' | undefined;
  fastModeDisabledReason?: string | undefined;
  effort?: EffortId | null | undefined;
}
export interface ModelOption {
  value: string;
  /** ticket 202 (SDK ModelInfo): the model takes an effort level / has a fast mode. Absent = not reported = not offered. */
  supportsEffort?: boolean | undefined;
  effortLevels?: EffortId[] | undefined;
  supportsFastMode?: boolean | undefined;
  /** Ticket 499 (Grok): the model the CLI started on, i.e. what the Auto row runs. Not a default row: it stays an ordinary model in the list. */
  cliDefault?: boolean | undefined;
  displayName: string;
  description: string;
  supportsAutoMode: boolean;
  /** Canonical id the alias resolves to, when the CLI reports it. */
  resolvedModel?: string | undefined;
}
/** One MCP server as the Claude CLI reports it (SDK `mcpServerStatus()`); read-only (audit Later: Settings ▸ Connections). */
export interface McpServerInfo {
  name: string;
  /** connected | failed | needs-auth | pending | disabled (an open set: newer CLIs may add states). */
  status: string;
  /** Where it is configured: user, project, local, plugin, claudeai, managed… (absent on older CLIs). */
  scope?: string | undefined;
  toolCount: number;
  /** A few tool names, for the server's row (the first `MCP.toolNamesMax`). */
  toolNames?: string[] | undefined;
  error?: string | undefined;
  serverVersion?: string | undefined;
}
export interface CommandInfo { name: string; description: string; argumentHint: string; terminalOnly: boolean }
export interface HandoffInfo { providerSessionId: string; command: string; args: string[]; cwd: string }
export interface RewindOutcome {
  canRewind: boolean;
  error?: string | undefined;
  filesChanged: string[];
  insertions: number;
  deletions: number;
}

/** Never emit an event named `error` (Node throws without a listener); failures use `failure`. */
export type DriverEvents = {
  message: [DriverMessage];
  delta: [DeltaEvent];
  permission: [DriverPermission];
  permissionResolved: [{ id: string; resolvedAs: PermissionResolution }];
  status: [StatusEvent];
  providerSession: [{ providerSessionId: string }];
  init: [InitInfo];
  commands: [CommandInfo[]];
  /** IDX-401: the CLI's own predicted next messages for the turn that just ended (Claude `prompt_suggestion`). Optional: a CLI that offers none never emits it. */
  suggestions: [string[]];
  checkpoint: [{ messageId: string; checkpointId: string }];
  paused: [HandoffInfo];
  failure: [{ message: string; code?: string | undefined }];
  /**
   * Emitted synchronously before a file tool writes `path` (absolute). Listeners must finish their
   * work (e.g. snapshot the old content) before returning. Optional: drivers without hooks never emit it.
   */
  fileWillChange: [{ path: string; toolUseId: string }];
  /** IDX-209: an agent tried to script other Mac apps (osascript); `blocked` = the Automation guard stopped it. Claude only. */
  automationAttempt: [{ command: string; blocked: boolean }];
  /**
   * IDX-916: a Bypass chat ran a risky tool call without asking (Claude: judged in IDX's PreToolUse callback, which never holds it
   * unless the person set that kind to Hold and ask). The host reports it (chat line, phone alert, email). Optional: Claude only;
   * other CLIs ask IDX, which reports it there.
   */
  /** IDX-1729: Run without asking let a kill through that IDX could not evaluate against its own processes: a quiet audit row only, no notice. */
  selfKillUnsure: [{ tool: string; input: unknown; toolUseId?: string | undefined }];
  bypassRan: [{ tool: string; input: unknown; toolUseId?: string | undefined; notices: ReadonlyArray<{ category: string; key: string; reason: string; ruleId: string }> }];
  /** IDX-63: a queued user message was withdrawn before delivery (cancel/edit, pause); the host drops it. */
  messageRemoved: [{ id: string }];
  /**
   * Ticket 1869: a steered message the agent never took, because the person stopped the turn. The host pauses it in the chat. `maybeRead`
   * (ticket 1956): the CLI had it and nothing proves the agent did or did not read it. Optional: only drivers that steer emit it.
   */
  messageReturned: [{ id: string; text: string; images: string[]; maybeRead?: boolean | undefined }];
  /** IDX-62: transient activity (retrying, compacting, cleared). Optional: drivers that know none never emit it. */
  activity: [ActivityShape];
  /** IDX-404: tokens reported so far for the running turn (Claude: the API's message_start / message_delta usage). Optional: a CLI that streams none never emits it. */
  turnUsage: [LiveUsage];
  /** IDX-1595: one model reply's own usage as the CLI streams it (Claude: every `assistant` message, main thread or helper). Optional; a message streams on several lines, so the same `messageId` repeats and the last, largest figure wins in the ledger. */
  apiUsage: [ApiUsage];
  /** IDX-1886: the CLI says a turn is still going (a long tool's heartbeat, a helper's retry). Optional. */
  alive: [];
  /** IDX-78: the CLI's own usage report (Claude `rate_limit_event.rate_limit_info`, passed as received). Optional. */
  usage: [unknown];
  /** IDX-78: the CLI's account (Claude SDK `accountInfo()`: email, organization, subscriptionType…; never a token). Optional. */
  account: [Record<string, unknown>];
};

/** IDX-1595: one model reply's usage. A figure the CLI did not report is absent, never 0. */
export interface ApiUsage {
  messageId: string;
  model?: string | undefined;
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  cacheWriteTokens?: number | undefined;
  cacheWrite1hTokens?: number | undefined;
  cacheReadTokens?: number | undefined;
  /** Set when a helper (sub-agent) made the reply: the tool call that started it. */
  helperId?: string | undefined;
}

/** ticket 1919: what an app-started worker does not load: the person's plugins and these of their MCP servers. */
export interface LeanLaunch { plugins: readonly string[]; mcpServers: readonly string[] }

export interface StartOptions {
  /** ticket 1919 (Claude): set for a worker only. */
  lean?: LeanLaunch | undefined;
  cwd: string;
  mode: IdxPermissionMode;
  model?: string | undefined;
  profileEnv: Record<string, string>;
  /**
   * IDX-68: inherited variables the account removes from the CLI's env (e.g. a shell ANTHROPIC_API_KEY that would
   * otherwise outrank a subscription login). Applied after the base env, before `profileEnv`.
   */
  envUnset?: readonly string[] | undefined;
  /** IDX-287: a file of MCP servers shared from the user's own setup, passed to Claude Code as `--mcp-config`. */
  mcpConfig?: string | undefined;
  /** IDX-63: thinking display (`--thinking-display`); omitted = the CLI's own default (empty thinking blocks). */
  thinkingDisplay?: 'summarized' | 'omitted' | undefined;
  /** ticket 202 (Claude): effort / fast mode / output style the chat starts with. */
  chatOptions?: ChatOptions | undefined;
  /** IDX-547 (Claude): the Working rules pack, appended to the system prompt (SDK `systemPrompt.append`). Other CLIs get it as `SendInput.context` on the first message. */
  rulesAppend?: string | undefined;
  /** IDX-1587 (Claude): built-in tools removed from this chat (SDK `disallowedTools`). A project's master chat loses the edit and shell tools. */
  disallowedTools?: readonly string[] | undefined;
  /**
   * IDX-1519 (Claude): the chat's running `total_cost_usd` as last stored, for a resume or fork. Claude Code restores the session's earlier
   * spend into a resumed call's totals, so the first reply's cost is its total minus this, not the whole total. Absent = 0 (a new chat).
   */
  priorTotalCostUsd?: number | undefined;
  /**
   * IDX-920 (Claude): the two read-only past-chat tools, built into the chat (an in-process MCP server, no extra process). Each takes the
   * tool's arguments and returns its answer text; the host checks the switches, the caps and removes secrets. Absent = the chat has no such tools.
   */
  pastChats?: PastChatTools | undefined;
  /**
   * IDX-1271: the app's own server (`idx`) for this chat, as a stdio program with the chat's id and token in its env, so a lead agent can
   * observe and direct workers. Claude takes it through the SDK; other agents later, one by one after a live check. Absent = not offered.
   */
  idxServer?: IdxServerSpec | undefined;
  /**
   * IDX-1736 (Claude, resume only): the person moved this chat to another account, so the CLI may continue a session started under another
   * sign-in (`--allow-account-switch`, CLI 2.1.341+; the driver leaves it out for an older or unknown CLI). Absent = the CLI's own check.
   */
  allowAccountSwitch?: boolean | undefined;
}
/** IDX-1271: how to start the app's MCP server for one chat. */
export interface IdxServerSpec {
  name: string; command: string; args: string[]; env: Record<string, string>;
  /** Tools that change nothing (reads), allowed without a card; every other tool of the server asks as usual. */
  readTools: string[];
}
/** IDX-1271 phase 2: the same server in ACP's `session/new` / `session/load` shape (stdio; env as name/value pairs). None = an empty list. */
export function acpMcpServers(spec: IdxServerSpec | undefined): Array<{ name: string; command: string; args: string[]; env: Array<{ name: string; value: string }> }> {
  if (!spec) return [];
  return [{ name: spec.name, command: spec.command, args: [...spec.args], env: Object.entries(spec.env).map(([name, value]) => ({ name, value })) }];
}
export interface PastChatTools {
  search(args: Record<string, unknown>): Promise<{ text: string; isError?: boolean | undefined }>;
  read(args: Record<string, unknown>): Promise<{ text: string; isError?: boolean | undefined }>;
}
export interface ResumeOptions extends StartOptions {
  providerSessionId: string; fork?: boolean | undefined;
  /** IDX-77 (Claude, with fork): continue from this transcript entry, not the newest (SDK `resumeSessionAt`). */
  resumeAt?: string | undefined;
}
export interface SendInput {
  text: string;
  imagePaths?: string[] | undefined;
  /** Stop the running turn (and any tool it runs), then send. */
  redirect?: boolean | undefined;
  /** IDX-199 Send now: the agent cuts the response it is writing and takes this next; a running tool finishes first. Needs `midTurnInput`. */
  now?: boolean | undefined;
  /**
   * IDX-357: background the agent should read before the text (the commands the user ran with `!`, already wrapped in a
   * system-reminder). Goes to the agent, never into the message the chat shows. Only drivers with `acceptsContext` take it.
   */
  context?: string | undefined;
  /**
   * IDX-1626: two or more messages the person sent separately (queued while a reply ran) that go to an agent taking ONE input per turn. Each keeps
   * its own thread row and its own pictures; `text` / `imagePaths` stay the first message's. Only the drivers that take one input read this, through
   * `buildBundle` (`@idx/protocol/send-bundle`); an agent that takes several messages gets them one `send` each.
   */
  bundle?: ReadonlyArray<{ text: string; imagePaths?: string[] | undefined; ts?: number | undefined }> | undefined;
}
/** IDX-63: Remote Control (phone access) of a running chat. */
export interface RemoteControlInfo { enabled: boolean; sessionUrl?: string | undefined }

/** IDX-1411: the host's ship-hold lookup for one chat: the reason a request is held, or null. */
export type ShipHoldCheck = (tool: string, input: unknown) => string | null;

export interface SessionDriver {
  readonly kind: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'acp' | 'shell';
  readonly sessionId: string;
  readonly events: EventEmitter<DriverEvents>;
  readonly status: SessionStatus;
  readonly providerSessionId: string | undefined;
  /**
   * ticket 1915: the CLI process is up. A failed turn leaves `status` 'error' with the process still running: settings still reach it, and it
   * is counted and idle-stopped like any other. Absent = up unless `status` is 'error'.
   */
  readonly running?: boolean | undefined;
  /**
   * IDX-199: the agent takes a message while a turn runs (Claude: the CLI folds it in at the next step). False/absent = it cannot
   * (Gemini ACP 0.64: a second `session/prompt` aborts the running one), so IDX holds the message until the turn ends.
   */
  readonly midTurnInput?: boolean | undefined;
  /**
   * IDX-505: the agent queues a second prompt sent mid-turn itself and runs it after the turn, without aborting the running one
   * (Grok `session/prompt`, real capture 24 Oct 2026). The host sends at once instead of holding; it cannot steer, so Send now is refused.
   */
  readonly queuesMidTurn?: boolean | undefined;
  /**
   * IDX-665: a CLI that keeps its own queue (Grok) gives back every prompt still waiting in it: the ids returned will never run as turns of their
   * own (each is cancelled the moment the CLI starts it, without a user message). The caller sends them again, together. Optional.
   */
  takeQueued?(): string[];
  /**
   * IDX-2065: takes one message handed to the running turn back from a CLI that cannot return it (Codex, OpenCode), so the app can send it again
   * in place of that turn. The CLI may keep its own copy. False = the agent already read it, or it is gone.
   */
  reclaimQueued?(messageId: string): boolean;
  /** IDX-357: takes `SendInput.context` (Claude, Gemini over ACP). */
  readonly acceptsContext?: boolean | undefined;
  /**
   * IDX-1411: the host's ship-hold check (the chat's hold on its own `git push` / `gh pr` writes, IDX-1166). A driver that keeps its own
   * "Always allow" memory or auto-approves a request itself calls it first: a held request always reaches the host as a 'permission' event.
   * Returns the reason, or null when not held.
   */
  setShipHold?(check: ShipHoldCheck): void;
  start(opts: StartOptions): Promise<void>;
  resume(opts: ResumeOptions): Promise<void>;
  send(input: SendInput): Promise<{ messageId: string }>;
  /** `redirect` (ticket 1869): the turn is cut so another message can follow; it is not the person's Stop. */
  interrupt(opts?: { redirect?: boolean }): Promise<void>;
  answerPermission(permissionId: string, answer: PermissionAnswer): void;
  setModel(model: string | undefined): Promise<void>;
  setMode(mode: IdxPermissionMode): Promise<void>;
  /** Ticket 499 (Grok): change the reasoning effort of the running CLI (ACP session/set_config_option); other CLIs have no such driver call. `null` goes back to the CLI default. */
  setChatOptions?(o: { effort?: EffortId | null | undefined; fastMode?: boolean | null | undefined; outputStyle?: string | null | undefined }): Promise<void>;
  /** IDX-662 (Grok): IDX's clock for the turns the CLI ran on its own since the last call (read back from its store, which has no times). */
  takeWakeTime?(): { ms: number; turns: number } | undefined;
  stop(): Promise<void>;
}

/** ticket 1887: one earlier side question and its answer, sent with a follow-up. */
export interface SideExchange { question: string; response: string }
/** `answer` null = the CLI gave none. `synthetic` = the CLI's own note instead of a model answer (an API error, a tool it would have called). */
export interface SideAnswer { answer: string | null; synthetic: boolean }

export interface ClaudeSessionDriver extends SessionDriver {
  readonly kind: 'claude';
  /**
   * ticket 1887: answer a question about this chat without adding to it or touching the running turn (the CLI's `side_question`).
   * On the running process when there is one; else on a throwaway fork of what `stopped()` names, which saves nothing.
   */
  sideQuestion(input: { question: string; history: readonly SideExchange[]; signal: AbortSignal; stopped?: (() => Promise<ResumeOptions>) | undefined }): Promise<SideAnswer>;
  pause(): Promise<HandoffInfo>;
  rewindFiles(checkpointId: string, opts?: { dryRun?: boolean | undefined }): Promise<RewindOutcome>;
  supportedModels(): Promise<ModelOption[]>;
  supportedCommands(): Promise<CommandInfo[]>;
  /** MCP servers of the running CLI; [] until it has run. */
  mcpServers(): Promise<McpServerInfo[]>;
  /**
   * IDX-537: what fills the context window, from the live CLI (SDK `getContextUsage({ detail: 'full' })`). Null when no process runs, or the CLI
   * answered something unusable. On demand only: it is not called after a turn.
   */
  contextMap(): Promise<ContextMap | null>;
  /** IDX-239: what the running CLI loaded (memory files, hooks, skills, agents, commands). Null when no process runs; on demand only. */
  cliLoaded(): Promise<CliLoaded | null>;
  /** IDX-747: the plan-limit report of the running CLI (no turn, no new process). undefined when none runs or the SDK has no such call. */
  planUsage?(): Promise<unknown>;
  /** ticket 202: change effort / fast mode / output style of the running CLI (SDK applyFlagSettings: session only, no file written). `null` clears one back to the CLI default. */
  setChatOptions(o: { effort?: EffortId | null | undefined; fastMode?: boolean | null | undefined; outputStyle?: string | null | undefined }): Promise<void>;
  /** ticket 202: what the CLI reports about them; empty until it has started. */
  chatOptionsInfo(): Promise<ChatOptionsInfo>;
  /** IDX-201: SDK `reconnectMcpServer(name)`; throws when the CLI could not reconnect it. */
  reconnectMcpServer(name: string): Promise<void>;
  /** IDX-201: SDK `toggleMcpServer(name, enabled)` (disable keeps the config, enable connects it). */
  toggleMcpServer(name: string, enabled: boolean): Promise<void>;
  /** IDX-63: withdraw a queued (not yet delivered) message. False when it was already delivered. */
  cancelQueued(messageId: string): Promise<boolean>;
  /**
   * ticket 340: put the queued (not yet read) messages in the given order. The new order shows as `messageRemoved` for each moved message and a
   * queued `message` (new id) in order. `read` = ids the agent took in the meantime (left alone). Optional: an agent that holds nothing itself has none.
   */
  reorderQueued?(order: readonly string[]): Promise<{ order: string[]; read: string[] }>;
  /** IDX-63: turn Remote Control on/off for the running CLI (the same control request the IDE extensions use). */
  setRemoteControl(enabled: boolean, name?: string | undefined): Promise<RemoteControlInfo>;
  /** IDX-62: stop one running task (SDK `stopTask`); a task_notification with status 'stopped' follows. */
  stopTask(taskId: string): Promise<void>;
  /**
   * ticket 200: SDK `backgroundTasks(toolUseId?)`, the Ctrl+B of the terminal: the running foreground task (or every one) keeps going in the
   * background and the turn continues. True when at least one was moved. Throws when background tasks are switched off for the chat.
   */
  moveToBackground(toolUseId?: string | undefined): Promise<boolean>;
}

/** How the host instantiates drivers; adapters are registered by kind. */
export type DriverFactory = (sessionId: string) => SessionDriver;
export type DriverRegistry = Partial<Record<SessionDriver['kind'], DriverFactory>>;

/**
 * A message that runs as a slash command (`/compact`, `/plugin:cmd`): it starts with `/` and its first word holds no second `/`, so a
 * pasted path (`/Users/...`) is an ordinary message. Shared by the Claude driver (a command goes alone) and the host (which then hands
 * it nothing hidden, so nothing is marked as delivered).
 */
export const isSlashCommand = (text: string): boolean => /^\/[^\s/]*(?:\s|$)/.test(text.trimStart());
