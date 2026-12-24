import type { AcpPermissionOption, AcpPromptResult, AcpSessionUpdate, AcpToolCall } from '../types.js'
import type { HarnessSetup, RawSetup } from './map.js'
import type { AgentCall, ChildEvent, ChildRef } from './children.js'
import type { DriverMessage, DriverPermission, EffortId, IdxPermissionMode, PermissionAnswer, SessionDriver } from '@idx/protocol/driver'

/**
 * IDX-968: the shape of one ACP harness. A new ACP CLI (Kimi, OpenCode, DeepSeek Harness, ...) is a value of this type plus a few
 * fixtures; `AcpHarnessDriver` does the rest. Everything the CLIs differ on is a field here, nothing is a subclass.
 * Walk-through with the steps: docs/adapters/README.md, "Adding an ACP harness in an hour".
 */

/** What a turn cost in tokens, as the CLI reported it. Every field is optional: a CLI reports what it reports. */
export interface HarnessUsage {
  inputTokens?: number | undefined
  outputTokens?: number | undefined
  cacheReadTokens?: number | undefined
  reasoningTokens?: number | undefined
  /** The prompt size of the last model call: the context meter's "used". */
  contextTokens?: number | undefined
  /** The model's window, when the CLI says it. */
  contextWindow?: number | undefined
  /** Cost the CLI itself reported (USD). */
  costUsd?: number | undefined
}

/** ticket 1906: what the CLI says about itself in the middle of a turn. `running` = it goes on again after a retry. */
export type HarnessNote =
  | { kind: 'retry'; attempt: number; delayMs: number; error?: string | undefined }
  | { kind: 'running' }
  | { kind: 'compacting' }
  | { kind: 'compacted'; title: string; failed?: string | undefined }

/** What an error carried besides its words (`data` of the JSON-RPC error). */
export interface HarnessErrorInfo { errorName?: string | undefined; status?: number | undefined }

/** How a model is switched on a running session, in the order to try. */
export type HarnessModelMethod = 'session/set_config_option' | 'session/set_model' | 'session/set_mode'

/** IDX-1966: a CLI that must never run on a model nobody picked unless it is allowed (Cursor: its router and per-token models). */
export interface HarnessModelPolicy {
  /** A row that means "no pick": the driver chooses. */
  none(id: string): boolean
  /** A model that may run without anyone picking it. Picking another one says `copy.picked`. */
  allowed(m: { id: string; name?: string | undefined }): boolean
  /** The allowed model to switch to when the running one is not. */
  preferred(models: ReadonlyArray<{ id: string; name?: string | undefined }>): string | undefined
  copy: {
    /** The CLI listed no models. */
    unknownList: string
    switched(name: string): string
    /** No allowed model exists: every send is refused with this. */
    blocked(current: string): string
    picked: string
  }
}

/** IDX-1966: what a CLI's own requests and notifications may do in the chat. */
export interface HarnessHost {
  sessionId: string
  newId(): string
  now(): number
  /** Start time of the running turn; undefined with no turn. */
  turnStartedAt(): number | undefined
  /** A turn runs and was not stopped: only then can a card be shown. */
  turnOpen(): boolean
  emit(message: DriverMessage): void
  /** Shows a card only the person answers. Stop, or the chat going away, settles it with `cancelled`. */
  ask(q: {
    permission: Omit<DriverPermission, 'sessionId'>
    attention?: 'question' | undefined
    answer(a: PermissionAnswer): { result: unknown; resolvedAs: 'allow' | 'deny' | 'cancelled' | 'always' }
    cancelled: unknown
  }): Promise<unknown>
}

export interface AcpHarnessConfig {
  /** The chat kind this driver registers as (`SessionDriver.kind`). */
  kind: SessionDriver['kind']
  /** The name in messages and errors ("Kimi"). Product names come from shared config; pass `X_CLI.copy.provider`. */
  label: string
  /** The name the client announces in `initialize.clientInfo`. */
  clientName: string
  acpProtocolVersion: number

  /** Everything after the binary for this start. `acp` for most; root flags for a mode go before it. */
  args(ctx: { mode: IdxPermissionMode; resumeId?: string | undefined }): string[]
  /** Extra environment for the child on top of the host's base env and the account's profile env. Never put a secret here that the user did not set. */
  env?(ctx: { mode: IdxPermissionMode }): Record<string, string>

  timing: {
    handshakeTimeoutMs: number
    killGraceMs: number
    stopWaitExtraMs: number
    quietHintMs: number
    /** Stop sends `session/cancel`, then ends the turn locally after this if the CLI never answers. Absent = `ACP_TURN.cancelGraceMs`. */
    cancelGraceMs?: number
  }

  /**
   * The honest capability flags. Each is what the real CLI was seen to do; the host reads them to decide whether to hold a message,
   * offer Send now, show a resume button, and so on. Defaults are the cautious value.
   */
  capabilities: {
    /**
     * `session/prompt` while a turn runs: 'cancels' = the CLI aborts the running turn (IDX holds the message), 'queues' = the CLI queues it itself,
     * 'steers' (IDX-1811) = the CLI takes a message into the running turn through `steeringMethod`, read at its next step; used only when the
     * CLI's `initialize` answer says `_meta.steering.supported` (an older version falls back to IDX holding the message).
     */
    midTurn: 'cancels' | 'queues' | 'steers'
    /** The request that injects a message into the running turn (params `{ sessionId, prompt }`, answer `{ outcome: 'injected' | 'promptRequired' }`). Needed with 'steers'. */
    steeringMethod?: string
    /** `session/cancel` ends the turn and keeps the chat. */
    interrupt: boolean
    /** How a chat comes back: `session/load` (the CLI says `loadSession`), a launch flag, or not at all. */
    resume: 'session/load' | 'flag' | 'none'
    /** The CLI takes image blocks. */
    images: boolean
    /** Takes `SendInput.context` as a text block ahead of the prompt (Working rules). */
    acceptsContext: boolean
    /** Fork is never offered for ACP harnesses today. */
    fork: false
  }

  /** Where the model list comes from, and how a pick is applied. */
  models: {
    /** `models-block` = `session/new.models`; `config-option` = the `configOptions` entry with `category: 'model'`; `auto` tries the block, then the option. */
    from: 'models-block' | 'config-option' | 'auto'
    /** Methods to try, in order, when the user picks one (`configId` comes from the option that listed the models). */
    switchWith: readonly HarnessModelMethod[]
    /** One picker row for a listed model: the description line. Default: the CLI's own description. */
    describe?(m: { id: string; name: string; description: string }): string
    /** A model the picker must not offer (a router row). Default: none hidden. */
    hidden?(id: string): boolean
    /**
     * ticket 1906: the full list may arrive after `session/new` (this many ms at most). A chat's own model that is not listed yet is waited for, then asked
     * for anyway: the CLI decides. If it says no, the start fails with that reason; the chat never runs on another model without a word.
     */
    lateListMs?: number
    /** Whether this id names a real model (not the agent's own default). Needed with `lateListMs`. */
    named?(id: string): boolean
    /** IDX-1966: which models may run by themselves. */
    policy?: HarnessModelPolicy | undefined
  }

  /** Mode mapping: the IDX modes are IDX's; this says what each one does on this CLI. */
  modes: {
    /**
     * How the CLI's own mode is set. `config-option` = `session/set_config_option {configId, value}`; `session/set_mode` = the ACP call;
     * 'none' = the CLI has no switch and IDX does everything by answering permission requests.
     */
    via: 'config-option' | 'session/set_mode' | 'none'
    configId?: string
    /** IDX mode -> the CLI's own mode id. Absent = leave the CLI in its default and let `idxAnswers` decide. */
    native: Partial<Record<IdxPermissionMode, string>>
    /** The CLI's mode id sent at session start when no IDX mode maps (its default). */
    defaultNative?: string
    /** Who answers `session/request_permission`: 'none' = the person always; 'edits' = IDX allows edit tools; 'all' = IDX allows everything (the host's Bypass held list still applies on top). */
    idxAnswers: Record<IdxPermissionMode, 'none' | 'edits' | 'all'>
    /** One plain line per mode that has no equivalent; shown in the status line and the dimmed menu row. */
    unavailable?: Partial<Record<IdxPermissionMode, string>>
    /** IDX-1966: the person changed the mode of a running chat and `via` alone does not say what happens. */
    live?(ctx: { mode: IdxPermissionMode; before: IdxPermissionMode; offered: readonly string[]; current: string | undefined; say(detail: string): void; setMode(id: string): Promise<void> }): Promise<void>
  }

  /** Options in a permission request -> the one IDX picks for allow/deny. Default: ACP kinds `allow_once`, `reject_once`. */
  approvals?: {
    allow?(options: readonly AcpPermissionOption[]): AcpPermissionOption | undefined
    deny?(options: readonly AcpPermissionOption[]): AcpPermissionOption | undefined
    /** True when "always" must NOT be forwarded to the CLI (it would write the CLI's own allow list). Default true: IDX remembers it for the chat. */
    keepAlwaysInIdx?: boolean
    /** IDX-1966: auto-approve only on the kind the request itself names, not one an earlier update gave the step. */
    kindFromRequest?: boolean
  }

  /**
   * How usage is read. Absent = the CLI reports none; the turn row carries IDX's clock only and the Usage page says "Not reported".
   * `fromPrompt` reads the `session/prompt` result; `fromUpdate` reads a `session/update` (e.g. `usage_update`) and may be called many times.
   */
  usage?: {
    fromPrompt?(result: AcpPromptResult & Record<string, unknown>): HarnessUsage | undefined
    fromUpdate?(update: AcpSessionUpdate & Record<string, unknown>): HarnessUsage | undefined
    /**
     * For a CLI that reports nothing over ACP but writes it to its own store (Kimi's session log): read it once the turn has ended. Runs after the
     * turn is already `done`; its row is added as a second system message. Must never throw (return undefined); `startedAt` is the turn's start (ms).
     */
    afterTurn?(ctx: { providerSessionId: string; model: string | undefined; startedAt: number; endedAt: number }): Promise<HarnessUsage | undefined>
    /** Estimated USD from tokens and the model id (a table in shared config). Absent = no estimate. The row says "estimated". */
    estimateCostUsd?(model: string | undefined, u: HarnessUsage): number | undefined
  }

  /** Texts. All plain; no ticket numbers. */
  copy: {
    quietHint: string
    signInHint(bin: string): string
    updateHint(version: string | undefined): string
    /** A turn that ended `end_turn` with no text and no tool: say so instead of showing an empty reply. */
    emptyTurn?: string
    /** ticket 1906: the process went away in the middle of a turn, in plain words. Absent = the shared line. */
    exited?(code: string): string
    /** Pictures stayed on the message but were not sent. Absent = one named file, or the shared sentence for several. */
    imagesLeftOut?: string
  }

  /** Classify an error message into a short cause (`not_signed_in`, `network`, ...) and the text to show. Absent = show the message. */
  classifyError?(message: string, bin: string, info?: HarnessErrorInfo): { text: string; cause: string | undefined; /** The provider's content filter: shown as a refusal, never retried. */ refused?: boolean | undefined }
  /** IDX-1269: the command of a permission request whose tool call carries it only as text. Absent = the tool call's own input. */
  permissionCommand?(toolCall: { title?: string | undefined; content?: unknown }): string | undefined
  /** Reply text that is really an account block (Cursor's "Please sign in to continue"). Absent = none. */
  blockedReply?(turnText: string): string | undefined
  /**
   * Thinking effort as an ACP config select (Antigravity `thought_level`). Absent = this CLI has no effort switch.
   * Levels are what the CLI listed; IDX offers only those.
   */
  effort?: { configId: string; levels: readonly EffortId[] } | undefined
  // ---- IDX-1966: what only some CLIs do. Absent = the shared behaviour. ----
  /** Reads `session/new` for a CLI the shared reader would get wrong. With it, `config_option_update` is left alone. */
  setup?(raw: RawSetup): HarnessSetup
  /** The CLI's own methods (`cursor/*`). `request` returns undefined for a method it does not know; `notification` returns true when handled. */
  extensions?: {
    request?(method: string, params: Record<string, unknown>, host: HarnessHost): Promise<unknown> | undefined
    notification?(method: string, params: Record<string, unknown>, host: HarnessHost): boolean
  } | undefined
  // ---- ticket 1906: what only some CLIs do. Absent = the driver behaves as it always did. ----
  /** A failed chat stays failed when its process is stopped (idle, quit): its reason and its way on are still there after a restart, and nothing carries it on. */
  keepsFailure?: boolean | undefined
  /** Extra `clientCapabilities` in `initialize`. With `elicitation.form` the CLI's questions arrive as `elicitation/create` and show as question cards. */
  clientCapabilities?: Record<string, unknown> | undefined
  /** The step as the chat should show it. With this set, a step whose input arrives later than its call is shown again with it. */
  present?(t: AcpToolCall, shown: { name: string; input: Record<string, unknown> }): { name: string; input: Record<string, unknown> }
  /** A `session/update` that is the CLI's own note: trying again after a provider error, making room in the conversation. */
  note?(u: AcpSessionUpdate & Record<string, unknown>, now: number): HarnessNote | undefined
  /** Sub-agents: which call starts one, and which updates or notifications are theirs. */
  children?: {
    call(t: AcpToolCall): AgentCall | undefined
    ofUpdate(u: AcpSessionUpdate & Record<string, unknown>): ChildRef | undefined
    ofNotification(method: string, params: Record<string, unknown>): ChildEvent | undefined
  } | undefined
  /**
   * The CLI goes on by itself after a turn (a sub-agent or a background command came back) and streams with no prompt open. Nothing says when it is
   * done, so the turn ends after this much silence: `afterTextMs` after words, `afterStepMs` after a step or a thought.
   */
  wakes?: { afterTextMs: number; afterStepMs: number } | undefined
  /** Stored on the chat as `<prefix><acp session id>` so a resume is not handed to another CLI. Stripped before `session/load`. */
  sessionPrefix?: string | undefined
  /** The ACP session id is also the id used to resume. False = the CLI says another id in `session/new` (rare). Default true. */
  providerIdIsSessionId?: boolean
  /** Reject a resume id that cannot be this CLI's. Default: any non-empty string. */
  isResumeId?(id: string): boolean
}
