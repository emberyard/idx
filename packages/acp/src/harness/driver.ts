import { randomUUID } from 'node:crypto'
import { editPathsOf } from '@idx/protocol/safe-path'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { basename, dirname, extname } from 'node:path'
import { picturesLeftOut, SteeredMessages, unreadablePictures } from '@idx/protocol'
import { ACP_TURN, ELICITATION, INTERRUPT, refusalMessage, safeModelId } from '@idx/protocol/config'
import { diagnoseStart, startNoOutputMs } from '@idx/protocol/config-start-failure'
import type {
  CommandInfo, DriverEvents, DriverMessage, DriverPermission, FileChange, IdxPermissionMode, ModelOption, Part,
  EffortId, PermissionAnswer, ResumeOptions, SendInput, SessionDriver, SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import type { SteeredRow } from '@idx/protocol'
import { acpMcpServers } from '@idx/protocol/driver'
import type { DriverStop } from '@idx/protocol/driver'
import { buildBundle } from '@idx/protocol/send-bundle'
import { AcpClosedError, AcpConnection, AcpRequestError, realAcpSpawn, type AcpSpawn } from '../connection.js'
import type {
  AcpContentBlock, AcpInitializeResult, AcpPermissionOutcome, AcpPromptResult, AcpRequestPermission, AcpSessionUpdate, AcpToolCall,
} from '../types.js'
import type { AcpHarnessConfig, HarnessErrorInfo, HarnessHost, HarnessNote, HarnessUsage } from './config.js'
import { askAnswer, askForm } from './ask-form.js'
import { HarnessChildren } from './children.js'
import {
  aggregateChanges, allowKey, autoApproves, classifySetup, effortLevelsOf, fileChanges, isEditKind, nativeMode, permissionOutcome, presentTool, resolvedChangePath, toModelOptions, toolOutput,
  type HarnessSetup,
} from './map.js'

export interface AcpHarnessDeps {
  /** The CLI binary to spawn (host: the resolved path; throws a not-found error when there is none). */
  binaryPath: () => string | Promise<string>
  spawn?: AcpSpawn | undefined
  baseEnv?: Record<string, string | undefined> | undefined
  clientVersion?: string | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  handshakeTimeoutMs?: number | undefined
  quietHintMs?: number | undefined
  /** Overrides `timing.cancelGraceMs` in tests. Stop ends the turn locally after this if `session/cancel` is ignored. */
  cancelGraceMs?: number | undefined
  /** IDX-1774: overrides `ACP_TURN.settleWaitMs` / `ACP_TURN.busyRetryMs` in tests. */
  settleWaitMs?: number | undefined
  busyRetryMs?: number | undefined
  /** The installed CLI's version (host: from `--version`), named in the hint on an unexplained failure. */
  cliVersion?: (() => string | undefined) | undefined
  readImage?: ((path: string) => Promise<{ data: string; mimeType: string }>) | undefined
}

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const defaultReadImage = async (path: string) => ({ data: (await readFile(path)).toString('base64'), mimeType: IMAGE_MIME[extname(path).toLowerCase()] ?? 'image/png' })
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** A turn that ends in IDX's own sentence: it is shown as written, never read as the CLI's error and wrapped again. */
class OwnWords extends Error {}

interface Turn {
  startedAt: number
  open: DriverMessage | undefined
  tools: Map<string, AcpToolCall>
  /** The assistant message that carries each tool_use, so a later command can replace the placeholder on the same row. */
  toolMsgs: Map<string, DriverMessage>
  toolCount: number
  changes: FileChange[]
  text: string
  usage: HarnessUsage | undefined
  interrupted: boolean
  /** ticket 1869: the person's own Stop ended it (a redirect also interrupts, and then what waits still goes). */
  stopped?: boolean
  quiet: ReturnType<typeof setTimeout> | undefined
  endTimer: ReturnType<typeof setTimeout> | undefined
  done: Promise<void>
  /** ticket 1906: the CLI went on by itself (`cfg.wakes`): no prompt is open, so silence ends it. */
  wake?: { finish(): void; timer: ReturnType<typeof setTimeout> | undefined }
  /** ticket 1906: the CLI said it tries again after a provider error, or makes room: that line stays until it goes on. */
  noted?: boolean
}
const WAKE_UPDATES: ReadonlySet<string> = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call'])
const errInfo = (e: unknown): HarnessErrorInfo => {
  const d = e instanceof AcpRequestError && e.data !== null && typeof e.data === 'object' ? e.data as { errorName?: unknown; status?: unknown } : {}
  return { ...(typeof d.errorName === 'string' ? { errorName: d.errorName } : {}), ...(typeof d.status === 'number' ? { status: d.status } : {}) }
}
interface PendingPermission { options: AcpRequestPermission['options']; card: DriverPermission; resolve(o: AcpPermissionOutcome): void }

/** The file an edit will write, from a diff or the first location. Empty when the CLI has not said yet. */
function editTarget(t: AcpToolCall | undefined): string | undefined {
  if (!t) return undefined
  const diff = t.content?.find((c) => c.type === 'diff')
  const file = diff && diff.type === 'diff' ? diff.path : t.locations?.[0]?.path
  return typeof file === 'string' && file !== '' ? file : undefined
}

/**
 * IDX-968: one ACP harness driver for every CLI that speaks the Agent Client Protocol over stdio, configured by `AcpHarnessConfig`.
 * One long-lived process per chat: streamed text and thinking, tool steps, approve/deny cards, stop (`session/cancel`), resume,
 * model and mode switching, usage. Cursor runs on it too (IDX-1966). The Grok and Gemini drivers predate it and keep their own
 * code (their behaviour is pinned by their tests); new ACP tools start here.
 */
export class AcpHarnessDriver implements SessionDriver {
  readonly kind: SessionDriver['kind']
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  readonly acceptsContext: boolean
  /** The CLI queues a second prompt itself (set from `capabilities.midTurn`); otherwise IDX holds it until the turn ends. */
  readonly queuesMidTurn: boolean
  /** IDX-1811: the CLI takes a message into the running turn (config says 'steers' AND this CLI's `initialize` advertised steering). Known after start. */
  get midTurnInput(): boolean { return this.#cfg.capabilities.midTurn === 'steers' && this.#cfg.capabilities.steeringMethod !== undefined && this.#steering }
  readonly #cfg: AcpHarnessConfig
  readonly #d: AcpHarnessDeps
  #status: SessionStatus = 'idle'
  #conn: AcpConnection | null = null
  #openConn: AcpConnection | null = null
  #acpSessionId: string | undefined
  #providerSessionId: string | undefined
  #cwd = ''
  #bin = ''
  #model: string | undefined
  #mode: IdxPermissionMode = 'ask'
  #effort: EffortId | null | undefined
  /** IDX-1269: the values the CLI's effort select lists for the current model (undefined = not seen). OpenCode drops the select on models without one. */
  #effortValues: string[] | undefined
  #setup: HarnessSetup = { models: [], currentModel: undefined, modelMethods: [], modelConfigId: undefined, modes: [], currentMode: undefined, modeConfigId: undefined }
  #currentModel: string | undefined
  #commands: CommandInfo[] = []
  #version = ''
  #loadSession = false
  #steering = false
  /** ticket 1956: follow-ups handed to the running turn, queued until the agent takes its next step. */
  readonly #steered = new SteeredMessages({
    message: (m) => { this.events.emit('message', m) },
    returned: (r) => { this.events.emit('messageReturned', r) },
  })
  #turn: Turn | null = null
  #permissions = new Map<string, PendingPermission>()
  /** Questions and plans the CLI asked (`elicitation/create` or its own methods), waiting for the person. */
  #asks = new Map<string, Pick<Parameters<HarnessHost['ask']>[0], 'answer' | 'cancelled'> & { resolve(o: unknown): void }>()
  /** IDX-1966: the CLI runs a model `models.policy` does not allow and none can be picked: sends are refused (never billed silently). */
  #blocked: string | undefined
  #children: HarnessChildren | null = null
  /** The handshake is over: what streams now is the CLI at work, not a saved chat played back. */
  #ready = false
  #stopping = false
  #shipHold: ((tool: string, input: unknown) => string | null) | undefined
  /** IDX-1411: the host's ship-hold check; a held request is never answered from the Always memory or the auto-approve rule. */
  setShipHold(check: (tool: string, input: unknown) => string | null): void { this.#shipHold = check }
  #shipHeld(tool: string, input: unknown): boolean {
    if (!this.#shipHold) return false
    try { return this.#shipHold(tool, input) !== null } catch { return true }
  }
  /** IDX-1774: the tail of the send gate (one send at a time). */
  #sendGate: Promise<void> = Promise.resolve()
  /** IDX-1774: settles when the last `session/prompt` is answered, also after IDX ended its turn locally; null once it has. */
  #inflight: Promise<void> | null = null
  #totalCost = 0
  #costSeen = false
  #totalTokens = 0

  constructor(sessionId: string, cfg: AcpHarnessConfig, deps: AcpHarnessDeps) {
    this.sessionId = sessionId
    this.#cfg = cfg
    this.#d = deps
    this.kind = cfg.kind
    this.acceptsContext = cfg.capabilities.acceptsContext
    this.queuesMidTurn = cfg.capabilities.midTurn === 'queues'
  }

  get status(): SessionStatus { return this.#status }
  get providerSessionId(): string | undefined { return this.#providerSessionId }
  get running(): boolean { return this.#conn !== null && !this.#conn.closed }

  async start(opts: StartOptions): Promise<void> { await this.#launch(opts, undefined) }

  async resume(opts: ResumeOptions): Promise<void> {
    const label = this.#cfg.label
    if (opts.fork === true) {
      const message = `${label} chats cannot be forked from IDX.`
      this.events.emit('failure', { message, code: 'unsupported' })
      throw new Error(message)
    }
    if (this.#cfg.capabilities.resume === 'none') {
      // A process that still runs this very chat (its last turn failed) needs no resume: the next message goes to it.
      if (this.running && opts.providerSessionId === this.#providerSessionId) {
        if (this.#status === 'error') this.#setStatus('idle')
        return
      }
      const message = `${label} chats cannot be resumed from IDX.`
      this.events.emit('failure', { message, code: 'unsupported' })
      throw new Error(message)
    }
    if (opts.providerSessionId === '' || this.#cfg.isResumeId?.(opts.providerSessionId) === false) throw new Error(`Not a ${label} chat id: ${opts.providerSessionId}`)
    await this.#launch(opts, opts.providerSessionId)
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.#require()
    if (this.#blocked !== undefined) throw new Error(this.#blocked)
    if (this.#turn && input.redirect === true) await this.interrupt({ redirect: true })
    else if (this.#turn && this.midTurnInput) return this.#steer(input)
    // IDX-1774: one send at a time. Two sends that both waited on the same turn (a double Retry) used to put two prompts on the CLI at
    // once, and OpenCode refused the second ("Session already has an active ACP prompt").
    const release = await this.#enterSend()
    try {
      while (this.#turn) await this.#turn.done
      const conn = this.#require()
      // A turn IDX ended on its own side (Stop, then the cancel grace ran out) may still be open on the CLI: wait for its answer first.
      await this.#settlePrevious(conn)
      return await this.#sendNow(conn, input)
    } finally {
      release()
    }
  }

  /** IDX-1774: the send gate. Resolves with the release once every earlier send has registered its turn (or failed). */
  async #enterSend(): Promise<() => void> {
    const before = this.#sendGate
    let release: () => void = () => undefined
    this.#sendGate = new Promise<void>((r) => { release = r })
    await before
    return release
  }

  /** IDX-1774: the prompt still open on the CLI (its answer not in yet), cancelled again and waited for, bounded. */
  async #settlePrevious(conn: AcpConnection): Promise<void> {
    const open = this.#inflight
    if (!open) return
    conn.notify('session/cancel', { sessionId: this.#acpSessionId })
    await this.#within(open, this.#d.settleWaitMs ?? ACP_TURN.settleWaitMs)
  }

  async #within(p: Promise<void>, ms: number): Promise<void> {
    let t: ReturnType<typeof setTimeout> | undefined
    await Promise.race([p, new Promise<void>((r) => { t = setTimeout(r, ms); t.unref?.() })])
    if (t) clearTimeout(t)
  }

  /**
   * IDX-1774: one `session/prompt`. The CLI saying a prompt is still open ("already has an active ACP prompt") gets one `session/cancel`,
   * a short wait and one resend; a second such answer is a plain error, never the raw text.
   */
  async #prompt(conn: AcpConnection, turn: Turn, blocks: AcpContentBlock[]): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const req = conn.request<AcpPromptResult>('session/prompt', { sessionId: this.#acpSessionId, prompt: blocks })
      const settled = req.then(() => undefined, () => undefined)
      this.#inflight = settled
      const answered = (): void => { if (this.#inflight === settled) this.#inflight = null }
      try {
        const result = await req
        answered()
        this.#endTurn(turn, result, undefined)
        return
      } catch (err) {
        answered()
        const busy = err instanceof AcpRequestError && ACP_TURN.busyPattern.test(err.message)
        if (!busy || this.#turn !== turn || turn.interrupted || this.#stopping || conn.closed) {
          this.#endTurn(turn, undefined, busy ? new OwnWords(ACP_TURN.copy.stillBusy(this.#cfg.label)) : err)
          return
        }
        if (attempt >= 1) {
          this.#endTurn(turn, undefined, new OwnWords(ACP_TURN.copy.stillBusy(this.#cfg.label)))
          return
        }
        conn.notify('session/cancel', { sessionId: this.#acpSessionId })
        await new Promise<void>((r) => { const t = setTimeout(r, this.#d.busyRetryMs ?? ACP_TURN.busyRetryMs); t.unref?.() })
        if (this.#turn !== turn || turn.interrupted || this.#stopping || conn.closed) {
          this.#endTurn(turn, undefined, new OwnWords(ACP_TURN.copy.stillBusy(this.#cfg.label)))
          return
        }
      }
    }
  }

  /** Builds the prompt blocks of one send and its rows. `show` puts a row on screen (default: at once, as sent). */
  async #prepare(input: SendInput, show: (row: DriverMessage, back: SteeredRow) => void = (row) => { this.events.emit('message', row) }): Promise<{ messageId: string; blocks: AcpContentBlock[]; rows: SteeredRow[] }> {
    const now = this.#d.now ?? Date.now
    const messageId = (this.#d.newId ?? randomUUID)()
    // IDX-1626: messages sent together keep their own row and pictures; one prompt reads them in order.
    const canSee = this.#cfg.capabilities.images
    const bundled = await buildBundle(input, (text, imgs) => this.#promptBlocks(text, imgs), (item) => (canSee ? item.imagePaths : []))
    const prompt = { blocks: bundled.blocks }
    const rowIds = bundled.items.map((_, i) => (i === 0 ? messageId : (this.#d.newId ?? randomUUID)()))
    const rows = bundled.items.map((item, i) => ({ id: rowIds[i]!, text: item.text, images: [...item.imagePaths] }))
    bundled.items.forEach((item, i) => {
      const parts: Part[] = [{ type: 'text', text: item.text }, ...item.imagePaths.map((path) => ({ type: 'image' as const, path }))]
      const leftOut = item.imagePaths.length > 0 && !canSee ? (this.#cfg.copy.imagesLeftOut ?? picturesLeftOut(this.#cfg.label, item.imagePaths)) : undefined
      const unread = bundled.unread[i]!.length > 0 ? unreadablePictures(bundled.unread[i]!) : undefined
      const said = leftOut ?? unread
      if (said) parts.push({ type: 'notice', kind: 'info', title: said, tone: 'warning' })
      show({ id: rowIds[i]!, sessionId: this.sessionId, role: 'user', ts: now(), parts }, rows[i]!)
    })
    if (input.context && this.acceptsContext) prompt.blocks.unshift({ type: 'text', text: input.context })
    return { messageId, blocks: prompt.blocks, rows }
  }

  #begin(conn: AcpConnection, blocks: AcpContentBlock[]): void {
    const now = this.#d.now ?? Date.now
    let finish: () => void = () => undefined
    const turn: Turn = {
      startedAt: now(), open: undefined, tools: new Map(), toolMsgs: new Map(), toolCount: 0, changes: [], text: '', usage: undefined, interrupted: false, quiet: undefined, endTimer: undefined,
      done: new Promise<void>((r) => { finish = r }),
    }
    this.#turn = turn
    this.#setStatus('working')
    this.#armQuiet(turn)
    void this.#prompt(conn, turn, blocks).finally(finish)
  }

  async #sendNow(conn: AcpConnection, input: SendInput): Promise<{ messageId: string }> {
    const { messageId, blocks } = await this.#prepare(input)
    this.#begin(conn, blocks)
    return { messageId }
  }

  /**
   * IDX-1811: a message sent while a turn runs goes into that turn (`steeringMethod`, read at the CLI's next step).
   * When the CLI says there is no running turn any more, or refuses, the message is never lost: it waits for the turn to end and goes as the next prompt.
   * ticket 1956: its row is queued until the agent takes a step after accepting it, so a Stop can give it back. Only a clear "not taken" sends
   * it again (never sent, an error answer, or `promptRequired`): after a timeout or an answer IDX does not know, the agent may have it.
   */
  async #steer(input: SendInput): Promise<{ messageId: string }> {
    const missed = this.#turn
    // ticket 1869: the reply being written closes first, so what the agent says next stands below the message.
    const { messageId, blocks, rows } = await this.#prepare(input, (row, back) => { if (this.#turn) this.#closeOpen(this.#turn); this.#steered.hold(row, back) })
    void (async () => {
      let refused = false
      let taken = false
      let sent = false
      for (const row of rows) this.#steered.sending(row.id)
      try {
        const conn = this.#require()
        sent = !conn.closed
        const r = await conn.request<{ outcome?: string } | null>(this.#cfg.capabilities.steeringMethod!, { sessionId: this.#acpSessionId, prompt: blocks }, this.#handshakeMs())
        refused = r?.outcome === 'promptRequired'
        taken = r?.outcome === 'injected'
      } catch (err) { refused = !sent || err instanceof AcpRequestError }
      if (!refused) {
        for (const row of rows) { if (taken) this.#steered.accepted(row.id); else this.#steered.delivered(row.id) }
        return
      }
      for (const row of rows) this.#steered.refused(row.id)
      if (this.#turn?.wake) this.#endWake(this.#turn) // no turn runs there: the wake is over
      // Not taken: hand it to the ordinary send path (one send at a time), after the turn it missed.
      const release = await this.#enterSend()
      try {
        let last = missed
        while (this.#turn) { last = this.#turn; await last.done }
        // A Stop gives it back as its turn ends (`#endTurn`); one that came before this message was handed over is checked here.
        if (missed?.stopped || last?.stopped) for (const row of rows) this.#steered.giveBack(row.id)
        const conn = this.#conn
        if (!conn || conn.closed || this.#stopping || !rows.some((row) => this.#steered.has(row.id))) return
        await this.#settlePrevious(conn)
        for (const row of rows) this.#steered.delivered(row.id)
        this.#begin(conn, blocks)
      } finally { release() }
    })().catch(() => undefined)
    return { messageId }
  }

  /** IDX-2065 (see `SessionDriver.reclaimQueued`). A steer still on its way finds its row gone and sends nothing more. */
  reclaimQueued(messageId: string): boolean { return this.#steered.reclaim(messageId) }

  async interrupt(opts?: { redirect?: boolean }): Promise<void> {
    const turn = this.#turn
    if (!turn || !this.#conn || !this.#cfg.capabilities.interrupt) return
    turn.interrupted = true
    if (opts?.redirect !== true) turn.stopped = true
    this.#cancelPending()
    this.#conn.notify('session/cancel', { sessionId: this.#acpSessionId })
    if (turn.wake) { this.#endTurn(turn, { stopReason: 'cancelled' }, undefined); return } // no prompt is open, so no answer comes
    // A CLI that ignores cancel would leave the chat on Working. End the turn here if the prompt never answers.
    this.#armEnd(turn, this.#d.cancelGraceMs ?? this.#cfg.timing.cancelGraceMs ?? ACP_TURN.cancelGraceMs, 'cancelled')
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    const ask = this.#asks.get(permissionId)
    if (ask) {
      this.#asks.delete(permissionId)
      const out = ask.answer(answer)
      ask.resolve(out.result)
      this.events.emit('permissionResolved', { id: permissionId, resolvedAs: out.resolvedAs })
      this.#afterAnswer()
      return
    }
    const p = this.#permissions.get(permissionId)
    if (!p) return
    this.#permissions.delete(permissionId)
    p.resolve(permissionOutcome(this.#cfg, p.options, answer))
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? 'cancelled' : answer.decision })
    this.#afterAnswer()
  }

  #afterAnswer(): void {
    if (!this.#turn || this.#permissions.size > 0 || this.#asks.size > 0) return
    this.#setStatus('working')
    this.#armWake(this.#turn, 'step')
  }

  /** A pick is applied or refused out loud (a throw), so the host never records a chip value the CLI did not take. */
  async setModel(model: string | undefined): Promise<void> {
    const wanted = this.#picked(model)
    this.#model = wanted
    if (!this.running) return
    if (wanted === undefined) { await this.#settleModel(); return }
    if (!(await this.#applyModel(wanted))) {
      this.#model = this.#currentModel
      throw new Error(`${this.#cfg.label} kept ${this.#currentModel ?? 'its current model'}; it did not accept "${wanted}".`)
    }
  }

  /** IDX-1966: a "no pick" row (`models.policy.none`) is no model. */
  #picked(model: string | undefined): string | undefined {
    return model !== undefined && this.#cfg.models.policy?.none(model) === true ? undefined : model
  }

  /** IDX-1966: with no pick, a model that is not allowed is never left running: switch to an allowed one, or refuse to send. */
  async #settleModel(): Promise<void> {
    const p = this.#cfg.models.policy
    if (!p) return
    this.#blocked = undefined
    const say = (detail: string): void => { this.events.emit('status', { status: this.#status, detail }) }
    if (this.#setup.models.length === 0) { say(p.copy.unknownList); return }
    const nameOf = (id: string | undefined): string | undefined => this.#setup.models.find((m) => m.id === id)?.name
    const running = this.#currentModel
    if (running !== undefined && p.allowed({ id: running, name: nameOf(running) })) return
    const preferred = p.preferred(this.#setup.models)
    if (preferred !== undefined && (await this.#applyModel(preferred))) { say(p.copy.switched(nameOf(preferred) ?? preferred)); return }
    this.#blocked = p.copy.blocked(nameOf(running) ?? running ?? 'an unknown model')
    say(this.#blocked)
  }

  /** ticket 1906: waits for the CLI's full model list when the wanted model is not in the first one (`models.lateListMs`). */
  async #awaitListed(model: string): Promise<void> {
    const until = Date.now() + (this.#cfg.models.lateListMs ?? 0)
    while (Date.now() < until && this.running && !this.#setup.models.some((m) => m.id === model)) await new Promise<void>((r) => { setTimeout(r, 50) })
  }

  async #applyModel(model: string, askAnyway = false): Promise<boolean> {
    const label = this.#cfg.label
    if (model === this.#currentModel) { this.#blocked = undefined; return true }
    if (this.#setup.modelMethods.length === 0) {
      this.events.emit('status', { status: this.#status, detail: `This ${label} CLI reported no model list, so it cannot switch models from IDX.` })
      return false
    }
    if (!askAnyway && !this.#setup.models.some((m) => m.id === model)) {
      this.events.emit('status', { status: this.#status, detail: `${label} has no model "${model}"; kept ${this.#currentModel ?? 'its default'}.` })
      return false
    }
    // Each way counts only when it answers without an error AND, if the answer carries the model select, that select now shows the wanted id.
    let lastError: unknown
    for (const method of this.#setup.modelMethods) {
      try {
        const params = method === 'session/set_config_option'
          ? { sessionId: this.#acpSessionId, configId: this.#setup.modelConfigId, value: model }
          : method === 'session/set_model' ? { sessionId: this.#acpSessionId, modelId: model }
          : { sessionId: this.#acpSessionId, modeId: model } // Cursor 2026.01.23: its "modes" are the models
        const result = await this.#conn!.request<{ configOptions?: Array<{ id: string; currentValue?: string }> } | null>(method, params, this.#handshakeMs())
        const shown = result?.configOptions?.find((o) => o.id === this.#setup.modelConfigId)?.currentValue
        if (method === 'session/set_config_option' && shown !== undefined && shown !== model) { lastError = new Error(`it answered but still shows ${shown}`); continue }
        this.#currentModel = model
        this.#blocked = undefined
        const policy = this.#cfg.models.policy
        if (policy && !policy.allowed({ id: model, name: this.#setup.models.find((m) => m.id === model)?.name })) this.events.emit('status', { status: this.#status, detail: policy.copy.picked })
        // IDX-1269: another model may list other thinking levels (or none); the chosen one is set again where the new model has it.
        this.#noteEffortValues(result?.configOptions, true)
        if (this.#effort && this.#effortValues?.includes(this.#effort)) await this.#applyEffort(this.#effort)
        return true
      } catch (e) {
        lastError = e
      }
    }
    this.events.emit('status', { status: this.#status, detail: `${label} kept its current model: ${errMsg(lastError)}` })
    return false
  }

  /** Thinking level as a config select (Antigravity `thought_level`, OpenCode `effort`, dsh `reasoning_effort`). A harness without `effort` ignores it. `null` leaves the CLI default. */
  async setChatOptions(o: { effort?: EffortId | null | undefined }): Promise<void> {
    if (o.effort === undefined || this.#cfg.effort === undefined) return
    this.#effort = o.effort
    if (!this.running || o.effort === null) return
    await this.#applyEffort(o.effort)
  }

  async #applyEffort(level: EffortId): Promise<void> {
    const cfg = this.#cfg.effort
    if (!cfg || !this.#conn || !effortLevelsOf(this.#cfg, this.#setup.effortLevels).includes(level)) return
    if (this.#effortValues !== undefined && !this.#effortValues.includes(level)) {
      this.events.emit('status', { status: this.#status, detail: `${this.#cfg.label} has no thinking level "${level}" for this model; it keeps its own.` })
      return
    }
    try {
      const r = await this.#conn.request<{ configOptions?: unknown } | null>('session/set_config_option', { sessionId: this.#acpSessionId, configId: cfg.configId, value: level }, this.#handshakeMs())
      this.#noteEffortValues(r?.configOptions)
    } catch (e) {
      this.events.emit('status', { status: this.#status, detail: `${this.#cfg.label} kept its thinking level. ${errMsg(e)}` })
    }
  }

  async setMode(mode: IdxPermissionMode): Promise<void> {
    const before = this.#mode
    this.#mode = mode
    const note = this.#cfg.modes.unavailable?.[mode]
    if (note !== undefined) this.events.emit('status', { status: this.#status, detail: note })
    if (!this.running) return
    await this.#applyNativeMode(mode)
    await this.#cfg.modes.live?.({
      mode, before, offered: this.#setup.modes, current: this.#setup.currentMode,
      say: (detail) => { this.events.emit('status', { status: this.#status, detail }) },
      setMode: async (id) => {
        await this.#conn!.request('session/set_mode', { sessionId: this.#acpSessionId, modeId: id }, this.#handshakeMs())
        this.#setup = { ...this.#setup, currentMode: id }
      },
    })
  }

  /** Puts the CLI's own mode in line with the IDX mode (when the CLI has a mode switch and a mapped id). A failure is said, never thrown. */
  async #applyNativeMode(mode: IdxPermissionMode): Promise<void> {
    const m = this.#cfg.modes
    if (m.via === 'none') return
    const want = nativeMode(this.#cfg, mode, this.#setup.modes) ?? m.defaultNative
    if (want === undefined || want === this.#setup.currentMode || (this.#setup.modes.length > 0 && !this.#setup.modes.includes(want))) return
    try {
      if (m.via === 'config-option') await this.#conn!.request('session/set_config_option', { sessionId: this.#acpSessionId, configId: this.#setup.modeConfigId ?? m.configId, value: want }, this.#handshakeMs())
      else await this.#conn!.request('session/set_mode', { sessionId: this.#acpSessionId, modeId: want }, this.#handshakeMs())
      this.#setup = { ...this.#setup, currentMode: want }
    } catch (e) {
      this.events.emit('status', { status: this.#status, detail: `${this.#cfg.label} kept its ${this.#setup.currentMode ?? 'current'} mode; IDX could not switch it. ${errMsg(e)}` })
    }
  }

  async supportedModels(): Promise<ModelOption[]> { return toModelOptions(this.#cfg, this.#setup.models, this.#setup.effortLevels) }
  /** The CLI's own mode ids (what it reported). */
  async supportedModes(): Promise<string[]> { return [...this.#setup.modes] }
  async supportedCommands(): Promise<CommandInfo[]> { return this.#commands }

  async stop(): Promise<void> {
    const conn = this.#conn
    if (!conn) return
    const t = this.#cfg.timing
    this.#stopping = true
    this.#cancelPending()
    if (this.#turn) this.#closeOpen(this.#turn) // the reply so far is kept: after this only the stored rows remain
    this.#steered.turnEnded('stopped') // nothing can read them now: they pause in the chat, whoever stopped the process
    this.#teardown()
    conn.kill('SIGTERM')
    const hard = setTimeout(() => conn.kill('SIGKILL'), t.killGraceMs)
    hard.unref?.()
    if (this.#status !== 'error' || this.#cfg.keepsFailure !== true) this.#setStatus('idle')
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, t.killGraceMs + t.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(hard)
  }

  // ---- launch ----

  async #launch(opts: StartOptions, resumeId: string | undefined): Promise<void> {
    this.#mode = opts.mode
    if (opts.model !== undefined) this.#model = this.#picked(opts.model)
    if (this.running && (resumeId === undefined || resumeId === this.#providerSessionId)) {
      // IDX-1737: a chat that failed (a model the CLI does not list) keeps its process; the host relaunches it after the person picks another
      // model. The chip's model is applied here, or the next prompt would run on the old one and fail the same way. A refusal is said by #applyModel.
      const asked = this.#picked(opts.model)
      if (asked !== undefined && asked !== this.#currentModel && !(await this.#applyModel(asked))) {
        // A refusal keeps the model the CLI runs on and says so, instead of reading as ready.
        this.#model = this.#currentModel
        this.#setStatus('error', `${this.#cfg.label} kept ${this.#currentModel ?? 'its current model'}; it did not accept "${asked}".`)
        return
      }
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
      const diag = open ? diagnoseStart({ cli: this.#cfg.label, frames: open.framesSeen, junk: open.junkLines, stderr: open.stderrTail, timedOut: err instanceof AcpClosedError && err.timedOut, exited: err instanceof AcpClosedError && !err.timedOut, noOutputMs: startNoOutputMs(process.env) }) : null
      const { text: plain, cause } = diag ? { text: diag, cause: undefined } : this.#classify(errMsg(err), errInfo(err))
      const text = cause || diag ? plain : `${plain} ${this.#cfg.copy.updateHint(this.#d.cliVersion?.())}`
      this.events.emit('failure', { message: text, code: cause ?? (err instanceof AcpClosedError ? 'exited' : undefined) })
      const conn = this.#conn
      this.#teardown()
      conn?.kill('SIGKILL')
      this.#setStatus('error')
      throw new Error(text)
    }
  }

  #classify(message: string, info?: HarnessErrorInfo): { text: string; cause: string | undefined; refused?: boolean | undefined } {
    return this.#cfg.classifyError?.(message, this.#bin, info) ?? { text: message, cause: undefined }
  }

  async #open(opts: StartOptions, resumeId: string | undefined): Promise<void> {
    const cfg = this.#cfg
    const file = await this.#d.binaryPath()
    this.#bin = basename(file)
    const env: Record<string, string> = {}
    const base: Record<string, string | undefined> = { ...(this.#d.baseEnv ?? {}) }
    for (const k of opts.envUnset ?? []) delete base[k]
    for (const [k, v] of Object.entries({ ...base, ...cfg.env?.({ mode: this.#mode }), ...opts.profileEnv })) if (typeof v === 'string') env[k] = v
    env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
    const prefix = cfg.sessionPrefix ?? ''
    const rawResume = resumeId !== undefined && prefix !== '' && resumeId.startsWith(prefix) ? resumeId.slice(prefix.length) : resumeId
    const useFlag = cfg.capabilities.resume === 'flag'
    const proc = (this.#d.spawn ?? realAcpSpawn)(file, cfg.args({ mode: this.#mode, ...(useFlag && rawResume !== undefined ? { resumeId: rawResume } : {}) }), { cwd: opts.cwd, env })
    this.#cwd = opts.cwd
    this.#ready = false
    this.#children = cfg.children ? new HarnessChildren({
      sessionId: this.sessionId, kind: this.kind, now: this.#d.now ?? Date.now, newId: this.#d.newId ?? randomUUID,
      emit: (m) => this.events.emit('message', m), present: (t) => this.#present(t), agentCall: (t) => cfg.children!.call(t),
    }) : null
    const conn = new AcpConnection(proc, {
      request: (m, p) => this.#onRequest(m, p),
      notification: (m, p) => this.#onNotification(m, p),
      exit: (x) => this.#onExit(conn, x),
    }, `${basename(file)} ${cfg.args({ mode: this.#mode }).at(-1) ?? ''}`.trim())
    this.#conn = conn
    this.#openConn = conn
    const ms = this.#handshakeMs()
    const first = Math.min(ms, startNoOutputMs(process.env)) // silence on the first answer is a hang
    const init = await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: cfg.acpProtocolVersion,
      // The CLI reads and writes files itself; advertising no fs or terminal keeps it that way.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...cfg.clientCapabilities },
      clientInfo: { name: cfg.clientName, title: 'IDX', version: this.#d.clientVersion ?? '0' },
    }, first)
    this.#version = init.agentInfo?.version ?? ''
    this.#loadSession = init.agentCapabilities?.loadSession === true
    this.#steering = init._meta?.steering?.supported === true
    // IDX never sends `authenticate`: with no stored login it could open a browser sign-in. A signed-in CLI is already authenticated at start-up.
    let sessionId: string
    let setup: Parameters<typeof classifySetup>[1] & { sessionId?: string }
    if (rawResume !== undefined && cfg.capabilities.resume === 'session/load') {
      if (!this.#loadSession) throw new Error(`${this.#bin} cannot load a saved chat (it did not advertise loadSession)`)
      this.#acpSessionId = rawResume
      setup = (await conn.request<typeof setup | null>('session/load', { sessionId: rawResume, cwd: opts.cwd, mcpServers: acpMcpServers(opts.idxServer) }, ms)) ?? {}
      sessionId = rawResume
    } else {
      setup = await conn.request<typeof setup>('session/new', { cwd: opts.cwd, mcpServers: acpMcpServers(opts.idxServer) }, ms)
      if (typeof setup.sessionId !== 'string') throw new Error(`${this.#bin} returned no session id`)
      sessionId = setup.sessionId
    }
    this.#acpSessionId = sessionId
    const shown = `${prefix}${sessionId}`
    this.#providerSessionId = cfg.providerIdIsSessionId === false ? (resumeId ?? shown) : shown
    this.#setup = cfg.setup?.(setup) ?? classifySetup(cfg, setup)
    this.#noteEffortValues((setup as { configOptions?: unknown }).configOptions)
    this.#currentModel = this.#setup.currentModel
    this.events.emit('providerSession', { providerSessionId: this.#providerSessionId })
    const own = this.#model
    if (own !== undefined && cfg.models.lateListMs !== undefined && cfg.models.named?.(own) === true) {
      if (own !== this.#currentModel) {
        await this.#awaitListed(own)
        if (!(await this.#applyModel(own, true))) throw new Error(`model not found: ${own}`)
      }
    } else {
      const other = own !== this.#currentModel ? own : undefined
      const applied = other !== undefined && (await this.#applyModel(other))
      if (!applied) {
        if (other !== undefined) this.#model = undefined
        await this.#settleModel()
      }
    }
    await this.#applyNativeMode(this.#mode)
    const effort = opts.chatOptions?.effort ?? (this.#effort === null ? undefined : this.#effort)
    if (effort) await this.#applyEffort(effort)
    const note = cfg.modes.unavailable?.[this.#mode]
    if (note !== undefined) this.events.emit('status', { status: this.#status, detail: note })
    this.events.emit('init', {
      providerSessionId: this.#providerSessionId, model: this.#currentModel ?? this.#model ?? '', permissionMode: this.#mode,
      claudeCodeVersion: this.#version, slashCommands: this.#commands.map((c) => c.name), terminalSlashCommands: [], capabilities: [],
    })
    this.#ready = true
    this.#setStatus('idle')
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
    if (method === 'elicitation/create' && this.#cfg.clientCapabilities?.elicitation !== undefined) return this.#askPerson(params)
    const own = this.#cfg.extensions?.request?.(method, params, this.#host())
    if (own !== undefined) return own
    throw new AcpRequestError(-32601, `Method not supported by IDX: ${method}`)
  }

  /** ticket 1906: a question of the agent. Choices show as the ordinary question card; any other form as the form card. Only the person answers it. */
  #askPerson(params: Record<string, unknown>): Promise<unknown> {
    const turn = this.#turn ?? this.#openWake()
    if (!turn || turn.interrupted) return Promise.resolve({ action: 'cancel' })
    const form = askForm(params)
    const id = (this.#d.newId ?? randomUUID)()
    const base = { id, sessionId: this.sessionId, suggestions: [], toolUseId: form.toolCallId ?? id, allowAlways: false, defaultToNo: false }
    const permission: DriverPermission = form.questions
      ? { ...base, tool: 'AskUserQuestion', displayName: 'Question', isQuestion: true, input: { questions: form.questions.map((q) => ({ question: q.question, header: q.header, multiSelect: q.multiSelect, options: q.options.map((o) => ({ label: o.label, description: o.description })) })) } }
      : { ...base, tool: ELICITATION.tool, input: {}, displayName: this.#cfg.label, title: form.message, isQuestion: false, elicitation: { serverName: this.#cfg.label, message: form.message, mode: 'form', requestedSchema: form.schema, propertyOrder: Object.keys((form.schema.properties as Record<string, unknown> | undefined) ?? {}) } }
    return this.#showAsk({
      permission, attention: 'question', cancelled: { action: 'cancel' },
      answer: (a) => { const out = askAnswer(form, a); return { result: out, resolvedAs: out.action === 'accept' ? 'allow' : out.action === 'decline' ? 'deny' : 'cancelled' } },
    })
  }

  #showAsk({ permission, attention, answer, cancelled }: Parameters<HarnessHost['ask']>[0]): Promise<unknown> {
    const { id } = permission
    return new Promise((resolve) => {
      this.#asks.set(id, { answer, cancelled, resolve })
      this.events.emit('permission', { ...permission, sessionId: this.sessionId })
      // Bypass may answer inside the emit above; a late needs_you would then outlive the request.
      if (!this.#asks.has(id)) return
      if (attention === undefined) this.#setStatus('needs_you')
      else { this.#status = 'needs_you'; this.events.emit('status', { status: 'needs_you', attention }) }
    })
  }

  #host(): HarnessHost {
    return {
      sessionId: this.sessionId,
      newId: this.#d.newId ?? randomUUID,
      now: this.#d.now ?? Date.now,
      turnStartedAt: () => this.#turn?.startedAt,
      turnOpen: () => this.#turn !== null && !this.#turn.interrupted,
      emit: (m) => { this.events.emit('message', m) },
      ask: (q) => this.#showAsk(q),
    }
  }

  #present(t: AcpToolCall): { name: string; input: Record<string, unknown> } {
    const shown = presentTool(t)
    return this.#cfg.present?.(t, shown) ?? shown
  }

  #askPermission(req: AcpRequestPermission): Promise<AcpPermissionOutcome> {
    const turn = this.#turn ?? this.#openWake() // ticket 1906: a sub-agent may ask after the turn that started it ended
    if (!turn || turn.interrupted) return Promise.resolve({ outcome: 'cancelled' })
    const ofChild = this.#children !== null && this.#cfg.children!.ofUpdate(req.toolCall as never) !== undefined
    // The request carries a thin tool call (Kimi 0.20.1: id, title, text; no kind). The kind comes from the `tool_call` update that came first.
    const before = turn.tools.get(req.toolCall.toolCallId) // its paths count too: the merge below lets the request's fields replace them
    const childCall = ofChild ? this.#children!.tool(req.toolCall.toolCallId) : undefined
    const known = ofChild ? { ...childCall, ...Object.fromEntries(Object.entries(req.toolCall).filter(([, v]) => v !== undefined)) } as AcpToolCall : this.#trackTool(turn, req.toolCall)
    const kind = this.#cfg.approvals?.kindFromRequest === true ? req.toolCall.kind : known.kind ?? req.toolCall.kind
    const shown = this.#present(known)
    const name = shown.name
    // IDX-1269: a CLI that puts the command only in the request's text (Kimi 0.20.1) still shows it on the card and is rated on it.
    const fromText = typeof shown.input.command === 'string' ? undefined : this.#cfg.permissionCommand?.(req.toolCall)
    const input = fromText ? { ...shown.input, command: fromText } : shown.input
    const command = typeof input.command === 'string' ? input.command : undefined
    const key = allowKey(kind, req.toolCall.title, command, req.toolCall.toolCallId)
    if (!this.#shipHeld(name, input) && autoApproves(this.#cfg, this.#mode, kind, this.#cwd, editPathsOf(before, known, req.toolCall))) return Promise.resolve(permissionOutcome(this.#cfg, req.options, { decision: 'allow' }))
    const id = (this.#d.newId ?? randomUUID)()
    const permission: DriverPermission = {
      id, sessionId: this.sessionId, tool: name, input, suggestions: [], toolUseId: req.toolCall.toolCallId,
      title: req.toolCall.title, displayName: name,
      // A placeholder has no command to remember, so "Always" is not offered for it.
      allowAlways: key !== null && req.options.some((o) => o.kind === 'allow_always'), defaultToNo: false, isQuestion: false,
    }
    return new Promise((resolve) => {
      this.#permissions.set(id, { options: req.options, card: permission, resolve })
      this.events.emit('permission', permission)
      // Bypass may answer inside the emit above; a late needs_you would then outlive the request.
      if (this.#permissions.has(id)) this.#setStatus('needs_you')
    })
  }

  #onNotification(method: string, params: Record<string, unknown>): void {
    if (this.#cfg.extensions?.notification?.(method, params, this.#host()) === true) return
    if (method !== 'session/update') {
      const e = this.#ready ? this.#cfg.children?.ofNotification(method, params) : undefined
      if (e) { this.#children?.on(e); if (this.#turn) { this.#armQuiet(this.#turn); this.#armWake(this.#turn, 'step') } }
      return
    }
    const u = params.update as AcpSessionUpdate | undefined
    // During the handshake the session id is not known yet: the first updates (the command list) can arrive in the same read as the `session/new` answer.
    if (!u || (this.#acpSessionId !== undefined && params.sessionId !== this.#acpSessionId)) return
    if (u.sessionUpdate === 'available_commands_update') {
      const list = (u as Extract<AcpSessionUpdate, { sessionUpdate: 'available_commands_update' }>).availableCommands
      this.#commands = list.map((c) => ({ name: c.name, description: c.description ?? '', argumentHint: c.input?.hint ?? '', terminalOnly: false }))
      this.events.emit('commands', this.#commands)
      return
    }
    if (u.sessionUpdate === 'config_option_update') { if (!this.#cfg.setup) this.#readOptions((u as { configOptions?: unknown }).configOptions); return }
    if (u.sessionUpdate === 'current_mode_update') { this.#setup = { ...this.#setup, currentMode: (u as { currentModeId: string }).currentModeId }; return }
    const child = this.#ready ? this.#cfg.children?.ofUpdate(u as AcpSessionUpdate & Record<string, unknown>) : undefined
    if (child) {
      this.#children?.on({ child, type: 'update', update: u })
      if (this.#turn) this.#armQuiet(this.#turn)
      return
    }
    const note = this.#cfg.note?.(u as AcpSessionUpdate & Record<string, unknown>, (this.#d.now ?? Date.now)())
    if (note) { if (this.#ready) this.#noted(note); return } // a saved chat played back repeats its old notes
    if (!this.#turn && WAKE_UPDATES.has(u.sessionUpdate) && this.#openWake()) this.#children?.wentOn()
    const turn = this.#turn
    if (!turn) return
    this.#clearNote(turn)
    this.#armQuiet(turn)
    this.#armWake(turn, u.sessionUpdate === 'agent_message_chunk' ? 'text' : 'step')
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
      default: {
        const read = this.#cfg.usage?.fromUpdate?.(u as AcpSessionUpdate & Record<string, unknown>)
        if (read) turn.usage = { ...turn.usage, ...read }
      }
    }
  }

  /**
   * ticket 1906: OpenCode goes on by itself after a turn (a sub-agent or a background command came back) and streams its answer with no prompt open.
   * Those words used to be dropped. They are a turn of their own now: the chat works again, and its rows are kept. While the answer to a prompt is
   * still owed (a Stop that ran out of patience), late words belong to that old turn and open nothing.
   */
  #openWake(): Turn | null {
    if (this.#cfg.wakes === undefined || !this.#ready || this.#stopping || this.#inflight !== null || !this.running) return null
    let finish: () => void = () => undefined
    const done = new Promise<void>((r) => { finish = r })
    const turn: Turn = {
      startedAt: (this.#d.now ?? Date.now)(), open: undefined, tools: new Map(), toolMsgs: new Map(), toolCount: 0, changes: [], text: '', usage: undefined, interrupted: false, quiet: undefined, endTimer: undefined,
      done, wake: { finish, timer: undefined },
    }
    this.#turn = turn
    this.#setStatus('working')
    this.#armWake(turn, 'step')
    return turn
  }

  #armWake(turn: Turn, after: 'text' | 'step'): void {
    const w = this.#cfg.wakes
    if (!turn.wake || !w) return
    if (turn.wake.timer) clearTimeout(turn.wake.timer)
    turn.wake.timer = setTimeout(() => {
      if (this.#turn !== turn) return
      const open = [...turn.tools.values()].some((t) => t.status === 'pending' || t.status === 'in_progress')
      if (open || this.#permissions.size > 0 || this.#asks.size > 0) this.#armWake(turn, 'step')
      else this.#endWake(turn)
    }, after === 'text' ? w.afterTextMs : w.afterStepMs)
    turn.wake.timer.unref?.()
  }

  #endWake(turn: Turn): void { this.#endTurn(turn, { stopReason: 'end_turn' }, undefined) }

  #noted(n: HarnessNote): void {
    const turn = this.#turn
    if (n.kind === 'compacted') {
      if (turn) this.#clearNote(turn)
      this.events.emit('message', {
        id: `compact:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', ts: (this.#d.now ?? Date.now)(),
        parts: [{ type: 'notice', kind: 'compact', title: n.title, ...(n.failed ? { detail: n.failed, tone: 'warning' as const } : {}) }],
      })
      return
    }
    if (!turn) return
    if (n.kind === 'running') { this.#clearNote(turn); this.#armQuiet(turn); return }
    turn.noted = true
    if (turn.quiet) clearTimeout(turn.quiet)
    this.events.emit('activity', n.kind === 'compacting' ? { kind: 'compacting' } : { kind: 'retry', attempt: n.attempt, maxRetries: 0, delayMs: n.delayMs, ...(n.error ? { error: n.error } : {}) })
  }

  #clearNote(turn: Turn): void {
    if (!turn.noted) return
    turn.noted = false
    this.events.emit('activity', { kind: 'none' })
  }

  /** The effort select's values in a `configOptions` list. A list without the select means this model has none. Not a list: unchanged. */
  #noteEffortValues(raw: unknown, absentMeansNone = false): void {
    const id = this.#cfg.effort?.configId
    if (id === undefined || !Array.isArray(raw)) return
    const sel = (raw as Array<{ id?: unknown; options?: Array<{ value?: unknown }> }>).find((o) => o?.id === id)
    // session/new may list only a few options and send the rest later (OpenCode): there, a missing select means "not known yet".
    // The answer to a model switch is the full list: there, a missing select means this model has no level.
    this.#effortValues = sel ? (sel.options ?? []).map((o) => String(o?.value)) : absentMeansNone ? [] : undefined
  }

  /** A `config_option_update` replaces the CLI's idea of the current model and mode (the answer to a switch, or the CLI's own change). */
  #readOptions(raw: unknown): void {
    if (!Array.isArray(raw)) return
    this.#noteEffortValues(raw)
    const next = classifySetup(this.#cfg, { configOptions: raw as never })
    if (next.currentModel !== undefined) this.#currentModel = next.currentModel
    // A CLI may send the full model list after session/new (OpenCode 2.2.5: 8 cached rows first, then every provider the user has).
    if (next.models.length > 0) this.#setup = { ...this.#setup, models: next.models, modelConfigId: next.modelConfigId ?? this.#setup.modelConfigId, modelMethods: next.modelMethods }
    if (next.currentMode !== undefined) this.#setup = { ...this.#setup, currentMode: next.currentMode }
    // IDX-1270: a model switch can change the levels on offer (agy: XHigh only on some models).
    if (next.effortLevels !== undefined) this.#setup = { ...this.#setup, effortLevels: next.effortLevels }
  }

  #appendText(turn: Turn, kind: 'text' | 'thinking', text: string): void {
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `${this.kind}-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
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
      const was = this.#present(prev)
      const next = this.#present(merged)
      if (typeof next.input.command === 'string' && next.input.command !== was.input.command) this.#commandArrived(turn, merged, next)
      else if (this.#cfg.present && (next.name !== was.name || JSON.stringify(next.input) !== JSON.stringify(was.input))) this.#showAgain(turn, merged, next)
      this.#noteEdit(prev, merged)
      this.#children?.noteCall(merged)
      return merged
    }
    turn.tools.set(t.toolCallId, t)
    turn.toolCount += 1
    this.#noteEdit(undefined, t)
    this.#children?.noteCall(t)
    const { name, input } = this.#present(t)
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `${this.kind}-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    turn.open = undefined
    const message: DriverMessage = { ...open, parts: [...open.parts, { type: 'tool_use', id: t.toolCallId, name, input }], partial: false }
    turn.toolMsgs.set(t.toolCallId, message)
    this.events.emit('message', message)
    return t
  }

  /** The CLI writes the file itself. Snapshot when the path is first known, including when it arrives on a later update. */
  #noteEdit(prev: AcpToolCall | undefined, t: AcpToolCall): void {
    if (!isEditKind(t.kind ?? prev?.kind)) return
    const file = editTarget(t)
    if (file === undefined || file === editTarget(prev)) return
    this.events.emit('fileWillChange', { path: resolvedChangePath(this.#cwd, file), toolUseId: t.toolCallId })
  }

  /** IDX-1002: `tool_call_update` carried the real command. The step and any open card show it; "Always" is offered for that command. */
  #commandArrived(turn: Turn, t: AcpToolCall, presented: { name: string; input: Record<string, unknown> }): void {
    this.#showAgain(turn, t, presented)
    const command = presented.input.command
    if (typeof command !== 'string') return
    for (const pending of this.#permissions.values()) {
      if (pending.card.toolUseId !== t.toolCallId) continue
      const card: DriverPermission = {
        ...pending.card, input: presented.input, title: t.title ?? pending.card.title,
        allowAlways: allowKey(t.kind, t.title, command, t.toolCallId) !== null && pending.options.some((o) => o.kind === 'allow_always'),
      }
      pending.card = card
      this.events.emit('permission', card)
    }
  }

  /** The step's row again, with what the CLI said since. */
  #showAgain(turn: Turn, t: AcpToolCall, presented: { name: string; input: Record<string, unknown> }): void {
    const stored = turn.toolMsgs.get(t.toolCallId)
    if (!stored) return
    const message = { ...stored, parts: stored.parts.map((p) => (p.type === 'tool_use' && p.id === t.toolCallId ? { ...p, name: presented.name, input: presented.input } : p)) }
    turn.toolMsgs.set(t.toolCallId, message)
    this.events.emit('message', message)
  }

  #toolUpdate(turn: Turn, u: AcpToolCall): void {
    const t = this.#trackTool(turn, u)
    if (u.status !== 'completed' && u.status !== 'failed') return
    // ticket 1956: a step is done, so the agent's next one reads what it had accepted.
    this.#steered.stepped()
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
      if (this.#turn === turn && this.#status === 'working') this.events.emit('status', { status: 'working', detail: this.#cfg.copy.quietHint })
    }, this.#d.quietHintMs ?? this.#cfg.timing.quietHintMs)
    turn.quiet.unref?.()
  }

  /** End `turn` locally after `ms` if `session/prompt` has not answered (a real answer ends it first and clears this). */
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
    if (turn.wake?.timer) clearTimeout(turn.wake.timer)
    this.#clearNote(turn)
    this.#closeOpen(turn)
    this.#turn = null
    turn.wake?.finish()
    this.#cancelPending()
    // Before the status below: the host reads its queue when it hears the turn is over.
    this.#steered.turnEnded(turn.interrupted ? 'stopped' : err !== undefined ? 'failed' : 'done', turn.stopped !== true)
    const now = this.#d.now ?? Date.now
    const durationMs = Math.max(0, now() - turn.startedAt)
    const parts: Part[] = []
    // A sub-agent asked and nothing else came: no turn to show, and no new reply.
    const nothing = turn.wake !== undefined && turn.text === '' && turn.toolCount === 0
    if (nothing) { if (!this.#stopping) this.#setStatus('idle'); return }
    if (turn.toolCount > 0 || err === undefined) parts.push({ type: 'worked', durationMs, toolCount: turn.toolCount })
    const files = aggregateChanges(turn.changes)
    if (files.length > 0) parts.push({ type: 'files_changed', files })
    const usage = { ...turn.usage, ...(result ? this.#cfg.usage?.fromPrompt?.(result as AcpPromptResult & Record<string, unknown>) : undefined) }
    parts.push(...this.#usageParts(usage, durationMs))
    const after = this.#cfg.usage?.afterTurn
    if (after && err === undefined && !this.#stopping && this.#providerSessionId !== undefined) {
      const ctx = { providerSessionId: this.#providerSessionId, model: this.#currentModel, startedAt: turn.startedAt, endedAt: now() }
      void after(ctx).then((u) => {
        const rows = u ? this.#usageParts(u, durationMs) : []
        if (rows.length > 0 && !this.#stopping) this.events.emit('message', { id: `turn:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', parts: rows, ts: (this.#d.now ?? Date.now)() })
      }, () => undefined)
    }
    if (err === undefined && (turn.stopped === true || (!turn.interrupted && result?.stopReason === 'cancelled'))) parts.push({ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow })
    if (parts.length > 0) this.events.emit('message', { id: `turn:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', parts, ts: now() })
    if (this.#stopping) return
    if (err !== undefined) {
      if (err instanceof AcpClosedError) return // #onExit reports it
      const { text, cause, refused } = err instanceof OwnWords ? { text: err.message, cause: undefined, refused: false } : this.#classify(errMsg(err), errInfo(err))
      if (refused) { this.#refused(); return }
      this.events.emit('failure', { message: text, ...(cause ? { code: cause } : {}) })
      this.#setStatus('error', text)
      return
    }
    if (turn.interrupted || result?.stopReason === 'cancelled') { this.#setStatus('idle'); return }
    if (result?.stopReason === 'refusal') { this.#refused(); return }
    if (result?.stopReason === 'max_tokens' || result?.stopReason === 'max_turn_requests') {
      this.#setStatus('done', result.stopReason === 'max_tokens' ? 'Stopped at the output token limit.' : 'Stopped at the turn limit.')
      return
    }
    const blocked = this.#cfg.blockedReply?.(turn.text)
    if (blocked !== undefined) {
      const { text, cause } = this.#classify(blocked)
      this.events.emit('failure', { message: text, code: cause ?? 'plan_blocked' })
      this.#setStatus('error', text)
      return
    }
    // A turn that ends normally with nothing at all is a silent failure on some CLIs: say so instead of showing an empty reply.
    if (turn.text === '' && turn.toolCount === 0 && !turn.open && this.#cfg.copy.emptyTurn !== undefined) { this.#setStatus('done', this.#cfg.copy.emptyTurn); return }
    this.#setStatus('done')
  }

  #refused(): void {
    const model = safeModelId(this.#currentModel ?? this.#model, this.#setup.models.map((m) => m.id))
    this.#setStatus('error', refusalMessage(model, this.#cfg.label), { kind: 'refusal', ...(model ? { model } : {}) })
  }

  /** The usage row and the context meter for a turn, from whatever the CLI reported (nothing reported = no row). */
  #usageParts(u: HarnessUsage, durationMs: number): Part[] {
    const input = u.inputTokens ?? 0
    const output = u.outputTokens ?? 0
    if (input + output === 0 && u.contextTokens === undefined) return []
    const model = this.#currentModel
    // IDX-1519: null = no cost reported or priced (never 0, which would read as free). `#totalCost` is IDX's own sum of the costs it has.
    const cost = u.costUsd ?? this.#cfg.usage?.estimateCostUsd?.(model, u) ?? null
    if (cost !== null) { this.#totalCost += cost; this.#costSeen = true }
    this.#totalTokens += input + output
    const out: Part[] = []
    if (input + output > 0) {
      out.push({
        type: 'usage', inputTokens: input, outputTokens: output, durationMs, costUsd: cost, totalCostUsd: this.#costSeen ? this.#totalCost : null, totalTokens: this.#totalTokens,
        ...(u.cacheReadTokens !== undefined ? { cacheReadTokens: u.cacheReadTokens } : {}),
        ...(u.reasoningTokens !== undefined ? { reasoningTokens: u.reasoningTokens } : {}),
        ...(u.contextTokens !== undefined ? { lastInputTokens: u.contextTokens } : {}),
        ...(model ? { model } : {}),
      })
    }
    if (u.contextTokens !== undefined && u.contextWindow !== undefined && u.contextWindow > 0) {
      out.push({ type: 'context', usedTokens: u.contextTokens, maxTokens: u.contextWindow, percentage: (u.contextTokens / u.contextWindow) * 100 })
    }
    return out
  }

  #onExit(conn: AcpConnection, x: { code: number | null; signal: string | null; stderr: string }): void {
    if (this.#conn !== conn) return
    const turn = this.#turn
    if (turn) this.#endTurn(turn, undefined, new AcpClosedError('exited'))
    this.#teardown()
    if (this.#stopping) return
    const tail = x.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300)
    const { text, cause } = tail ? this.#classify(tail) : { text: '', cause: undefined }
    const message = cause ? text : turn && this.#cfg.copy.exited ? this.#cfg.copy.exited(x.code !== null ? `exit ${x.code}` : x.signal ?? '') : `${this.#cfg.label} CLI stopped unexpectedly${x.code !== null ? ` (exit ${x.code})` : x.signal ? ` (${x.signal})` : ''}${tail ? `: ${tail}` : ''}. ${this.#cfg.copy.updateHint(this.#d.cliVersion?.())}`
    this.events.emit('failure', { message, code: cause ?? 'exited' })
    this.#setStatus('error', message)
  }

  #cancelPending(): void {
    for (const [id, p] of this.#permissions) {
      p.resolve({ outcome: 'cancelled' })
      this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' })
    }
    this.#permissions.clear()
    for (const [id, a] of this.#asks) { a.resolve(a.cancelled); this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' }) }
    this.#asks.clear()
  }

  #teardown(): void {
    this.#children?.endAll('stopped')
    this.#ready = false
    if (this.#turn?.wake) { if (this.#turn.wake.timer) clearTimeout(this.#turn.wake.timer); this.#turn.wake.finish() }
    this.#conn = null
    this.#turn = null
    this.#inflight = null
  }

  #require(): AcpConnection {
    if (!this.#conn || this.#conn.closed) throw new Error(`${this.#cfg.label} session is not running`)
    return this.#conn
  }

  #handshakeMs(): number { return this.#d.handshakeTimeoutMs ?? this.#cfg.timing.handshakeTimeoutMs }

  #setStatus(s: SessionStatus, detail?: string, stop?: DriverStop): void {
    this.#status = s
    const att = s === 'needs_you' ? 'permission' : s === 'done' ? 'done' : s === 'error' ? 'error' : undefined
    this.events.emit('status', { status: s, ...(att ? { attention: att } : {}), ...(detail ? { detail } : {}), ...(stop ? { stop } : {}) })
  }
}
