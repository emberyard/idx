import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFile, stat } from 'node:fs/promises'
import { dirname, extname } from 'node:path'
import { resolvedChangePath, takeFileMentions } from '@idx/protocol'
import { unreadablePictures } from '@idx/protocol'
import { editPathsOf, editsAutoAllowed } from '@idx/protocol/safe-path'
import { GROK_CLI, GROK_ERRORS, INTERRUPT, MODELS, refusalMessage, safeModelId, STEP_ROWS } from '@idx/protocol/config'
import { AlwaysAllowMemory } from '@idx/protocol/command-steps'
import { diagnoseStart, startNoOutputMs } from '@idx/protocol/config-start-failure'
import {
  acpMcpServers,
  type CommandInfo, type DriverEvents, type EffortId, type DriverMessage, type DriverPermission, type FileChange, type IdxPermissionMode, type ModelOption, type Part,
  type DriverStop, type PermissionAnswer, type ResumeOptions, type SendInput, type SessionDriver, type SessionStatus, type StartOptions,
} from '@idx/protocol/driver'
import { AcpClosedError, AcpConnection, AcpRequestError, realAcpSpawn, type AcpSpawn } from './acp-connection.js'
import type {
  AcpConfigOption, AcpContentBlock, AcpInitializeResult, AcpModelInfo, AcpPermissionOutcome, AcpPromptResult, AcpRequestPermission, AcpUsage,
  AcpSessionSetup, AcpSessionUpdate, AcpSetConfigResult, AcpToolCall,
} from './acp-types.js'
import { aggregateChanges, fileChanges, grokFailureText, grokToolName, permissionOutcome, pickAuthMethod, planAsTodos, presentTool, toolOutput, usageOf } from './grok-map.js'

export interface GrokDeps {
  /** The `grok` executable to spawn (host: the resolved path, Settings override first). */
  grokPath: () => string | Promise<string>
  spawn?: AcpSpawn | undefined
  baseEnv?: Record<string, string | undefined> | undefined
  /** Env added under the profile env, before the privacy switches (host: lean MCP / skills / hooks unless the user opted in). */
  extraEnv?: (() => Record<string, string>) | undefined
  clientVersion?: string | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  handshakeTimeoutMs?: number | undefined
  replayQuietMs?: number | undefined
  /** IDX-561 (tests): the grace before a turn Grok announced as finished, or that Stop cancelled, is ended without Grok's answer. */
  turnEndGraceMs?: number | undefined
  cancelGraceMs?: number | undefined
  quietHintMs?: number | undefined
  readImage?: ((path: string) => Promise<{ data: string; mimeType: string }>) | undefined
  isFile?: ((path: string) => Promise<boolean>) | undefined
}

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const defaultReadImage = async (path: string) => ({ data: (await readFile(path)).toString('base64'), mimeType: IMAGE_MIME[extname(path).toLowerCase()] ?? 'image/png' })
const defaultIsFile = async (path: string) => { try { return (await stat(path)).isFile() } catch { return false } }
/** The picker's "Auto" / "default" rows: not Grok model ids. */
const isAlias = (m: string): boolean => m === MODELS.autoAlias || m === MODELS.defaultAlias
/** Ticket 499: Grok's effort ids that IDX has a name for (`xhigh`, `high`, `medium`, `low` in the capture); any other id is not offered. */
const EFFORT_IDS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']
const asEffort = (v: string | undefined): EffortId | undefined => (v !== undefined && EFFORT_IDS.includes(v) ? (v as EffortId) : undefined)
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface Turn {
  startedAt: number
  open: DriverMessage | undefined
  tools: Map<string, AcpToolCall>
  toolCount: number
  planId?: string | undefined
  planTs?: number | undefined
  changes: FileChange[]
  interrupted: boolean
  /** Cut so another message can follow: no "Stopped" row. */
  redirected?: boolean
  quiet: ReturnType<typeof setTimeout> | undefined
  /** IDX-561: set when Grok announced the end of this turn (or Stop was pressed) and the `session/prompt` answer has not come yet. */
  endTimer?: ReturnType<typeof setTimeout> | undefined
  done: Promise<void>
  /** IDX-505: the user message this prompt carries (its id and parts), so a prompt Grok queued can be shown as delivered when it starts. */
  messageId: string
  parts: Part[]
  /** IDX-505: sent while another prompt ran; Grok holds it in its own queue until that one ends. */
  queued: boolean
  /** IDX-505: when the message was sent (a queued message keeps this time while its place in line changes). */
  sentTs: number
  /** IDX-505: the place in Grok's queue last announced (0 = runs next). */
  position?: number | undefined
  /** IDX-665: taken back by IDX (`takeQueued`): cancelled the moment Grok starts it, never shown as a turn of its own. */
  absorbed?: boolean | undefined
  /** IDX-665: re-sends the cancel of an absorbed prompt until Grok answers it (Grok may start it a few ms after IDX sees the previous turn end). */
  cancelRetry?: ReturnType<typeof setInterval> | undefined
  /** IDX-561: usage carried on `turn_completed` when the `session/prompt` result itself is lost. */
  noticeMeta?: AcpPromptResult['_meta'] | undefined
}
interface PendingPermission { options: AcpRequestPermission['options']; tool: string; command: string | null; resolve(o: AcpPermissionOutcome): void }

/** Grok's three real permission modes, as the CLI names them in `x.ai/yolo_mode_changed`. */
const CANONICAL: Record<IdxPermissionMode, 'ask' | 'auto' | 'always-approve'> = {
  // IDX-739: Bypass runs Grok in ask and IDX answers every request (all allowed except the Bypass held list); always-approve skips IDX.
  ask: 'ask', 'accept-edits': 'ask', plan: 'ask', auto: 'auto', 'dont-ask': 'ask', bypass: 'ask',
}

/**
 * The picker rows for Grok's own model list (`session/new` `models.availableModels`, or `initialize` `_meta.modelState`): each model with the
 * effort levels it advertises. Shared by a running chat and the promptless catalog probe (IDX-532).
 */
export function grokModelOptions(models: readonly AcpModelInfo[], defaultModel: string | undefined): ModelOption[] {
  return models.map((m) => {
    const levels = (m._meta?.reasoningEfforts ?? []).map((e) => asEffort(e.id)).filter((e): e is EffortId => e !== undefined)
    // Only what Grok advertised: a model that does not say it takes an effort is not offered one (dimmed with the reason in the UI).
    const effort = m._meta?.supportsReasoningEffort === undefined ? {} : { supportsEffort: m._meta.supportsReasoningEffort && levels.length > 0, ...(levels.length > 0 ? { effortLevels: levels } : {}) }
    return { value: m.modelId, displayName: m.name ?? m.modelId, description: m.description ?? '', supportsAutoMode: false, ...effort, ...(m.modelId === defaultModel ? { cliDefault: true } : {}) }
  })
}

/**
 * IDX-458: Grok Build over the Agent Client Protocol (`grok agent --no-leader stdio`). Implements the shared SessionDriver
 * contract the same way the Gemini ACP driver does: streamed text and thinking, tool steps with results, approval cards,
 * plan mode, stop, resume (session/load), usage, model and mode switching. Design and unverified assumptions:
 * docs/adapters/grok.md.
 */
export class GrokDriver implements SessionDriver {
  readonly kind = 'grok' as const
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  readonly acceptsContext = true
  /** IDX-505: Grok queues a second `session/prompt` sent mid-turn itself and runs it after the turn (real capture 24 Oct 2026); the running turn is not aborted. */
  readonly queuesMidTurn = true
  readonly #d: GrokDeps
  #status: SessionStatus = 'idle'
  #conn: AcpConnection | null = null
  /** IDX-551: the connection of the start in progress (kept after an exit tears `#conn` down), read to say why the start failed. */
  #openConn: AcpConnection | null = null
  #acpSessionId: string | undefined
  #providerSessionId: string | undefined
  #cwd = ''
  #model: string | undefined
  #mode: IdxPermissionMode = 'ask'
  /** IDX-1272: reports of always-approve since the mode was last sent. */
  #modeMismatches = 0
  #models: AcpModelInfo[] = []
  #currentModel: string | undefined
  /** The model Grok started on: choosing the Auto row (no model of IDX's own) goes back to it. */
  #defaultModel: string | undefined
  #commands: CommandInfo[] = []
  #version = ''
  #turn: Turn | null = null
  /** IDX-505: prompts sent while a turn ran, in the order Grok runs them. */
  #waiting: Turn[] = []
  #permissions = new Map<string, PendingPermission>()
  #replaying = false
  #replayTimer: ReturnType<typeof setTimeout> | undefined
  #stopping = false
  /** A redirect replaces the turn. Cancelling it is not "Stopped by you". */
  #redirecting = false
  #totalTokens = 0
  #totalCost = 0
  #costReported = false
  /** IDX-660: "Always allow" remembers a shell command's patterns (aws ec2 describe-*), any other tool by name; `alwaysScope` labels it. */
  #alwaysAllowed = new AlwaysAllowMemory()
  #shipHold: ((tool: string, input: unknown) => string | null) | undefined
  /** IDX-1411: the host's ship-hold check; a held request is never answered from the Always memory or an auto-approve rule. */
  setShipHold(check: (tool: string, input: unknown) => string | null): void { this.#shipHold = check }
  #shipHeld(tool: string, input: unknown): boolean {
    if (!this.#shipHold) return false
    try { return this.#shipHold(tool, input) !== null } catch { return true }
  }
  /** Ticket 499: the effort the chat chose (undefined = Grok's own default) and the one Grok reports (`reasoning_effort` currentValue). */
  #wantedEffort: string | undefined
  /** IDX-557: window asked for on this chat (256000 or 500000). Absent = Grok's advertised total. */
  #contextWindow: 256000 | 500000 | undefined
  #currentEffort: string | undefined
  /** The session advertised a `model` config option, so a model switch uses `session/set_config_option` (docs) rather than `session/set_model`. */
  #modelViaConfig = false

  constructor(sessionId: string, deps: GrokDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#status }
  get providerSessionId(): string | undefined { return this.#providerSessionId }
  get running(): boolean { return this.#conn !== null && !this.#conn.closed }

  async start(opts: StartOptions): Promise<void> { await this.#launch(opts, undefined) }

  async resume(opts: ResumeOptions): Promise<void> {
    if (opts.fork === true) {
      const message = 'Grok chats cannot be forked from IDX yet.'
      this.events.emit('failure', { message, code: 'unsupported' })
      throw new Error(message)
    }
    await this.#launch(opts, opts.providerSessionId)
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    const conn = this.#require()
    // IDX-662: the host read back (and timed) any turn Grok ran on its own before sending; a stray late update must not count later.
    this.#wakeOpen = null
    this.#wakeSpans.length = 0
    if (this.#turn && input.redirect === true) {
      // IDX-665: the running turn is cancelled, and so is every prompt IDX took back from Grok's queue as Grok starts it; the redirect is sent after.
      // Those cancels are not a Stop: the transcript must not say "Stopped by you".
      this.#redirecting = true
      try {
        const first = this.#turn
        while (this.#turn && (this.#turn === first || this.#turn.absorbed === true)) {
          const running = this.#turn
          if (!running.interrupted) await this.interrupt()
          await running.done
        }
      } finally {
        this.#redirecting = false
      }
    }
    const now = this.#d.now ?? Date.now
    const messageId = (this.#d.newId ?? randomUUID)()
    const images = input.imagePaths ?? []
    const prompt = await this.#promptBlocks(input.text, images)
    // Stop (or a relaunch) during the picture read must not arm a turn on a process that is already gone.
    if (this.#stopping || this.#conn !== conn) return { messageId }
    const parts: Part[] = [{ type: 'text', text: input.text }, ...images.map((path) => ({ type: 'image' as const, path }))]
    if (prompt.unread.length > 0) parts.push({ type: 'notice', kind: 'info', title: unreadablePictures(prompt.unread), tone: 'warning' })
    if (input.context) prompt.blocks.unshift({ type: 'text', text: input.context })
    let finish: () => void = () => undefined
    // IDX-505: a turn is still running (or Grok just started the next queued one): Grok queues this prompt itself and runs it after.
    const queued = this.#turn !== null
    const turn: Turn = {
      startedAt: now(), open: undefined, tools: new Map(), toolCount: 0, changes: [], interrupted: false, quiet: undefined,
      done: new Promise<void>((r) => { finish = r }), messageId, parts, queued, sentTs: now(),
    }
    if (queued) {
      turn.position = this.#waiting.length
      this.#waiting.push(turn)
      this.events.emit('message', { id: messageId, sessionId: this.sessionId, role: 'user', ts: turn.sentTs, parts, queued: true, queuedAs: 'next', queuePosition: turn.position })
    } else {
      this.events.emit('message', { id: messageId, sessionId: this.sessionId, role: 'user', ts: now(), parts })
      this.#turn = turn
      this.#setStatus('working')
      this.#armQuiet(turn)
    }
    conn.request<AcpPromptResult>('session/prompt', { sessionId: this.#acpSessionId, prompt: prompt.blocks }).then(
      (result) => this.#endTurn(turn, result, undefined),
      (err: unknown) => this.#endTurn(turn, undefined, err),
    ).finally(finish)
    return { messageId }
  }

  async interrupt(opts?: { redirect?: boolean }): Promise<void> {
    const turn = this.#turn
    if (!turn || !this.#conn) return
    turn.interrupted = true
    turn.redirected = opts?.redirect === true
    this.#cancelPermissions()
    this.#conn.notify('session/cancel', { sessionId: this.#acpSessionId })
    // IDX-561: Grok answers a cancelled prompt with stopReason `cancelled`. If it never does (it had already finished and the answer was lost,
    // or it is wedged), Stop must still end the turn here: the chat goes back to idle instead of Working for ever.
    this.#armEnd(turn, this.#d.cancelGraceMs ?? GROK_CLI.cancelGraceMs, 'cancelled')
  }

  /**
   * IDX-665: every prompt waiting in Grok's own queue, taken back (its ids, in order). Grok's queue RPCs are not documented, so nothing is
   * removed there: each one is cancelled the moment Grok starts it (no user message, the chat stays Working), and the caller sends them again.
   */
  takeQueued(): string[] {
    for (const t of this.#waiting) t.absorbed = true
    return this.#waiting.map((t) => t.messageId)
  }

  /** IDX-561: end `turn` locally after `ms` if Grok has not answered its `session/prompt` by then (the real answer ends it first and clears this). */
  #armEnd(turn: Turn, ms: number, stopReason: AcpPromptResult['stopReason']): void {
    if (turn.endTimer) clearTimeout(turn.endTimer)
    turn.endTimer = setTimeout(() => {
      turn.endTimer = undefined
      if (this.#turn === turn) this.#endTurn(turn, { stopReason, ...(turn.noticeMeta ? { _meta: turn.noticeMeta } : {}) }, undefined)
    }, ms)
    turn.endTimer.unref?.()
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    const p = this.#permissions.get(permissionId)
    if (!p) return
    this.#permissions.delete(permissionId)
    if (answer.decision === 'always') this.#alwaysAllowed.remember(p.tool, p.command)
    p.resolve(permissionOutcome(p.options, answer))
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? 'cancelled' : answer.decision })
    if (this.#turn && this.#permissions.size === 0) this.#setStatus('working')
  }

  async setModel(requested: string | undefined): Promise<void> {
    // The Auto / default rows mean "Grok's own pick": there is no such model id, so go back to the model it started on.
    const model = requested !== undefined && isAlias(requested) ? this.#defaultModel : requested
    this.#model = model
    if (!this.running || model === undefined) return
    if (!(await this.#applyModel(model))) {
      this.#model = this.#currentModel
      throw new Error(`Grok kept ${this.#currentModel ?? 'its current model'}; it did not accept "${model}".`)
    }
  }

  async #applyModel(model: string): Promise<boolean> {
    if (model === this.#currentModel) return true
    if (this.#models.length > 0 && !this.#models.some((m) => m.modelId === model)) {
      this.events.emit('status', { status: this.#status, detail: `Grok has no model "${model}"; kept ${this.#currentModel ?? 'its default'}.` })
      return false
    }
    try {
      if (this.#modelViaConfig) {
        // Ticket 499: the typed `model` config option (docs 15-agent-mode); it also keeps the advertised effort list in step.
        if (!(await this.#setConfig(GROK_CLI.configIds.model, model))) throw new Error(`Grok reports ${this.#currentModel ?? 'another model'} after session/set_config_option`)
        this.#currentModel = model
      } else {
        await this.#conn!.request('session/set_model', { sessionId: this.#acpSessionId, modelId: model }, this.#handshakeMs())
        this.#currentModel = model
      }
      await this.#reapplyEffort()
      return true
    } catch (e) {
      this.events.emit('status', { status: this.#status, detail: `Grok kept its current model: ${errMsg(e)}` })
      return false
    }
  }

  /**
   * `session/set_config_option`. IDX-503: the value is a PLAIN STRING (verified 24 Oct 2026, grok 1.0.67; the docs' `{value}` object is rejected
   * with -32602). The answer is the complete updated list, which becomes the new state; a rejection throws (the caller reports it). Returns false
   * when Grok answered but its own `currentValue` for that option is not what was asked (Grok is the source of truth).
   */
  async #setConfig(configId: string, value: string): Promise<boolean> {
    const r = await this.#conn!.request<AcpSetConfigResult | null>(GROK_CLI.setConfigMethod, { sessionId: this.#acpSessionId, configId, value }, this.#handshakeMs())
    if (r && Array.isArray(r.configOptions)) {
      this.#readConfig(r.configOptions)
      const o = r.configOptions.find((x) => x.id === configId)
      if (o && typeof o.currentValue === 'string' && o.currentValue !== value) return false
    }
    return true
  }

  /** The `model` / `reasoning_effort` options Grok reports (session/new|load, set_config_option, config_option_update). */
  #readConfig(list: AcpConfigOption[] | undefined): void {
    if (!Array.isArray(list)) return
    for (const o of list) {
      if (o.id === GROK_CLI.configIds.effort && typeof o.currentValue === 'string') this.#currentEffort = o.currentValue
      if (o.id === GROK_CLI.configIds.model) {
        this.#modelViaConfig = true
        if (typeof o.currentValue === 'string') this.#currentModel = o.currentValue
      }
    }
  }

  #modelInfo(): AcpModelInfo | undefined { return this.#models.find((m) => m.modelId === this.#currentModel) }

  /** Sets the effort when the model lists that level; otherwise says why not (Grok would drop it with a warning). */
  async #applyEffort(level: string): Promise<boolean> {
    const info = this.#modelInfo()?._meta
    if (info?.supportsReasoningEffort === false || (info?.reasoningEfforts && !info.reasoningEfforts.some((e) => e.id === level))) {
      this.events.emit('status', { status: this.#status, detail: `Grok's ${this.#currentModel ?? 'current model'} has no "${level}" effort; kept ${this.#currentEffort ?? 'its default'}.` })
      return false
    }
    try {
      return await this.#setConfig(GROK_CLI.configIds.effort, level)
    } catch (e) {
      this.events.emit('status', { status: this.#status, detail: `Grok kept its current effort: ${errMsg(e)}` })
      return false
    }
  }

  /** After a model switch or a (re)start: the chat's own effort goes back on, if the new model lists it. */
  async #reapplyEffort(): Promise<void> {
    if (this.#wantedEffort !== undefined && this.#wantedEffort !== this.#currentEffort) await this.#applyEffort(this.#wantedEffort)
  }

  async setMode(mode: IdxPermissionMode): Promise<void> {
    const before = this.#mode
    this.#mode = mode
    if (this.running) await this.#applyMode(before)
  }

  /**
   * Ticket 499: the chat's reasoning effort. Only `effort` applies to Grok (fast mode / output style are Claude's). Sent as
   * `session/set_config_option {configId: "reasoning_effort", value: "<level>"}` (plain string, IDX-503); `null` goes back to the level the model lists as its default.
   */
  async setChatOptions(o: { effort?: EffortId | null | undefined; fastMode?: boolean | null | undefined; outputStyle?: string | null | undefined }): Promise<void> {
    if (o.effort === undefined) return
    this.#wantedEffort = o.effort ?? undefined
    if (!this.running) return
    const level = o.effort ?? this.#modelInfo()?._meta?.reasoningEfforts?.find((e) => e.default === true)?.id
    if (level === undefined || level === this.#currentEffort) return
    if (!(await this.#applyEffort(level))) {
      this.#wantedEffort = undefined
      throw new Error(`Grok kept ${this.#currentEffort ?? 'its current'} effort; it did not accept "${level}".`)
    }
  }

  async supportedModels(): Promise<ModelOption[]> { return grokModelOptions(this.#models, this.#defaultModel) }
  async supportedModes(): Promise<string[]> { return [...GROK_CLI.modes] }
  async supportedCommands(): Promise<CommandInfo[]> { return this.#commands }

  async stop(): Promise<void> {
    const conn = this.#conn
    if (!conn) return
    this.#stopping = true
    this.#cancelPermissions()
    if (this.#turn) this.#closeOpen(this.#turn) // the reply so far is kept: after this only the stored rows remain
    this.#teardown()
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), GROK_CLI.killGraceMs)
    t.unref?.()
    this.#setStatus('idle')
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, GROK_CLI.killGraceMs + GROK_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }

  // ---- launch ----

  async #launch(opts: StartOptions, loadId: string | undefined): Promise<void> {
    this.#mode = opts.mode
    this.#wantedEffort = opts.chatOptions?.effort
    this.#contextWindow = opts.chatOptions?.contextWindow
    if (opts.model !== undefined) this.#model = isAlias(opts.model) ? undefined : opts.model
    if (this.running && (loadId === undefined || loadId === this.#acpSessionId)) { this.#setStatus('idle'); return }
    if (this.#conn) await this.stop()
    this.#stopping = false
    try {
      this.#openConn = null
      await this.#open(opts, loadId)
    } catch (err) {
      const raw = errMsg(err)
      const notSignedIn = err instanceof NotSignedInError
      const open = this.#openConn
      const diag = open ? diagnoseStart({ cli: 'Grok', frames: open.framesSeen, junk: open.junkLines, stderr: open.stderrTail, timedOut: err instanceof AcpClosedError && err.timedOut, exited: err instanceof AcpClosedError && !err.timedOut, noOutputMs: startNoOutputMs(process.env) }) : null
      const { text, cause } = notSignedIn ? { text: raw, cause: 'not_signed_in' as const } : diag ? { text: diag, cause: undefined } : grokFailureText(raw, err instanceof AcpRequestError ? err.code : undefined)
      this.events.emit('failure', { message: text, code: cause ?? (err instanceof AcpClosedError ? 'exited' : undefined) })
      const conn = this.#conn
      this.#teardown()
      conn?.kill('SIGKILL')
      this.#setStatus('error', text)
      throw new Error(text)
    }
  }

  async #open(opts: StartOptions, loadId: string | undefined): Promise<void> {
    const file = await this.#d.grokPath()
    const model = this.#model
    const env: Record<string, string> = {}
    const base: Record<string, string | undefined> = { ...(this.#d.baseEnv ?? {}) }
    for (const k of opts.envUnset ?? []) delete base[k]
    // The privacy switches win over everything inherited (a profile cannot turn them back on).
    for (const [k, v] of Object.entries({ ...base, ...opts.profileEnv, ...(this.#d.extraEnv?.() ?? {}), ...GROK_CLI.privacyEnv })) if (typeof v === 'string') env[k] = v
    env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
    const proc = (this.#d.spawn ?? realAcpSpawn)(file, [...GROK_CLI.acpArgs], { cwd: opts.cwd, env })
    this.#cwd = opts.cwd
    const conn = new AcpConnection(proc, {
      request: (m, p) => this.#onRequest(m, p),
      notification: (m, p) => this.#onNotification(m, p),
      exit: (x) => this.#onExit(conn, x),
    })
    this.#conn = conn
    this.#openConn = conn
    const ms = this.#handshakeMs()
    // IDX-551: the first answer has its own, shorter wait: a CLI that says nothing at all is hung, not slow.
    const first = Math.min(ms, startNoOutputMs(process.env))
    const init = await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: GROK_CLI.acpProtocolVersion,
      // Grok reads and writes files itself (no fs/terminal callbacks into IDX).
      // IDX-513: NEVER send `_meta.startupHints.nonInteractive` here. It is what grok's own headless `-p` sends: the session is then
      // treated as having no user, so a command that needs approval is refused ("No user is available to approve this command in this
      // non-interactive session") instead of sending session/request_permission, and the model gets the autonomous system prompt.
      // A person is in front of an IDX chat; approvals must reach the card.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'idx', title: 'IDX', version: this.#d.clientVersion ?? '0' },
    }, first)
    this.#version = init.agentInfo?.version ?? ''
    const choice = pickAuthMethod(init.authMethods ?? [], init._meta?.defaultAuthMethodId)
    if ('needsLogin' in choice) throw new NotSignedInError()
    // 1.0.67: a saved login needs no `authenticate` call (session/new authenticates by itself: setup phase "auth"); only an API key does.
    if (choice.id === GROK_CLI.authMethods.apiKey) await conn.request('authenticate', { methodId: choice.id, _meta: { headless: true } }, ms)
    const meta = this.#sessionMeta()
    let setup: AcpSessionSetup
    if (loadId !== undefined) {
      if (init.agentCapabilities?.loadSession !== true) throw new Error('This Grok cannot reopen chats (no session/load); update it with `grok update`.')
      this.#replaying = true
      this.#acpSessionId = loadId
      setup = await conn.request<AcpSessionSetup>('session/load', { sessionId: loadId, cwd: opts.cwd, mcpServers: acpMcpServers(opts.idxServer), _meta: meta }, ms)
      this.#replayTimer = setTimeout(() => { this.#replaying = false }, this.#d.replayQuietMs ?? GROK_CLI.replayQuietMs)
    } else {
      setup = await conn.request<AcpSessionSetup>('session/new', { cwd: opts.cwd, mcpServers: acpMcpServers(opts.idxServer), _meta: meta }, ms)
      if (typeof setup.sessionId !== 'string') throw new Error('grok agent returned no session id')
      this.#acpSessionId = setup.sessionId
    }
    const state = setup.models ?? init._meta?.modelState
    this.#models = state?.availableModels ?? []
    this.#currentModel = state?.currentModelId
    this.#readConfig(setup.configOptions)
    this.#defaultModel = loadId === undefined || this.#defaultModel === undefined ? state?.currentModelId : this.#defaultModel
    this.#providerSessionId = this.#acpSessionId
    this.events.emit('providerSession', { providerSessionId: this.#providerSessionId })
    // IDX-1272: `_meta.yoloMode: false` alone did not stop always-approve from the person's config (real run); the live mode switch does.
    this.#sendMode()
    if (this.#mode === 'plan') await this.#setPlan(true)
    if (model !== undefined && this.#currentModel !== model) {
      if (!(await this.#applyModel(model))) this.#model = undefined
    } else await this.#reapplyEffort()
    this.events.emit('init', {
      providerSessionId: this.#providerSessionId, model: this.#currentModel ?? model ?? '', permissionMode: this.#mode,
      claudeCodeVersion: this.#version, slashCommands: this.#commands.map((c) => c.name), terminalSlashCommands: [], capabilities: [],
    })
    this.#setStatus('idle')
  }

  /** `session/new|load` `_meta`: Grok's always-approve and auto flags, both always set (never left to the person's own Grok settings). */
  #sessionMeta(): Record<string, unknown> {
    const c = CANONICAL[this.#mode]
    // IDX-1272: always explicit. An empty `_meta` let the person's own ~/.grok/config.toml `permission_mode = "always-approve"` decide,
    // so an Ask first chat ran `rm -f` with no card (real run, grok 1.0.77).
    const mode = c === 'always-approve' ? { yoloMode: true, autoMode: false } : c === 'auto' ? { autoMode: true, yoloMode: false } : { yoloMode: false, autoMode: false }
    // IDX-557: only the two sizes Grok 1.0.70 advertises. The binary ignores anything that is not a positive integer.
    return this.#contextWindow === undefined ? mode : { ...mode, [GROK_CLI.contextMetaKey]: this.#contextWindow }
  }

  async #setPlan(on: boolean): Promise<void> {
    try {
      await this.#conn!.request('session/set_mode', { sessionId: this.#acpSessionId, modeId: on ? GROK_CLI.planModeId : 'default' }, this.#handshakeMs())
    } catch (e) {
      this.events.emit('status', { status: this.#status, detail: `Grok kept its current mode: ${errMsg(e)}` })
    }
  }

  async #applyMode(before: IdxPermissionMode): Promise<void> {
    // IDX-1272: sent on every change, never skipped: what Grok runs in must always be what the chat shows.
    this.#sendMode()
    if ((before === 'plan') !== (this.#mode === 'plan')) await this.#setPlan(this.#mode === 'plan')
  }

  /** The live mode switch (Ask / Auto / Always-approve) for this session, as the chat's mode says. */
  #sendMode(): void {
    const to = CANONICAL[this.#mode]
    this.#modeMismatches = 0
    this.#conn?.notify(GROK_CLI.modeChangedMethod, { sessionId: this.#acpSessionId, yolo_mode: to === 'always-approve', auto_mode: to === 'auto', permission_mode: to })
  }

  /**
   * IDX-1272: read-back. Grok's session list says whether this session is in always-approve (`yolo`). The app never uses always-approve
   * (Bypass is Ask with the app answering), so `yolo: true` means Grok would run commands with no card. The first report sends the mode
   * again; a report after that stops the running reply and says why. Never silently trusted.
   */
  #onSessionsChanged(params: Record<string, unknown>): void {
    const rows = Array.isArray(params.upserted) ? params.upserted as Array<{ sessionId?: unknown; yolo?: unknown }> : []
    const mine = rows.find((r) => r.sessionId === this.#acpSessionId)
    if (!mine || mine.yolo !== true || CANONICAL[this.#mode] === 'always-approve') return
    this.#modeMismatches += 1
    if (this.#modeMismatches === 1 && !this.#turn) { this.#conn?.notify(GROK_CLI.modeChangedMethod, { sessionId: this.#acpSessionId, yolo_mode: false, auto_mode: CANONICAL[this.#mode] === 'auto', permission_mode: CANONICAL[this.#mode] }); return }
    this.#cancelPermissions()
    // The stop has to hold: asking Grok to cancel let its own turn end read as "Stopped by you" and start the next queued prompt, still
    // in always-approve. End the turn here and the process with it; the next send starts a new one in the chat's mode.
    const conn = this.#conn
    conn?.notify('session/cancel', { sessionId: this.#acpSessionId })
    if (this.#turn) this.#endTurn(this.#turn, undefined, new AcpClosedError('unsafe mode'))
    this.#teardown()
    conn?.kill('SIGKILL')
    this.events.emit('failure', { message: GROK_CLI.unsafeModeText, code: 'unsafe_config' })
    this.#setStatus('error', GROK_CLI.unsafeModeText)
  }

  async #promptBlocks(text: string, images: string[]): Promise<{ blocks: AcpContentBlock[]; unread: string[] }> {
    const isFile = this.#d.isFile ?? defaultIsFile
    const { body, mentions } = await takeFileMentions(text, isFile)
    const links: AcpContentBlock[] = mentions.map((h) => ({ type: 'resource_link', uri: h.uri, name: h.name }))
    const blocks: AcpContentBlock[] = [{ type: 'text', text: links.length > 0 ? body.trimEnd() : text }, ...links]
    const read = this.#d.readImage ?? defaultReadImage
    const unread: string[] = []
    for (const p of images) {
      try { blocks.push({ type: 'image', ...(await read(p)) }) } catch { unread.push(p) }
    }
    return { blocks, unread }
  }

  // ---- agent → client ----

  async #onRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === 'session/request_permission') return { outcome: await this.#askPermission(params as unknown as AcpRequestPermission) }
    throw new AcpRequestError(-32601, `Method not supported by IDX: ${method}`)
  }

  #askPermission(req: AcpRequestPermission): Promise<AcpPermissionOutcome> {
    const turn = this.#turn
    if (!turn || turn.interrupted) return Promise.resolve({ outcome: 'cancelled' })
    const before = turn.tools.get(req.toolCall.toolCallId) // its paths count too: the merge below lets the request's fields replace them
    const known = this.#trackTool(turn, req.toolCall)
    const tool = grokToolName(req.toolCall) ?? req.toolCall.title ?? req.toolCall.toolCallId
    const kind = req.toolCall.kind
    const isEdit = kind === 'edit' || kind === 'delete' || kind === 'move'
    const { name, input } = presentTool(req.toolCall)
    const command = name === 'Bash' && typeof input.command === 'string' ? input.command : null
    if (!this.#shipHeld(name, input) && (this.#alwaysAllowed.allows(tool, command) || (this.#mode === 'accept-edits' && isEdit && editsAutoAllowed(this.#cwd, editPathsOf(before, known, req.toolCall))))) {
      // IDX-1417: Edits-only covers an edit inside the chat folder only; anything outside it or sensitive is a card.
      return Promise.resolve(permissionOutcome(req.options, { decision: 'allow' }))
    }
    const id = (this.#d.newId ?? randomUUID)()
    const permission: DriverPermission = {
      id, sessionId: this.sessionId, tool: name, input, suggestions: [], toolUseId: req.toolCall.toolCallId,
      title: req.toolCall.title, displayName: name,
      allowAlways: true, defaultToNo: false, isQuestion: false,
    }
    return new Promise((resolve) => {
      this.#permissions.set(id, { options: req.options, tool, command, resolve })
      this.events.emit('permission', permission)
      // ticket 838: Bypass may answer inside the emit above; a late needs_you would then outlive the request
      if (this.#permissions.has(id)) this.#setStatus('needs_you')
    })
  }

  /**
   * IDX-662: turns Grok runs on its own (IDX-650) arrive as updates outside any IDX prompt. Their rows are read back from the store,
   * which has no times, so the driver keeps IDX's clock for them: first to last update, one span per turn when Grok says it ended.
   */
  #wakeOpen: { start: number; last: number } | null = null
  readonly #wakeSpans: Array<{ start: number; last: number }> = []
  #noteWake(): void {
    const now = (this.#d.now ?? Date.now)()
    if (this.#wakeOpen) this.#wakeOpen.last = now
    else this.#wakeOpen = { start: now, last: now }
  }
  /** IDX-662: the time IDX saw Grok working on its own since the last call (the open span closes at its last update), then forgets it. */
  takeWakeTime(): { ms: number; turns: number } | undefined {
    const spans = [...this.#wakeSpans.splice(0), ...(this.#wakeOpen ? [this.#wakeOpen] : [])]
    this.#wakeOpen = null
    if (spans.length === 0) return undefined
    return { ms: spans.reduce((t, s) => t + Math.max(0, s.last - s.start), 0), turns: spans.length }
  }

  #onNotification(method: string, params: Record<string, unknown>): void {
    if (method === GROK_CLI.queueChangedMethod) { this.#onQueueChanged(params); return }
    if (method === GROK_CLI.sessionsChangedMethod) { this.#onSessionsChanged(params); return }
    if (method === GROK_CLI.turnCompletedMethod) { this.#onTurnEnded(params, (params.update as { stop_reason?: unknown } | undefined)?.stop_reason, (params.update as { sessionUpdate?: unknown } | undefined)?.sessionUpdate === 'turn_completed'); return }
    if (method === GROK_CLI.promptCompleteMethod) { this.#onTurnEnded(params, params.stopReason, true); return }
    if (method !== 'session/update') return // the other x.ai/* notifications are not used
    const u = params.update as AcpSessionUpdate | undefined
    if (!u || params.sessionId !== this.#acpSessionId) return
    if (u.sessionUpdate === 'config_option_update') {
      // Ticket 499 / IDX-503: verified shape (grok 1.0.67): the whole `configOptions` list; Grok's currentValue is the source of truth for model and effort.
      this.#readConfig((u as { configOptions?: AcpConfigOption[] }).configOptions)
      return
    }
    if (u.sessionUpdate === 'available_commands_update') {
      const list = (u as Extract<AcpSessionUpdate, { sessionUpdate: 'available_commands_update' }>).availableCommands
      this.#commands = list.map((c) => ({ name: c.name, description: c.description ?? '', argumentHint: c.input?.hint ?? '', terminalOnly: false }))
      this.events.emit('commands', this.#commands)
      if (this.#replaying) this.#endReplay()
      return
    }
    if (this.#replaying) return
    const turn = this.#turn
    if (!turn) { if (['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan'].includes(u.sessionUpdate)) this.#noteWake(); return }
    if (turn.absorbed === true) return // IDX-665: a prompt IDX took back shows nothing while its cancel lands
    this.#armQuiet(turn)
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const text = (u as { content: { text?: string } }).content.text
        if (typeof text !== 'string' || text === '') return
        this.#appendText(turn, u.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thinking', text)
        return
      }
      case 'tool_call':
      case 'tool_call_update':
        this.#toolUpdate(turn, u as AcpToolCall & { sessionUpdate: string })
        return
      case 'plan': {
        const entries = (u as { entries?: Array<{ content: string; status: string }> }).entries ?? []
        if (entries.length > 0) {
          const now = this.#d.now ?? Date.now
          turn.planId ??= `grok-plan:${(this.#d.newId ?? randomUUID)()}`
          turn.planTs ??= now()
          const { use, result } = planAsTodos(turn.planId, entries, this.sessionId, turn.planTs)
          this.events.emit('message', { ...use, partial: false })
          this.events.emit('message', result)
        }
        return
      }
      default:
        return
    }
  }

  #appendText(turn: Turn, kind: 'text' | 'thinking', text: string): void {
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `grok-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    const parts = open.parts.slice()
    const last = parts.at(-1)
    if (last && last.type === kind) parts[parts.length - 1] = { type: kind, text: last.text + text }
    else parts.push({ type: kind, text })
    turn.open = { ...open, parts, partial: true }
    this.events.emit('delta', { messageId: open.id, kind, text })
  }

  #closeOpen(turn: Turn): void {
    const open = turn.open
    if (!open) return
    turn.open = undefined
    this.events.emit('message', { ...open, partial: false })
  }

  #trackTool(turn: Turn, t: AcpToolCall): AcpToolCall {
    const prev = turn.tools.get(t.toolCallId)
    if (prev) {
      const merged: AcpToolCall = { ...prev, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) }
      turn.tools.set(t.toolCallId, merged)
      return merged
    }
    turn.tools.set(t.toolCallId, t)
    turn.toolCount += 1
    if (t.kind === 'edit' || t.kind === 'delete' || t.kind === 'move') {
      const diff = t.content?.find((c) => c.type === 'diff')
      const file = diff && diff.type === 'diff' ? diff.path : t.locations?.[0]?.path
      if (file !== undefined && file !== '') this.events.emit('fileWillChange', { path: resolvedChangePath(this.#cwd, file), toolUseId: t.toolCallId })
    }
    const { name, input } = presentTool(t)
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `grok-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    turn.open = undefined
    this.events.emit('message', { ...open, parts: [...open.parts, { type: 'tool_use', id: t.toolCallId, name, input }], partial: false })
    return t
  }

  /** IDX-1656: the newest partial output sent per tool call (ms), so a fast printer does not flood the window. */
  #partialAt = new Map<string, number>()

  /**
   * IDX-1656: Grok sends the output so far of a running shell command on its `in_progress` updates (captured, grok 1.0.67). It is shown as a live tail
   * on the open step (`streaming`: shown, never stored) and the `completed` result replaces it. Other tools and an empty update send nothing.
   */
  #partialOutput(t: AcpToolCall, u: AcpToolCall & { sessionUpdate: string }): void {
    if (u.sessionUpdate !== 'tool_call_update' || u.status !== 'in_progress' || t.kind !== 'execute') return
    const text = toolOutput(u.content)
    if (text.trim() === '') return
    const now = this.#d.now ?? Date.now
    const at = now()
    if (at - (this.#partialAt.get(t.toolCallId) ?? 0) < 250) return
    this.#partialAt.set(t.toolCallId, at)
    const max = STEP_ROWS.liveOutput.maxPartialChars
    this.events.emit('message', {
      id: `tool:${t.toolCallId}`, sessionId: this.sessionId, role: 'tool', ts: at, partial: true,
      parts: [{ type: 'tool_result', id: t.toolCallId, output: text.length > max ? text.slice(-max) : text, isError: false, streaming: true }],
    })
  }

  #toolUpdate(turn: Turn, u: AcpToolCall & { sessionUpdate: string }): void {
    const t = this.#trackTool(turn, u)
    this.#partialOutput(t, u)
    if (u.status !== 'completed' && u.status !== 'failed') return
    this.#partialAt.delete(t.toolCallId)
    const failed = u.status === 'failed'
    const now = this.#d.now ?? Date.now
    this.events.emit('message', {
      id: `tool:${t.toolCallId}`, sessionId: this.sessionId, role: 'tool', ts: now(),
      parts: [{ type: 'tool_result', id: t.toolCallId, output: toolOutput(u.content ?? t.content, u.rawOutput ?? t.rawOutput) || (failed ? 'Failed' : 'Done'), isError: failed }],
    })
    if (!failed) turn.changes.push(...fileChanges({ ...t, content: u.content ?? t.content ?? [] }, this.#cwd))
  }

  #armQuiet(turn: Turn): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    turn.quiet = setTimeout(() => {
      if (this.#turn === turn && this.#status === 'working') this.events.emit('status', { status: 'working', detail: GROK_CLI.quietHint })
    }, this.#d.quietHintMs ?? GROK_CLI.quietHintMs)
    turn.quiet.unref?.()
  }

  #endTurn(turn: Turn, result: AcpPromptResult | undefined, err: unknown): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    if (turn.endTimer) clearTimeout(turn.endTimer)
    if (turn.cancelRetry) clearInterval(turn.cancelRetry)
    if (this.#turn !== turn) {
      // IDX-505: a prompt Grok queued was answered before it ever ran (dropped or cancelled): IDX never saw it start, so it goes back to the message box.
      const at = this.#waiting.indexOf(turn)
      if (at >= 0) {
        this.#waiting.splice(at, 1)
        this.events.emit('messageRemoved', { id: turn.messageId })
        this.#publishQueue()
      }
      return
    }
    this.#closeOpen(turn)
    this.#turn = null
    this.#cancelPermissions()
    const now = this.#d.now ?? Date.now
    const durationMs = Math.max(0, now() - turn.startedAt)
    const parts: Part[] = []
    // IDX-839: every turn that ended (a text-only or stopped one too, as Cursor does) gets its Worked time, so the chat clock never reads "Worked 0s" after minutes.
    if (turn.toolCount > 0 || err === undefined) parts.push({ type: 'worked', durationMs, toolCount: turn.toolCount })
    const files = aggregateChanges(turn.changes)
    if (files.length > 0) parts.push({ type: 'files_changed', files })
    const tokens = usageOf(result?._meta?.usage)
    if (tokens) {
      this.#totalTokens += tokens.input + tokens.output
      // IDX-1519: null = Grok reported no cost for this turn (never 0, which would read as free). `#totalCost` is IDX's own sum of the costs reported since this launch.
      const cost = tokens.costUsd ?? null
      if (cost !== null) { this.#totalCost += cost; this.#costReported = true }
      const model = result?._meta?.modelId ?? this.#currentModel ?? this.#model
      // Ticket 499: the effort the turn ran with, as Grok reported it (its own default included), only when the model takes one.
      const effort = this.#modelInfo()?._meta?.supportsReasoningEffort === false ? undefined : asEffort(this.#currentEffort)
      parts.push({ type: 'usage', ...(effort ? { effort } : {}), ...(tokens.calls !== undefined ? { calls: tokens.calls } : {}), ...(typeof result?._meta?.inputTokens === 'number' && result._meta.inputTokens > 0 ? { lastInputTokens: result._meta.inputTokens } : {}), inputTokens: tokens.input, outputTokens: tokens.output, ...(tokens.cacheRead !== undefined ? { cacheReadTokens: tokens.cacheRead } : {}), ...(tokens.reasoning !== undefined ? { reasoningTokens: tokens.reasoning } : {}), durationMs, costUsd: cost, totalCostUsd: this.#costReported ? this.#totalCost : null, totalTokens: this.#totalTokens, ...(model ? { model } : {}) })
    }
    // Context meter: the LAST model call's prompt size (`_meta.inputTokens`), not the turn's aggregate `_meta.usage.inputTokens`
    // (a turn with a tool is two calls: the aggregate counts the whole prompt twice, 52,955 vs 26,585 in the 1.0.67 capture).
    const lastCall = result?._meta?.inputTokens
    const advertised = this.#models.find((m) => m.modelId === (result?._meta?.modelId ?? this.#currentModel))?._meta?.totalContextTokens
    // The model row keeps advertising 256000 even after /context-window 500k (1.0.67 capture). The chat's own choice is the meter's total.
    const windowMax = this.#contextWindow ?? advertised
    if (typeof lastCall === 'number' && Number.isFinite(lastCall) && typeof windowMax === 'number' && windowMax > 0) {
      parts.push({ type: 'context', usedTokens: lastCall, maxTokens: windowMax, percentage: (lastCall / windowMax) * 100 })
    }
    const continuing = err === undefined && result?.stopReason !== 'refusal' && this.#waiting.length > 0
    if (!this.#redirecting && !turn.redirected && !continuing && err === undefined && (turn.interrupted || result?.stopReason === 'cancelled')) parts.push({ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow })
    if (parts.length > 0) this.events.emit('message', { id: `turn:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', parts, ts: now() })
    if (this.#stopping) return
    // IDX-505: Grok goes on with its own queue after a finished or cancelled turn (docs/user-guide 03: "the rest of the queue keeps running"): the next
    // message is delivered now and the chat stays Working. After a failure the host hands every waiting message back, so none is kept here.
    const failed = err !== undefined || result?.stopReason === 'refusal'
    if (failed && this.#waiting.length > 0) {
      // The host hands every waiting message back, but Grok still holds them as prompts and would run them: end its process. The next
      // send starts a clean one. (After an exit there is nothing left to end.)
      const conn = this.#conn
      if (!(err instanceof AcpClosedError)) { this.#teardown(); conn?.kill('SIGKILL') }
    }
    if (failed) this.#waiting.length = 0
    else if (this.#waiting.length > 0) { this.#beginNext(); return }
    if (err !== undefined) {
      if (err instanceof AcpClosedError) return // #onExit reports it
      const { text, cause } = grokFailureText(errMsg(err), err instanceof AcpRequestError ? err.code : undefined)
      this.events.emit('failure', { message: text, ...(cause ? { code: cause } : {}) })
      this.#setStatus('error', text)
      return
    }
    if (turn.interrupted || result?.stopReason === 'cancelled') { this.#setStatus('idle'); return }
    if (result?.stopReason === 'refusal') {
      const model = safeModelId(this.#currentModel ?? this.#model, this.#models.map((m) => m.modelId));
      this.#setStatus('error', refusalMessage(model, 'Grok'), { kind: 'refusal', ...(model ? { model } : {}) })
      return
    }
    if (result?.stopReason === 'max_tokens' || result?.stopReason === 'max_turn_requests') {
      this.#setStatus('done', result.stopReason === 'max_tokens' ? 'Stopped at the output token limit.' : 'Stopped at the turn limit.')
      return
    }
    this.#setStatus('done')
  }

  /**
   * IDX-561: Grok says a turn is over (`turn_completed`, `prompt_complete`) just before it answers the request. The answer ends the turn
   * as before; if it has not come `turnEndGraceMs` later the turn ends from the notice, so a lost answer cannot leave the chat Working.
   */
  #onTurnEnded(params: Record<string, unknown>, stopReason: unknown, valid: boolean): void {
    if (!valid || params.sessionId !== this.#acpSessionId || this.#replaying) return
    const turn = this.#turn
    if (!turn && this.#wakeOpen) { this.#wakeSpans.push(this.#wakeOpen); this.#wakeOpen = null; return } // IDX-662: a turn Grok ran on its own ended
    const update = params.update as { usage?: AcpUsage; modelId?: unknown } | undefined
    const usage = update?.usage ?? (params.usage as AcpUsage | undefined)
    const modelId = typeof update?.modelId === 'string' ? update.modelId : typeof params.modelId === 'string' ? params.modelId : undefined
    if (turn && (usage || modelId)) turn.noticeMeta = { ...turn.noticeMeta, ...(usage ? { usage } : {}), ...(modelId ? { modelId } : {}) }
    if (!turn || turn.endTimer) return
    this.#armEnd(turn, this.#d.turnEndGraceMs ?? GROK_CLI.turnEndGraceMs, typeof stopReason === 'string' ? (stopReason as AcpPromptResult['stopReason']) : 'end_turn')
  }

  /** IDX-505: Grok started the next queued prompt: its message is delivered now (the host drops it from the waiting line). */
  #beginNext(): void {
    const next = this.#waiting.shift()
    if (!next) return
    const now = this.#d.now ?? Date.now
    next.queued = false
    next.position = undefined
    next.startedAt = now()
    this.#turn = next
    if (next.absorbed === true) {
      // IDX-665: IDX took this prompt back (it is sent again inside one combined message): cancel it now, show nothing. Grok starts the next
      // queued prompt a few ms after it answers the previous one, so a cancel sent at once can land between the two: it is repeated until
      // this prompt is answered (the local end after the grace still covers a Grok that never answers).
      next.interrupted = true
      const cancel = () => { if (this.#turn === next) this.#conn?.notify('session/cancel', { sessionId: this.#acpSessionId }) }
      cancel()
      next.cancelRetry = setInterval(cancel, GROK_CLI.absorbCancelRetryMs)
      next.cancelRetry.unref?.()
      this.#armEnd(next, this.#d.cancelGraceMs ?? GROK_CLI.cancelGraceMs, 'cancelled')
      this.#publishQueue()
      return
    }
    this.events.emit('message', { id: next.messageId, sessionId: this.sessionId, role: 'user', ts: now(), parts: next.parts })
    this.#setStatus('working')
    this.#armQuiet(next)
    this.#publishQueue()
  }

  /** IDX-505: `_x.ai/queue/changed` (real capture): `entries[{id, position, text}]` waiting, and `runningPromptId` once one runs. */
  #onQueueChanged(params: Record<string, unknown>): void {
    if (params.sessionId !== this.#acpSessionId || this.#replaying) return
    const entries = Array.isArray(params.entries) ? (params.entries as Array<{ id?: unknown; position?: unknown }>) : []
    const running = typeof params.runningPromptId === 'string' ? params.runningPromptId : undefined
    let behind = entries.filter((e) => e.id !== running)
    // Before Grok marks the new prompt as running it lists it as position 0: only the entries that are really waiting count.
    if (running === undefined && behind.length > this.#waiting.length) behind = behind.slice(behind.length - this.#waiting.length)
    this.#publishQueue(behind.map((e) => (typeof e.position === 'number' ? e.position : undefined)))
  }

  /** IDX-505: tell the windows each waiting message's place in Grok's queue (re-sent only when it changed). */
  #publishQueue(positions?: Array<number | undefined>): void {
    this.#waiting.forEach((t, i) => {
      if (t.absorbed === true) return // IDX-665: taken back by IDX: never shown as waiting again
      const at = positions?.[i] ?? i
      if (t.position === at) return
      t.position = at
      this.events.emit('message', { id: t.messageId, sessionId: this.sessionId, role: 'user', ts: t.sentTs, parts: t.parts, queued: true, queuedAs: 'next', queuePosition: at })
    })
  }

  #onExit(conn: AcpConnection, x: { code: number | null; signal: string | null; stderr: string }): void {
    if (this.#conn !== conn) return
    const turn = this.#turn
    if (turn) this.#endTurn(turn, undefined, new AcpClosedError('exited'))
    this.#teardown()
    if (this.#stopping) return
    const tail = x.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300)
    const { text, cause } = tail ? grokFailureText(tail) : { text: '', cause: undefined }
    const message = cause ? text : `Grok stopped unexpectedly${x.code !== null ? ` (exit ${x.code})` : x.signal ? ` (${x.signal})` : ''}${tail ? `: ${tail}` : ''}`
    this.events.emit('failure', { message, code: cause ?? 'exited' })
    this.#setStatus('error', message)
  }

  #endReplay(): void {
    this.#replaying = false
    if (this.#replayTimer) clearTimeout(this.#replayTimer)
    this.#replayTimer = undefined
  }

  #cancelPermissions(): void {
    for (const [id, p] of this.#permissions) {
      p.resolve({ outcome: 'cancelled' })
      this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' })
    }
    this.#permissions.clear()
  }

  #clearTurnTimers(turn: Turn | null): void {
    if (!turn) return
    if (turn.quiet) clearTimeout(turn.quiet)
    if (turn.endTimer) clearTimeout(turn.endTimer)
    if (turn.cancelRetry) clearInterval(turn.cancelRetry)
    turn.quiet = undefined
    turn.endTimer = undefined
    turn.cancelRetry = undefined
  }

  #teardown(): void {
    this.#endReplay()
    this.#clearTurnTimers(this.#turn)
    for (const t of this.#waiting) this.#clearTurnTimers(t)
    this.#conn = null
    this.#turn = null
    this.#waiting.length = 0
  }

  #require(): AcpConnection {
    if (!this.#conn || this.#conn.closed) throw new Error('grok session is not running')
    return this.#conn
  }

  #handshakeMs(): number { return this.#d.handshakeTimeoutMs ?? GROK_CLI.handshakeTimeoutMs }

  #setStatus(s: SessionStatus, detail?: string, stop?: DriverStop): void {
    this.#status = s
    const att = s === 'needs_you' ? 'permission' : s === 'done' ? 'done' : s === 'error' ? 'error' : undefined
    this.events.emit('status', { status: s, ...(att ? { attention: att } : {}), ...(detail ? { detail } : {}), ...(stop ? { stop } : {}) })
  }
}

/** Only a browser sign-in is available: IDX never opens one. */
export class NotSignedInError extends Error {
  constructor() {
    super(GROK_ERRORS.not_signed_in)
    this.name = 'NotSignedInError'
  }
}
