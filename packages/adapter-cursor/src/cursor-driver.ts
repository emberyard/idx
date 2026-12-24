import { randomUUID } from 'node:crypto'
import { editPathsOf } from '@idx/protocol/safe-path'
import { EventEmitter } from 'node:events'
import { basename, dirname } from 'node:path'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { unreadablePictures } from '@idx/protocol'
import { buildBundle } from '@idx/protocol/send-bundle'
import { ACP_TURN, CURSOR_CLI, INTERRUPT, refusalMessage, safeModelId } from '@idx/protocol/config'
import { diagnoseStart, startNoOutputMs } from '@idx/protocol/config-start-failure'
import type {
  CommandInfo, DriverEvents, DriverMessage, DriverPermission, FileChange, IdxPermissionMode, ModelOption, Part,
  PermissionAnswer, ResumeOptions, SendInput, SessionDriver, SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import { acpMcpServers } from '@idx/protocol/driver'
import type { DriverStop } from '@idx/protocol/driver'
import {
  AcpClosedError, AcpConnection, AcpRequestError, realAcpSpawn,
  type AcpContentBlock, type AcpInitializeResult, type AcpPermissionOutcome, type AcpPromptResult, type AcpRequestPermission,
  type AcpSessionUpdate, type AcpSpawn, type AcpToolCall,
} from '@idx/acp'
import {
  aggregateChanges, autoApproves, blockedReply, classifySetup, cursorFailureText, fileChanges, isChatId, isEditKind, isIncludedModel, isRouterModel, resolvedChangePath,
  launchArgs, permissionOutcome, pickIncludedModel, presentTool, toModelOptions, toolOutput, type CursorSetup, type ModelMethod,
} from './cursor-map.js'

export interface CursorDeps {
  /** The `cursor-agent` to spawn (host: the resolved path; throws CursorNotFound when there is none). */
  cursorPath: () => string | Promise<string>
  spawn?: AcpSpawn | undefined
  baseEnv?: Record<string, string | undefined> | undefined
  clientVersion?: string | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  handshakeTimeoutMs?: number | undefined
  quietHintMs?: number | undefined
  /** Overrides `CURSOR_CLI.cancelGraceMs` in tests. */
  cancelGraceMs?: number | undefined
  /** Overrides `ACP_TURN.settleWaitMs` in tests. */
  settleWaitMs?: number | undefined
  /** The installed CLI's build id (host: from `--version`), shown in the hint on an unexplained failure. */
  cursorVersion?: (() => string | undefined) | undefined
  readImage?: ((path: string) => Promise<{ data: string; mimeType: string }>) | undefined
}

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const defaultReadImage = async (path: string) => ({ data: (await readFile(path)).toString('base64'), mimeType: IMAGE_MIME[extname(path).toLowerCase()] ?? 'image/png' })
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface Turn {
  startedAt: number
  open: DriverMessage | undefined
  tools: Map<string, AcpToolCall>
  toolCount: number
  changes: FileChange[]
  text: string
  interrupted: boolean
  /** The person's own Stop ended it (a redirect also interrupts, and writes no "Stopped" row). */
  stopped?: boolean
  quiet: ReturnType<typeof setTimeout> | undefined
  endTimer: ReturnType<typeof setTimeout> | undefined
  done: Promise<void>
}
interface PendingPermission { options: AcpRequestPermission['options']; key: string; resolve(o: AcpPermissionOutcome): void }
interface PendingPlan { resolve(accepted: boolean | 'cancelled'): void }
/** IDX-949: a `cursor/ask_question` waiting for the person. `options` maps each question's labels back to the ids Cursor wants in the answer. */
interface PendingQuestion { questions: Array<{ id: string; prompt: string; options: Array<{ id: string; label: string }> }>; resolve(outcome: unknown): void }

/** The file an edit will write, from a diff or the first location. Empty when the CLI has not said yet. */
function editTarget(t: AcpToolCall | undefined): string | undefined {
  if (!t) return undefined
  const diff = t.content?.find((c) => c.type === 'diff')
  const file = diff && diff.type === 'diff' ? diff.path : t.locations?.[0]?.path
  return typeof file === 'string' && file !== '' ? file : undefined
}

/**
 * IDX-459: Cursor CLI over the Agent Client Protocol (`cursor-agent acp`). One long-lived process per chat, like the Gemini
 * ACP driver: streamed text, tool steps, approve/deny cards, stop (`session/cancel`), resume (`--resume <chat id>`).
 * Design note and the evidence for every choice: docs/adapters/cursor.md.
 */
export class CursorAcpDriver implements SessionDriver {
  readonly kind = 'cursor' as const
  /** IDX-547: takes SendInput.context (Working rules, shell runs) as its own text block ahead of the prompt. */
  readonly acceptsContext = true
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  readonly #d: CursorDeps
  #status: SessionStatus = 'idle'
  #conn: AcpConnection | null = null
  /** IDX-551: the connection of the start in progress (kept after an exit tears `#conn` down), read to say why the start failed. */
  #openConn: AcpConnection | null = null
  #acpSessionId: string | undefined
  #providerSessionId: string | undefined
  #cwd = ''
  #bin = CURSOR_CLI.binaryNames[0]!
  #model: string | undefined
  #mode: IdxPermissionMode = 'ask'
  #setup: CursorSetup = { models: [], currentModel: undefined, modelMethods: [], modelMethod: undefined, modelConfigId: undefined, modes: [], currentMode: undefined }
  #currentModel: string | undefined
  #commands: CommandInfo[] = []
  #version = ''
  #turn: Turn | null = null
  /** Settles when the last `session/prompt` is answered, also after the turn was ended here; null once it has. */
  #inflight: Promise<void> | null = null
  #permissions = new Map<string, PendingPermission>()
  #plans = new Map<string, PendingPlan>()
  #questions = new Map<string, PendingQuestion>()
  #stopping = false
  /** A model Cursor runs that is not in the included set and could not be switched: sends are refused (never billed silently). */
  #blocked: string | undefined
  #alwaysAllowed = new Set<string>()
  #shipHold: ((tool: string, input: unknown) => string | null) | undefined
  /** IDX-1411: the host's ship-hold check; a held request is never answered from the Always memory or an auto-approve rule. */
  setShipHold(check: (tool: string, input: unknown) => string | null): void { this.#shipHold = check }
  #shipHeld(tool: string, input: unknown): boolean {
    if (!this.#shipHold) return false
    try { return this.#shipHold(tool, input) !== null } catch { return true }
  }

  constructor(sessionId: string, deps: CursorDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#status }
  get providerSessionId(): string | undefined { return this.#providerSessionId }
  get running(): boolean { return this.#conn !== null && !this.#conn.closed }

  async start(opts: StartOptions): Promise<void> { await this.#launch(opts, undefined) }

  async resume(opts: ResumeOptions): Promise<void> {
    if (opts.fork === true) {
      const message = 'Cursor chats cannot be forked from IDX.'
      this.events.emit('failure', { message, code: 'unsupported' })
      throw new Error(message)
    }
    if (!isChatId(opts.providerSessionId)) throw new Error(`Not a Cursor chat id: ${opts.providerSessionId}`)
    await this.#launch(opts, opts.providerSessionId)
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    const conn = this.#require()
    if (this.#blocked !== undefined) throw new Error(this.#blocked)
    if (this.#turn) {
      if (input.redirect === true) await this.interrupt({ redirect: true })
      await this.#turn?.done
    }
    // A turn ended on this side (Stop, then the cancel grace ran out) may still be open on the CLI: wait for its answer first, or its
    // late text lands in this reply.
    if (this.#inflight) {
      conn.notify('session/cancel', { sessionId: this.#acpSessionId })
      let t: ReturnType<typeof setTimeout> | undefined
      await Promise.race([this.#inflight, new Promise<void>((r) => { t = setTimeout(r, this.#d.settleWaitMs ?? ACP_TURN.settleWaitMs); t.unref?.() })])
      if (t) clearTimeout(t)
      this.#inflight = null
    }
    const now = this.#d.now ?? Date.now
    const messageId = (this.#d.newId ?? randomUUID)()
    // IDX-1626: messages sent together keep their own row and pictures; one prompt reads them in order.
    const prompt = await buildBundle(input, (text, imgs) => this.#promptBlocks(text, imgs))
    const rowIds = prompt.items.map((_, i) => (i === 0 ? messageId : (this.#d.newId ?? randomUUID)()))
    prompt.items.forEach((item, i) => {
      const parts: Part[] = [{ type: 'text', text: item.text }, ...item.imagePaths.map((path) => ({ type: 'image' as const, path }))]
      if (prompt.unread[i]!.length > 0) parts.push({ type: 'notice', kind: 'info', title: unreadablePictures(prompt.unread[i]!), tone: 'warning' })
      this.events.emit('message', { id: rowIds[i]!, sessionId: this.sessionId, role: 'user', ts: now(), parts })
    })
    if (input.context) prompt.blocks.unshift({ type: 'text', text: input.context })
    let finish: () => void = () => undefined
    const turn: Turn = {
      startedAt: now(), open: undefined, tools: new Map(), toolCount: 0, changes: [], text: '', interrupted: false, quiet: undefined, endTimer: undefined,
      done: new Promise<void>((r) => { finish = r }),
    }
    this.#turn = turn
    this.#setStatus('working')
    this.#armQuiet(turn)
    const open: Promise<void> = conn.request<AcpPromptResult>('session/prompt', { sessionId: this.#acpSessionId, prompt: prompt.blocks }).then(
      (result) => this.#endTurn(turn, result, undefined),
      (err: unknown) => this.#endTurn(turn, undefined, err),
    ).finally(() => { if (this.#inflight === open) this.#inflight = null; finish() })
    this.#inflight = open
    return { messageId }
  }

  async interrupt(opts?: { redirect?: boolean }): Promise<void> {
    const turn = this.#turn
    if (!turn || !this.#conn) return
    turn.interrupted = true
    if (opts?.redirect !== true) turn.stopped = true
    this.#cancelPending()
    this.#conn.notify('session/cancel', { sessionId: this.#acpSessionId })
    this.#armEnd(turn, this.#d.cancelGraceMs ?? CURSOR_CLI.cancelGraceMs, 'cancelled')
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    const question = this.#questions.get(permissionId)
    if (question) {
      this.#questions.delete(permissionId)
      question.resolve(this.#questionOutcome(question, answer))
      this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'allow' ? 'allow' : 'deny' })
      if (this.#turn && this.#permissions.size === 0 && this.#plans.size === 0 && this.#questions.size === 0) this.#setStatus('working')
      return
    }
    const plan = this.#plans.get(permissionId)
    if (plan) {
      this.#plans.delete(permissionId)
      plan.resolve(answer.decision === 'deny' ? false : true)
      this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? 'cancelled' : answer.decision })
      if (this.#turn && this.#permissions.size === 0 && this.#plans.size === 0 && this.#questions.size === 0) this.#setStatus('working')
      return
    }
    const p = this.#permissions.get(permissionId)
    if (!p) return
    this.#permissions.delete(permissionId)
    if (answer.decision === 'always') this.#alwaysAllowed.add(p.key)
    p.resolve(permissionOutcome(p.options, answer))
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? 'cancelled' : answer.decision })
    if (this.#turn && this.#permissions.size === 0 && this.#plans.size === 0 && this.#questions.size === 0) this.#setStatus('working')
  }

  /**
   * A pick is applied or refused out loud (a throw), so the host never records a chip value the CLI did not take. A model
   * outside the included set is allowed (the user chose it) but says it bills per token.
   */
  async setModel(model: string | undefined): Promise<void> {
    // "Included model" (the menu's first row, value `default`) and no model both mean: IDX picks an included one, never Cursor's router.
    const wanted = model === undefined || isRouterModel(model) ? undefined : model
    this.#model = wanted
    if (!this.running) return
    if (wanted === undefined) { await this.#settleModel(); return }
    if (!(await this.#applyModel(wanted))) {
      this.#model = this.#currentModel
      throw new Error(`Cursor kept ${this.#currentModel ?? 'its current model'}; it did not accept "${wanted}".`)
    }
  }

  async #applyModel(model: string): Promise<boolean> {
    if (model === this.#currentModel) { this.#blocked = undefined; return true }
    const methods = this.#setup.modelMethods
    if (methods.length === 0) {
      this.events.emit('status', { status: this.#status, detail: 'This Cursor CLI reported no model list, so it cannot switch models from IDX.' })
      return false
    }
    if (!this.#setup.models.some((m) => m.id === model)) {
      this.events.emit('status', { status: this.#status, detail: `Cursor has no model "${model}"; kept ${this.#currentModel ?? 'its default'}.` })
      return false
    }
    // IDX-515: try each documented way in turn (the full id, option suffix included, is what Cursor takes back). A way counts only
    // when it answers without an error AND, if the answer carries the model select, that select now shows the wanted id.
    let lastError: unknown
    for (const method of methods) {
      try {
        const result = await this.#conn!.request<{ configOptions?: Array<{ id: string; currentValue?: string }> } | null>(method, this.#modelParams(method, model), this.#handshakeMs())
        const shown = result?.configOptions?.find((o) => o.id === this.#setup.modelConfigId)?.currentValue
        if (method === 'session/set_config_option' && shown !== undefined && shown !== model) { lastError = new Error(`it answered but still shows ${shown}`); continue }
        this.#currentModel = model
        this.#blocked = undefined
        const known = this.#setup.models.find((m) => m.id === model)
        if (!isIncludedModel({ id: model, name: known?.name })) this.events.emit('status', { status: this.#status, detail: CURSOR_CLI.copy.meteredWarning })
        return true
      } catch (e) {
        lastError = e
      }
    }
    this.events.emit('status', { status: this.#status, detail: `Cursor kept its current model: ${errMsg(lastError)}` })
    return false
  }

  #modelParams(method: ModelMethod, model: string): Record<string, unknown> {
    if (method === 'session/set_config_option') return { sessionId: this.#acpSessionId, configId: this.#setup.modelConfigId, value: model }
    if (method === 'session/set_model') return { sessionId: this.#acpSessionId, modelId: model }
    return { sessionId: this.#acpSessionId, modeId: model } // 2026.01.23: the "modes" are the models
  }

  async setMode(mode: IdxPermissionMode): Promise<void> {
    const before = this.#mode
    this.#mode = mode
    const spec = CURSOR_CLI.modes[mode]
    if (spec.detail !== undefined) this.events.emit('status', { status: this.#status, detail: spec.detail })
    // The other modes are IDX's own answers to permission requests, so they switch live. Plan is Cursor's own mode.
    // IDX-711: Smart Auto (`--auto-review`) is a launch flag; a running process keeps what it started with until it starts again.
    if (this.running && (mode === 'auto') !== (before === 'auto')) this.events.emit('status', { status: this.#status, detail: CURSOR_CLI.copy.autoNeedsRestart })
    const planChanged = (mode === 'plan') !== (before === 'plan')
    if (!this.running || !planChanged) return
    // IDX-515: 2026.10.22 reports real modes (agent / plan / ask), so Plan switches live with session/set_mode (the error text of the
    // capture names these ids as valid). 2026.01.23 has no modes: Plan is a launch flag, so a new chat is needed.
    const target = mode === 'plan' ? 'plan' : 'agent'
    if (!this.#setup.modes.includes(target)) { this.events.emit('status', { status: this.#status, detail: CURSOR_CLI.copy.modeNeedsNewChat }); return }
    try {
      await this.#conn!.request('session/set_mode', { sessionId: this.#acpSessionId, modeId: target }, this.#handshakeMs())
      this.#setup = { ...this.#setup, currentMode: target }
    } catch (e) {
      this.events.emit('status', { status: this.#status, detail: `${CURSOR_CLI.copy.modeKept(this.#setup.currentMode ?? before)} ${errMsg(e)}` })
    }
  }

  async supportedModels(): Promise<ModelOption[]> { return toModelOptions(this.#setup.models) }
  /** IDX-515: Cursor's own modes (agent / plan / ask on 2026.10.22; none on 2026.01.23). */
  async supportedModes(): Promise<string[]> { return [...this.#setup.modes] }
  async supportedCommands(): Promise<CommandInfo[]> { return this.#commands }

  async stop(): Promise<void> {
    const conn = this.#conn
    if (!conn) return
    this.#stopping = true
    this.#cancelPending()
    if (this.#turn) this.#closeOpen(this.#turn) // the reply so far is kept: after this only the stored rows remain
    this.#teardown()
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), CURSOR_CLI.killGraceMs)
    t.unref?.()
    this.#setStatus('idle')
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, CURSOR_CLI.killGraceMs + CURSOR_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }

  // ---- launch ----

  async #launch(opts: StartOptions, resumeId: string | undefined): Promise<void> {
    this.#mode = opts.mode
    if (opts.model !== undefined) this.#model = isRouterModel(opts.model) ? undefined : opts.model
    if (this.running && (resumeId === undefined || resumeId === this.#providerSessionId)) {
      this.#setStatus('idle')
      return
    }
    if (this.#conn) await this.stop()
    this.#stopping = false
    try {
      this.#openConn = null
      await this.#open(opts, resumeId)
    } catch (err) {
      const open = this.#openConn
      const diag = open ? diagnoseStart({ cli: 'Cursor', frames: open.framesSeen, junk: open.junkLines, stderr: open.stderrTail, timedOut: err instanceof AcpClosedError && err.timedOut, exited: err instanceof AcpClosedError && !err.timedOut, noOutputMs: startNoOutputMs(process.env) }) : null
      const { text: plain, cause } = diag ? { text: diag, cause: undefined } : cursorFailureText(errMsg(err), this.#bin)
      const text = cause || diag ? plain : `${plain} ${CURSOR_CLI.updateHint(this.#d.cursorVersion?.())}`
      this.events.emit('failure', { message: text, code: cause ?? (err instanceof AcpClosedError ? 'exited' : undefined) })
      const conn = this.#conn
      this.#teardown()
      conn?.kill('SIGKILL')
      this.#setStatus('error')
      throw new Error(text)
    }
  }

  async #open(opts: StartOptions, resumeId: string | undefined): Promise<void> {
    const file = await this.#d.cursorPath()
    this.#bin = basename(file)
    const env: Record<string, string> = {}
    const base: Record<string, string | undefined> = { ...(this.#d.baseEnv ?? {}) }
    for (const k of opts.envUnset ?? []) delete base[k]
    for (const [k, v] of Object.entries({ ...base, ...opts.profileEnv })) if (typeof v === 'string') env[k] = v
    env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
    const proc = (this.#d.spawn ?? realAcpSpawn)(file, launchArgs(this.#mode, resumeId), { cwd: opts.cwd, env })
    this.#cwd = opts.cwd
    const conn = new AcpConnection(proc, {
      request: (m, p) => this.#onRequest(m, p),
      notification: (m, p) => this.#onNotification(m, p),
      exit: (x) => this.#onExit(conn, x),
    }, `${basename(file)} acp`)
    this.#conn = conn
    this.#openConn = conn
    const ms = this.#handshakeMs()
    const first = Math.min(ms, startNoOutputMs(process.env)) // IDX-551: silence on the first answer is a hang
    const init = await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: CURSOR_CLI.acpProtocolVersion,
      // Cursor writes files itself (the 2026.01.23 agent never calls fs/*); advertising none keeps it that way.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'idx', title: 'IDX', version: this.#d.clientVersion ?? '0' },
    }, first)
    this.#version = init.agentInfo?.version ?? ''
    // IDX never sends `authenticate`: with no stored login it would open a browser sign-in. A signed-in CLI (stored login,
    // CURSOR_API_KEY or CURSOR_AUTH_TOKEN) is already authenticated at start-up; otherwise session/new says so (not_signed_in).
    const setup = await conn.request<{ sessionId?: string } & Parameters<typeof classifySetup>[0]>('session/new', { cwd: opts.cwd, mcpServers: acpMcpServers(opts.idxServer) }, ms)
    if (typeof setup.sessionId !== 'string') throw new Error(`${basename(file)} acp returned no session id`)
    this.#acpSessionId = setup.sessionId
    // The chat id that `--resume` takes is the store id: the first session's id, then the id passed to --resume.
    this.#providerSessionId = resumeId ?? setup.sessionId
    this.#setup = classifySetup(setup)
    this.#currentModel = this.#setup.currentModel
    this.events.emit('providerSession', { providerSessionId: this.#providerSessionId })
    await this.#settleModel()
    const spec = CURSOR_CLI.modes[this.#mode]
    if (spec.detail !== undefined) this.events.emit('status', { status: this.#status, detail: spec.detail })
    this.events.emit('init', {
      providerSessionId: this.#providerSessionId, model: this.#currentModel ?? this.#model ?? '', permissionMode: this.#mode,
      claudeCodeVersion: this.#version, slashCommands: this.#commands.map((c) => c.name), terminalSlashCommands: [], capabilities: [],
    })
    this.#setStatus('idle')
  }

  /**
   * Model policy (plan caveat): the user's pick wins; otherwise a model that is not Grok / Composer is never left running
   * silently: switch to an included one, or refuse to send when there is none.
   */
  async #settleModel(): Promise<void> {
    this.#blocked = undefined
    const wanted = this.#model
    if (wanted !== undefined && wanted !== this.#currentModel) {
      if (await this.#applyModel(wanted)) return
      this.#model = undefined
    }
    if (this.#setup.models.length === 0) {
      this.events.emit('status', { status: this.#status, detail: CURSOR_CLI.copy.modelUnknown })
      return
    }
    const running = this.#currentModel
    const runningName = this.#setup.models.find((m) => m.id === running)?.name
    if (running !== undefined && isIncludedModel({ id: running, name: runningName })) return
    const preferred = pickIncludedModel(this.#setup.models.map((m) => ({ id: m.id, name: m.name })))
    if (preferred !== undefined && (await this.#applyModel(preferred))) {
      this.events.emit('status', { status: this.#status, detail: `Using ${this.#setup.models.find((m) => m.id === preferred)?.name ?? preferred} (included in your plan).` })
      return
    }
    this.#blocked = `${CURSOR_CLI.copy.noIncludedModel} (Cursor is set to ${runningName ?? running ?? 'an unknown model'}.)`
    this.events.emit('status', { status: this.#status, detail: this.#blocked })
  }

  async #promptBlocks(text: string, images: string[]): Promise<{ blocks: AcpContentBlock[]; unread: string[] }> {
    const blocks: AcpContentBlock[] = [{ type: 'text', text }]
    const read = this.#d.readImage ?? defaultReadImage
    const unread: string[] = []
    for (const p of images) {
      try { blocks.push({ type: 'image', ...(await read(p)) }) } catch { unread.push(p) }
    }
    return { blocks, unread }
  }

  // ---- agent -> client ----

  async #onRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === 'session/request_permission') return { outcome: await this.#askPermission(params as unknown as AcpRequestPermission) }
    // Cursor extension methods (cursor.com/docs/cli/acp). Newer builds only; response shapes are from the docs, not seen live.
    if (method === 'cursor/create_plan') return this.#askPlan(params)
    if (method === 'cursor/ask_question') return this.#askQuestion(params)
    if (method === 'cursor/generate_image') {
      const now = this.#d.now ?? Date.now
      this.events.emit('message', { id: `img:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', ts: now(), parts: [{ type: 'notice', kind: 'info', title: CURSOR_CLI.copy.imageDeclined, tone: 'warning' }] })
      return { outcome: 'rejected' }
    }
    throw new AcpRequestError(-32601, `Method not supported by IDX: ${method}`)
  }

  #askPermission(req: AcpRequestPermission): Promise<AcpPermissionOutcome> {
    const turn = this.#turn
    if (!turn || turn.interrupted) return Promise.resolve({ outcome: 'cancelled' })
    const before = turn.tools.get(req.toolCall.toolCallId) // its paths count too: the merge below lets the request's fields replace them
    const known = this.#trackTool(turn, req.toolCall)
    const kind = req.toolCall.kind
    const { name, input } = presentTool(req.toolCall)
    // IDX-1411: Always binds the command the card shows, never a title the CLI may share between commands.
    const key = `${kind ?? 'other'}:${kind === 'execute' && typeof input.command === 'string' ? input.command : req.toolCall.title ?? req.toolCall.toolCallId}`
    if (!this.#shipHeld(name, input) && (this.#alwaysAllowed.has(key) || autoApproves(this.#mode, kind, this.#cwd, editPathsOf(before, known, req.toolCall)))) return Promise.resolve(permissionOutcome(req.options, { decision: 'allow' }))
    const id = (this.#d.newId ?? randomUUID)()
    const permission: DriverPermission = {
      id, sessionId: this.sessionId, tool: name, input, suggestions: [], toolUseId: req.toolCall.toolCallId,
      title: req.toolCall.title, displayName: name,
      allowAlways: req.options.some((o) => o.kind === 'allow_always'), defaultToNo: false, isQuestion: false,
    }
    return new Promise((resolve) => {
      this.#permissions.set(id, { options: req.options, key, resolve })
      this.events.emit('permission', permission)
      // ticket 838: Bypass may answer inside the emit above; a late needs_you would then outlive the request
      if (this.#permissions.has(id)) this.#setStatus('needs_you')
    })
  }

  /** IDX-949: Cursor's multiple-choice question shows as the same question card as Claude's; the picks go back as option ids. */
  #askQuestion(params: Record<string, unknown>): Promise<unknown> {
    const turn = this.#turn
    if (!turn || turn.interrupted) return Promise.resolve({ outcome: { outcome: 'cancelled' } })
    const raw = Array.isArray(params.questions) ? params.questions as Array<Record<string, unknown>> : []
    const questions = raw.map((q, i) => ({
      id: String(q.id ?? i),
      prompt: String(q.prompt ?? ''),
      multi: q.allowMultiple === true,
      options: (Array.isArray(q.options) ? q.options as Array<Record<string, unknown>> : []).map((o) => ({ id: String(o.id ?? ''), label: String(o.label ?? o.id ?? '') })),
    }))
    if (questions.length === 0) return Promise.resolve({ outcome: { outcome: 'skipped', reason: 'The question had no choices.' } })
    const id = (this.#d.newId ?? randomUUID)()
    const title = typeof params.title === 'string' && params.title.trim() !== '' ? params.title : undefined
    const permission: DriverPermission = {
      id, sessionId: this.sessionId, tool: 'AskUserQuestion',
      input: { questions: questions.map((q) => ({ question: q.prompt, header: title ?? 'Question', multiSelect: q.multi, options: q.options.map((o) => ({ label: o.label, description: '' })) })) },
      suggestions: [], toolUseId: String(params.toolCallId ?? id), displayName: 'Question', allowAlways: false, defaultToNo: false, isQuestion: true,
    }
    return new Promise((resolve) => {
      this.#questions.set(id, { questions, resolve })
      this.events.emit('permission', permission)
      if (this.#questions.has(id)) { this.#status = 'needs_you'; this.events.emit('status', { status: 'needs_you', attention: 'question' }) }
    })
  }

  /** The answers are keyed by question text (as for Claude); Cursor wants option ids, in the `{ outcome: { outcome } }` shape of its docs (5 Nov 2026). Typed "Other" text has no id: it goes in the reason. */
  #questionOutcome(q: PendingQuestion, answer: PermissionAnswer): unknown {
    if (answer.decision !== 'allow') return { outcome: { outcome: 'skipped', reason: 'The person chose not to answer.' } }
    const given = answer.answers ?? {}
    const answers: Array<{ questionId: string; selectedOptionIds: string[] }> = []
    const typed: string[] = []
    for (const question of q.questions) {
      const v = given[question.prompt]
      const labels = v === undefined ? [] : Array.isArray(v) ? v : [v]
      const ids: string[] = []
      for (const label of labels) {
        const hit = question.options.find((o) => o.label === label)
        if (hit) ids.push(hit.id)
        else typed.push(`${question.prompt}: ${label}`)
      }
      if (ids.length > 0) answers.push({ questionId: question.id, selectedOptionIds: ids })
    }
    if (answers.length === 0) return { outcome: { outcome: 'skipped', reason: typed.length > 0 ? `The person answered in their own words. ${typed.join('; ')}` : 'No choice was made.' } }
    return { outcome: { outcome: 'answered', answers } }
  }

  #askPlan(params: Record<string, unknown>): Promise<unknown> {
    const turn = this.#turn
    if (!turn || turn.interrupted) return Promise.resolve({ outcome: 'cancelled' })
    const id = (this.#d.newId ?? randomUUID)()
    const permission: DriverPermission = {
      id, sessionId: this.sessionId, tool: 'ExitPlanMode', input: { plan: String(params.plan ?? ''), ...(typeof params.name === 'string' ? { title: params.name } : {}) },
      suggestions: [], toolUseId: String(params.toolCallId ?? id), displayName: 'Plan', allowAlways: false, defaultToNo: false, isQuestion: false,
    }
    return new Promise((resolve) => {
      this.#plans.set(id, { resolve: (v) => resolve({ outcome: v === 'cancelled' ? 'cancelled' : v ? 'accepted' : 'rejected' }) })
      this.events.emit('permission', permission)
      if (this.#plans.has(id)) this.#setStatus('needs_you')
    })
  }

  #onNotification(method: string, params: Record<string, unknown>): void {
    if (method === 'cursor/update_todos') { this.#todos(params); return }
    if (method !== 'session/update') return
    const u = params.update as AcpSessionUpdate | undefined
    if (!u || params.sessionId !== this.#acpSessionId) return
    if (u.sessionUpdate === 'available_commands_update') {
      const list = (u as Extract<AcpSessionUpdate, { sessionUpdate: 'available_commands_update' }>).availableCommands
      this.#commands = list.map((c) => ({ name: c.name, description: c.description ?? '', argumentHint: c.input?.hint ?? '', terminalOnly: false }))
      this.events.emit('commands', this.#commands)
      return
    }
    const turn = this.#turn
    if (!turn) return
    this.#armQuiet(turn)
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const text = (u as { content: { text?: string } }).content.text
        if (typeof text !== 'string' || text === '') return
        if (u.sessionUpdate === 'agent_message_chunk') turn.text += text
        this.#appendText(turn, u.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thinking', text)
        return
      }
      case 'tool_call':
      case 'tool_call_update':
        this.#toolUpdate(turn, u as AcpToolCall & { sessionUpdate: string })
        return
      default:
        return
    }
  }

  #todos(params: Record<string, unknown>): void {
    const turn = this.#turn
    const todos = Array.isArray(params.todos) ? params.todos as Array<Record<string, unknown>> : []
    if (!turn || todos.length === 0) return
    const id = `cursor-plan:${this.#turnKey(turn)}`
    const now = (this.#d.now ?? Date.now)()
    const items = todos.map((t) => ({ content: String(t.content ?? t.title ?? ''), activeForm: String(t.content ?? t.title ?? ''), status: String(t.status ?? 'pending') }))
    this.events.emit('message', { id, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'tool_use', id, name: 'TodoWrite', input: { todos: items } }], ts: now, partial: false })
    this.events.emit('message', { id: `tool:${id}`, sessionId: this.sessionId, role: 'tool', parts: [{ type: 'tool_result', id, output: '', isError: false }], ts: now })
  }

  #turnKey(turn: Turn): string { return String(turn.startedAt) }

  #appendText(turn: Turn, kind: 'text' | 'thinking', text: string): void {
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `cursor-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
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
      this.#noteEdit(prev, merged)
      return merged
    }
    turn.tools.set(t.toolCallId, t)
    turn.toolCount += 1
    this.#noteEdit(undefined, t)
    const { name, input } = presentTool(t)
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `cursor-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    turn.open = undefined
    this.events.emit('message', { ...open, parts: [...open.parts, { type: 'tool_use', id: t.toolCallId, name, input }], partial: false })
    return t
  }

  /** Cursor writes the file itself. Snapshot when the path is first known, including when it arrives on a later update. */
  #noteEdit(prev: AcpToolCall | undefined, t: AcpToolCall): void {
    if (!isEditKind(t.kind ?? prev?.kind)) return
    const file = editTarget(t)
    if (file === undefined || file === editTarget(prev)) return
    this.events.emit('fileWillChange', { path: resolvedChangePath(this.#cwd, file), toolUseId: t.toolCallId })
  }

  #toolUpdate(turn: Turn, u: AcpToolCall): void {
    const t = this.#trackTool(turn, u)
    if (u.status !== 'completed' && u.status !== 'failed') return
    const failed = u.status === 'failed'
    const now = this.#d.now ?? Date.now
    this.events.emit('message', {
      id: `tool:${t.toolCallId}`, sessionId: this.sessionId, role: 'tool', ts: now(),
      parts: [{ type: 'tool_result', id: t.toolCallId, output: toolOutput(u.content ?? t.content) || (failed ? 'Failed' : 'Done'), isError: failed }],
    })
    if (!failed) turn.changes.push(...fileChanges({ ...t, content: u.content ?? t.content ?? [] }, this.#cwd))
  }

  #armQuiet(turn: Turn): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    turn.quiet = setTimeout(() => {
      if (this.#turn === turn && this.#status === 'working') this.events.emit('status', { status: 'working', detail: CURSOR_CLI.quietHint })
    }, this.#d.quietHintMs ?? CURSOR_CLI.quietHintMs)
    turn.quiet.unref?.()
  }

  #armEnd(turn: Turn, ms: number, stopReason: AcpPromptResult['stopReason']): void {
    if (turn.endTimer) clearTimeout(turn.endTimer)
    turn.endTimer = setTimeout(() => {
      turn.endTimer = undefined
      if (this.#turn === turn) this.#endTurn(turn, { stopReason }, undefined)
    }, ms)
    turn.endTimer.unref?.()
  }

  #endTurn(turn: Turn, result: AcpPromptResult | undefined, err: unknown): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    if (turn.endTimer) { clearTimeout(turn.endTimer); turn.endTimer = undefined }
    if (this.#turn !== turn) return
    this.#closeOpen(turn)
    this.#turn = null
    this.#cancelPending()
    const now = this.#d.now ?? Date.now
    const durationMs = Math.max(0, now() - turn.startedAt)
    const parts: Part[] = []
    // IDX-662: Cursor reports no usage over ACP, so a turn with no tool would carry no time at all; IDX's clock is kept for every
    // turn that ended without an error, so the measured line the chat gets has no gap.
    if (turn.toolCount > 0 || err === undefined) parts.push({ type: 'worked', durationMs, toolCount: turn.toolCount })
    const files = aggregateChanges(turn.changes)
    if (files.length > 0) parts.push({ type: 'files_changed', files })
    // Cursor reports no token usage over ACP (re-tested on 2026.10.22: the prompt result and notifications carry a stopReason only), so there is no usage line.
    // `cursor-agent -p --output-format stream-json` does carry usage on its result line (fixtures/cursor-2026.10.22-print-usage.json); IDX does not drive that mode (IDX-496 docs/adapters/usage.md).
    if (err === undefined && (turn.stopped === true || (!turn.interrupted && result?.stopReason === 'cancelled'))) parts.push({ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow })
    if (parts.length > 0) this.events.emit('message', { id: `turn:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', parts, ts: now() })
    if (this.#stopping) return
    if (err !== undefined) {
      if (err instanceof AcpClosedError) return // #onExit reports it
      const { text, cause } = cursorFailureText(errMsg(err), this.#bin)
      this.events.emit('failure', { message: text, ...(cause ? { code: cause } : {}) })
      this.#setStatus('error', text)
      return
    }
    if (turn.interrupted || result?.stopReason === 'cancelled') { this.#setStatus('idle'); return }
    if (result?.stopReason === 'refusal') {
      const model = safeModelId(this.#currentModel ?? this.#model, this.#setup.models.map((m) => m.id));
      this.#setStatus('error', refusalMessage(model, 'Cursor'), { kind: 'refusal', ...(model ? { model } : {}) })
      return
    }
    if (result?.stopReason === 'max_tokens' || result?.stopReason === 'max_turn_requests') {
      this.#setStatus('done', result.stopReason === 'max_tokens' ? 'Stopped at the output token limit.' : 'Stopped at the turn limit.')
      return
    }
    // Cursor reports a blocked account as ordinary reply text and still ends the turn normally.
    const blocked = blockedReply(turn.text)
    if (blocked !== undefined) {
      const { text, cause } = cursorFailureText(blocked.startsWith('Please sign in') ? 'Please sign in to continue' : blocked, this.#bin)
      this.events.emit('failure', { message: text, ...(cause ? { code: cause } : { code: 'plan_blocked' }) })
      this.#setStatus('error', text)
      return
    }
    this.#setStatus('done')
  }

  #onExit(conn: AcpConnection, x: { code: number | null; signal: string | null; stderr: string }): void {
    if (this.#conn !== conn) return
    const turn = this.#turn
    if (turn) this.#endTurn(turn, undefined, new AcpClosedError('exited'))
    this.#teardown()
    if (this.#stopping) return
    const tail = x.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300)
    const { text, cause } = tail ? cursorFailureText(tail, this.#bin) : { text: '', cause: undefined }
    const message = cause ? text : `Cursor CLI stopped unexpectedly${x.code !== null ? ` (exit ${x.code})` : x.signal ? ` (${x.signal})` : ''}${tail ? `: ${tail}` : ''}. ${CURSOR_CLI.updateHint(this.#d.cursorVersion?.())}`
    this.events.emit('failure', { message, code: cause ?? 'exited' })
    this.#setStatus('error', message)
  }

  #cancelPending(): void {
    for (const [id, p] of this.#permissions) {
      p.resolve({ outcome: 'cancelled' })
      this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' })
    }
    this.#permissions.clear()
    for (const [id, p] of this.#plans) {
      p.resolve('cancelled')
      this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' })
    }
    this.#plans.clear()
    for (const [id, p] of this.#questions) {
      p.resolve({ outcome: { outcome: 'cancelled' } })
      this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' })
    }
    this.#questions.clear()
  }

  #teardown(): void {
    this.#conn = null
    this.#turn = null
    this.#inflight = null
  }

  #require(): AcpConnection {
    if (!this.#conn || this.#conn.closed) throw new Error('Cursor session is not running')
    return this.#conn
  }

  #handshakeMs(): number { return this.#d.handshakeTimeoutMs ?? CURSOR_CLI.handshakeTimeoutMs }

  #setStatus(s: SessionStatus, detail?: string, stop?: DriverStop): void {
    this.#status = s
    const att = s === 'needs_you' ? 'permission' : s === 'done' ? 'done' : s === 'error' ? 'error' : undefined
    this.events.emit('status', { status: s, ...(att ? { attention: att } : {}), ...(detail ? { detail } : {}), ...(stop ? { stop } : {}) })
  }
}
