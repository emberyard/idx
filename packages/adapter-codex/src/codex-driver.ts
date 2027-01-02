import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { basename, dirname } from 'node:path'
import { picturesLeftOut, resolvedChangePath, SteeredMessages } from '@idx/protocol'
import { CODEX_CLI, INTERRUPT } from '@idx/protocol/config'
import type {
  DriverEvents, DriverMessage, DriverPermission, EffortId, FileChange, IdxPermissionMode, ModelOption, Part, PermissionAnswer, ResumeOptions, SendInput,
  SessionDriver, SessionStatus, StartOptions, TaskPartShape,
} from '@idx/protocol/driver'
import { realAcpSpawn, type AcpSpawn } from '@idx/acp'
import { assertSafeRequest, classifyCodexError, effectiveMode, modeNote, modeRefusal, NO_GATE, offeredModes, type CodexGate, parseCodexVersion, safetyOf, stderrTail, threadParams, turnParams, versionSupported } from './codex-config.js'
import {
  CodexProtocolError, nonEmpty, obj, optStr, readChanges, readItem, readModels, readRateLimits, readThreadResponse, readTokenUsage, readTurn, str,
  type ItemInfo, type TurnInfo,
} from './codex-guards.js'
import {
  answerOf, cancelOf, cardOf, clip, editsInsideProject, fileChangesOf, insideProject, isApprovalMethod, readApproval, resultOf, stepOf, wantsFileAccess, describePermissions, helperChanges, helperName,
  type ApprovalRequest, type HelperEnd,
} from './codex-map.js'
import { CodexClosedError, CodexConnection, CodexRequestError } from './codex-rpc.js'
import { KNOWN_ITEM_TYPES, KNOWN_NOTIFICATIONS, REFUSED_REQUESTS, USED_NOTIFICATIONS, APPROVAL_METHODS, type CodexModel, type FileUpdateChange, type JsonObject, type RpcId, type ThreadTokenUsage } from './codex-types.js'
import { limitReached, limitResetsAt, mergeUsage, tokensBetween, usageInfoOf, ZERO_USAGE, type CodexUsageInfo } from './codex-usage.js'

export interface CodexDeps {
  /** The `codex` to spawn (host: the resolved path; throws a typed not-found error when there is none). */
  codexPath: () => string | Promise<string>
  spawn?: AcpSpawn | undefined
  baseEnv?: Record<string, string | undefined> | undefined
  clientVersion?: string | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  handshakeTimeoutMs?: number | undefined
  quietHintMs?: number | undefined
  cancelGraceMs?: number | undefined
  /** The installed Codex's version (host: from `--version`), named in hints. */
  cliVersion?: (() => string | undefined) | undefined
  /** Host: `codex login status` (exit 0 = signed in). `false` = no process is spawned at all. `undefined` = cannot tell (start anyway; Codex answers). */
  signedIn?: (() => Promise<boolean | undefined>) | undefined
  /** IDX-1167: the host's safety gate, read before a start, on a mode change and before each turn. Absent = unverified and not blocked. */
  gate?: (() => CodexGate | Promise<CodexGate>) | undefined
  /** Each distinct unexpected message is logged here once. */
  log?: ((message: string) => void) | undefined
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const ITEMS_KEPT = 500

interface Turn {
  id: string | undefined
  /** Resolves when the turn id is known, or when the turn has ended (so a waiter never hangs). */
  ready: Promise<void>
  markReady: () => void
  startedAt: number
  open: DriverMessage | undefined
  toolCount: number
  changes: FileChange[]
  text: string
  /** Items whose text arrived as deltas (their `item/completed` text is not added again). */
  streamed: Set<string>
  /** Items IDX answered Allow for (by a card, by Bypass, or by Accept edits). A file change that completes without one is flagged. */
  approved: Set<string>
  interrupted: boolean
  /** The person's own Stop ended it (a redirect also interrupts, and writes no "Stopped" row). */
  stopped?: boolean
  /** Set when a message did not match the schema: the turn is being stopped, nothing more from it is shown, every request is cancelled. */
  aborted: string | undefined
  usage: ThreadTokenUsage | undefined
  baseline: ThreadTokenUsage['total'] | undefined
  quiet: ReturnType<typeof setTimeout> | undefined
  endTimer: ReturnType<typeof setTimeout> | undefined
  done: Promise<void>
  finish: () => void
  retryError: string | undefined
}
interface Pending { rpcId: RpcId; req: ApprovalRequest; card: DriverPermission; resolve(r: JsonObject): void }

/**
 * IDX-1167: a Codex chat over `codex app-server` (JSONL JSON-RPC on stdio), one long-lived process per chat. Safety first, in this order:
 * (1) every `thread/*` and `turn/start` IDX sends is read-only and answers to the person (`assertSafeRequest`, `codex-config.ts`);
 * (2) what Codex reports back is checked: a sandbox, policy or reviewer other than IDX asked for stops the chat;
 * (3) every approval request becomes a card (or is answered by IDX's own Accept edits rule, for files inside the project only);
 * (4) a message IDX does not know or cannot read stops the turn, cancels every request and shows why; nothing is ignored quietly;
 * (5) a file change that finishes without an approval is flagged loudly (Codex rules in the owner's own config could allow it).
 * Cost, tokens and limits are reported only when Codex sent them; unknown is never zero.
 */
export class CodexDriver implements SessionDriver {
  readonly kind = 'codex' as const
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  /** `turn/steer` takes a message into the running turn. */
  readonly midTurnInput = true
  readonly acceptsContext = true
  readonly #d: CodexDeps
  #status: SessionStatus = 'idle'
  #conn: CodexConnection | null = null
  #openConn: CodexConnection | null = null
  #threadId: string | undefined
  #providerSessionId: string | undefined
  #cwd = ''
  #bin = ''
  #version = ''
  #model: string | undefined
  #currentModel: string | undefined
  #effort: string | undefined
  #mode: IdxPermissionMode = 'ask'
  #models: CodexModel[] = []
  #turn: Turn | null = null
  #permissions = new Map<string, Pending>()
  #items = new Map<string, JsonObject>()
  /** Helpers still running, by agent thread id. */
  #helpers = new Map<string, TaskPartShape>()
  #stopping = false
  #totalTokens = 0
  #lastTotal: ThreadTokenUsage['total'] | undefined
  #baselineKnown = false
  #usage: CodexUsageInfo | undefined
  #limitResetsAt: number | undefined
  readonly #logged = new Set<string>()
  /** ticket 1956: follow-ups handed to the running turn, queued until Codex echoes them back as part of the chat. */
  readonly #steered = new SteeredMessages({
    message: (m) => { this.events.emit('message', m) },
    returned: (r) => { this.events.emit('messageReturned', r) },
    // It stands where Codex took it in: the reply being written closes, so what the agent says next is below.
    delivering: (m) => { if (this.#turn) this.#closeOpen(this.#turn); return { ...m, ts: (this.#d.now ?? Date.now)() } },
  })

  constructor(sessionId: string, deps: CodexDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#status }
  get providerSessionId(): string | undefined { return this.#providerSessionId }
  get running(): boolean { return this.#conn !== null && !this.#conn.closed }

  async start(opts: StartOptions): Promise<void> { await this.#launch(opts, undefined, false) }

  async resume(opts: ResumeOptions): Promise<void> {
    if (opts.providerSessionId === '') throw new Error('Not a Codex chat id: (empty)')
    await this.#launch(opts, opts.providerSessionId, opts.fork === true)
  }

  // ---- sending ----

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.#require()
    if (this.#turn) {
      if (input.redirect === true) {
        await this.interrupt({ redirect: true })
        await this.#turn?.done
      } else return this.#steer(input)
    }
    await this.#assertMode(this.#mode) // the setup may have changed since the chat started (an allow rule or an MCP tool was added)
    const { messageId, items, message } = this.#message(input)
    this.events.emit('message', message)
    this.#begin(items)
    return { messageId }
  }

  /** Builds the user message and the `turn/start` input items. */
  #message(input: SendInput): { messageId: string; items: JsonObject[]; message: DriverMessage } {
    const now = this.#d.now ?? Date.now
    const messageId = (this.#d.newId ?? randomUUID)()
    const attached = input.imagePaths ?? []
    const canSee = attached.length > 0 && this.#imagesAllowed()
    const parts: Part[] = [{ type: 'text', text: input.text }, ...attached.map((path) => ({ type: 'image' as const, path }))]
    if (attached.length > 0 && !canSee) parts.push({ type: 'notice', kind: 'info', title: `${CODEX_CLI.copy.noImages}. ${picturesLeftOut(CODEX_CLI.copy.provider, attached)}`, tone: 'warning' })
    const message: DriverMessage = { id: messageId, sessionId: this.sessionId, role: 'user', parts, ts: now() }
    const items: JsonObject[] = []
    if (input.context) items.push({ type: 'text', text: input.context, text_elements: [] })
    items.push({ type: 'text', text: input.text, text_elements: [] })
    // UserInput.ts: `{ type: "localImage", path }`. Sent only when the model list says the model takes images.
    if (canSee) for (const path of attached) items.push({ type: 'localImage', path })
    return { messageId, items, message }
  }

  #imagesAllowed(): boolean {
    const m = this.#models.find((x) => x.model === this.#currentModel || x.id === this.#currentModel)
    return m !== undefined && m.inputModalities.includes('image')
  }

  #begin(items: JsonObject[]): void {
    const conn = this.#require()
    const now = this.#d.now ?? Date.now
    let finish: () => void = () => undefined
    let markReady: () => void = () => undefined
    const turn: Turn = {
      id: undefined, ready: new Promise<void>((r) => { markReady = r }), markReady, startedAt: now(), open: undefined, toolCount: 0, changes: [], text: '', streamed: new Set(), approved: new Set(),
      interrupted: false, aborted: undefined, usage: undefined, baseline: this.#baselineKnown ? this.#lastTotal ?? ZERO_USAGE : undefined, quiet: undefined, endTimer: undefined,
      done: new Promise<void>((r) => { finish = r }), finish, retryError: undefined,
    }
    this.#turn = turn
    this.#setStatus('working')
    this.#armQuiet(turn)
    const params = turnParams({ threadId: this.#threadId!, input: items, mode: this.#mode, cwd: this.#cwd, ...(this.#model !== undefined ? { model: this.#model } : {}), ...(this.#effort !== undefined ? { effort: this.#effort } : {}) })
    void this.#request<{ turn?: unknown }>(conn, 'turn/start', params).then(
      (result) => {
        if (this.#turn !== turn) return
        const t = readTurn(obj(result, 'turn/start').turn, 'turn/start.turn')
        turn.id = t.id
        turn.markReady()
        if (t.status !== 'inProgress') this.#endTurn(turn, t, undefined)
      },
      (err: unknown) => this.#endTurn(turn, undefined, err),
    ).catch((e: unknown) => { this.#violation(errMsg(e)) })
  }

  /** `turn/steer` (TurnSteerParams.ts: needs the active turn id). When Codex will not take it, it waits for the turn to end and goes as the next turn: never lost. */
  async #steer(input: SendInput): Promise<{ messageId: string }> {
    const turn = this.#turn!
    const { messageId, items, message } = this.#message(input)
    this.#steered.hold(message, { id: messageId, text: input.text, images: [...(input.imagePaths ?? [])] })
    void (async () => {
      await turn.ready
      if (!this.#steered.has(messageId)) return // a Stop already gave it back
      if (this.#turn !== turn || turn.id === undefined || turn.aborted !== undefined) { this.#goNext(turn, messageId, items); return }
      this.#steered.sending(messageId)
      try {
        await this.#request(this.#require(), 'turn/steer', { threadId: this.#threadId!, clientUserMessageId: messageId, input: items, expectedTurnId: turn.id })
        this.#steered.accepted(messageId)
      } catch (e) {
        // ticket 1926: only an error answer says "not taken": after anything else Codex may have it, so it is not sent again.
        if (!(e instanceof CodexRequestError)) { this.#steered.delivered(messageId); return }
        if (this.#stopping) return
        this.#steered.refused(messageId)
        if (!this.#steered.has(messageId)) return
        this.#note(`Codex did not take the message into the running turn (${errMsg(e)}); it will go as the next turn.`)
        this.#goNext(turn, messageId, items)
      }
    })().catch(() => undefined)
    return { messageId }
  }

  /** Refused steers take their turn one at a time, so a second never replaces the turn the first one started. */
  #nextSends: Promise<void> = Promise.resolve()

  /** A message Codex did not take goes as the next turn. After a Stop it has already gone back to the person (`#endTurn`). */
  #goNext(missed: Turn, id: string, items: JsonObject[]): void {
    this.#nextSends = this.#nextSends.then(async () => {
      let last = missed
      while (this.#turn) { last = this.#turn; await last.done }
      if (!this.#steered.has(id) || !this.#conn || this.#conn.closed) return
      this.#steered.delivered(id)
      this.#begin(items)
    }).catch((e: unknown) => { this.#note(`Codex did not take the message: ${errMsg(e)}`) })
  }

  /** IDX-2065 (see `SessionDriver.reclaimQueued`). A steer still on its way finds its row gone and sends nothing more. */
  reclaimQueued(messageId: string): boolean { return this.#steered.reclaim(messageId) }

  async interrupt(opts?: { redirect?: boolean }): Promise<void> {
    const turn = this.#turn
    const conn = this.#conn
    if (!turn || !conn) return
    turn.interrupted = true
    if (opts?.redirect !== true) turn.stopped = true
    this.#cancelPending()
    this.#armEnd(turn, this.#d.cancelGraceMs ?? CODEX_CLI.cancelGraceMs)
    await turn.ready
    if (this.#turn !== turn || turn.id === undefined) return
    try { await this.#request(conn, 'turn/interrupt', { threadId: this.#threadId!, turnId: turn.id }, this.#handshakeMs()) } catch (e) { this.#note(`Codex did not confirm the stop: ${errMsg(e)}`) }
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    const p = this.#permissions.get(permissionId)
    if (!p) return
    this.#permissions.delete(permissionId)
    const result = answerOf(p.req.method, answer, p.req.params)
    const allowed = answer.decision === 'allow' || answer.decision === 'always'
    if (allowed && p.req.itemId !== undefined) this.#turn?.approved.add(p.req.itemId)
    p.resolve(result)
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? 'cancelled' : answer.decision })
    if (this.#turn && this.#permissions.size === 0) this.#setStatus('working')
  }

  async setModel(model: string | undefined): Promise<void> {
    if (model !== undefined && this.#models.length > 0 && !this.#models.some((m) => m.model === model || m.id === model)) {
      throw new Error(`${CODEX_CLI.copy.provider} has no model "${model}"; kept ${this.#currentModel ?? 'its default'}.`)
    }
    this.#model = model
    if (model !== undefined) this.#currentModel = model
  }

  /** The mode rides on the next `turn/start` (per-turn override, no restart). Auto and Don't ask run as Ask first and say so. */
  async setMode(mode: IdxPermissionMode): Promise<void> {
    await this.#assertMode(mode)
    this.#mode = mode
    const note = modeNote(mode)
    if (note !== undefined) this.events.emit('status', { status: this.#status, detail: `${note} Running as Ask first.` })
  }

  async setChatOptions(o: { effort?: EffortId | null | undefined; fastMode?: boolean | null | undefined; outputStyle?: string | null | undefined }): Promise<void> {
    if (o.effort === undefined) return
    if (o.effort === null) { this.#effort = undefined; return }
    const m = this.#models.find((x) => x.model === (this.#model ?? this.#currentModel) || x.id === (this.#model ?? this.#currentModel))
    if (m !== undefined && !m.supportedReasoningEfforts.some((e) => e.reasoningEffort === o.effort)) throw new Error(`${CODEX_CLI.copy.provider} does not offer the effort "${o.effort}" for ${m.displayName}.`)
    this.#effort = o.effort
  }

  async supportedModels(): Promise<ModelOption[]> { return toModelOptions(this.#models) }

  /** The modes the gate allows now (Plan only and Ask first; Accept edits and Bypass only after the live check), with `blocked:<kind>` markers for the Mode menu. */
  async supportedModes(): Promise<string[]> { return offeredModes(await this.#gate()) }

  async #gate(): Promise<CodexGate> {
    try { return (await this.#d.gate?.()) ?? NO_GATE } catch { return NO_GATE } // a gate that cannot answer is the strictest one
  }

  /** Refuses a mode the gate does not allow (nothing is sent to Codex). The reason is the one the Mode menu shows. */
  async #assertMode(mode: IdxPermissionMode): Promise<void> {
    const why = modeRefusal(mode, await this.#gate())
    if (why !== undefined) throw Object.assign(new Error(why), { code: 'mode_refused' })
  }

  async stop(): Promise<void> {
    const conn = this.#conn
    if (!conn) return
    this.#stopping = true
    this.#cancelPending()
    const turn = this.#turn
    if (this.#turn) this.#closeOpen(this.#turn) // the reply so far is kept: after this only the stored rows remain
    this.#steered.turnEnded('stopped') // nothing can read them now: they pause in the chat, whoever stopped the process
    this.#endHelpers('stopped')
    this.#teardown()
    turn?.finish()
    turn?.markReady()
    conn.kill('SIGTERM')
    const hard = setTimeout(() => conn.kill('SIGKILL'), CODEX_CLI.killGraceMs)
    hard.unref?.()
    this.#setStatus('idle')
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, CODEX_CLI.killGraceMs + CODEX_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(hard)
  }

  // ---- launch ----

  async #launch(opts: StartOptions, resumeId: string | undefined, fork: boolean): Promise<void> {
    this.#mode = opts.mode
    if (opts.model !== undefined) this.#model = opts.model
    // IDX-1269: an effort chosen before the chat ran is on the chat; every turn/start then carries it.
    if (opts.chatOptions?.effort !== undefined) this.#effort = opts.chatOptions.effort
    if (this.running && !fork && (resumeId === undefined || resumeId === this.#providerSessionId)) { this.#setStatus('idle'); return }
    if (this.#conn) await this.stop()
    this.#stopping = false
    this.#cwd = opts.cwd
    // Signed out: say so and spawn nothing (`codex login status`, the owner's own sign-in).
    const signedIn = await this.#d.signedIn?.().catch(() => undefined)
    if (signedIn === false) {
      const text = CODEX_CLI.signInHint(this.#bin || 'codex')
      this.events.emit('failure', { message: text, code: 'not_signed_in' })
      this.#setStatus('error', text)
      throw new Error(text)
    }
    try {
      await this.#assertMode(this.#mode)
    } catch (err) {
      const text = errMsg(err)
      this.events.emit('failure', { message: text, code: 'unsafe_config' })
      this.#setStatus('error', text)
      throw err
    }
    try {
      this.#openConn = null
      await this.#open(opts, resumeId, fork)
    } catch (err) {
      const open = this.#openConn
      const code = err instanceof CodexProtocolError ? 'protocol' : err instanceof CodexClosedError ? 'exited' : (err as { code?: string }).code
      let text = errMsg(err)
      if (err instanceof CodexRequestError && err.code === -32600) text = `Codex rejected the request: ${err.message}`
      const tail = open ? stderrTail(open.stderrTail) : ''
      if (err instanceof CodexClosedError && tail !== '') text = `${text}\n\nLast lines from Codex:\n${tail}`
      else if (!(err instanceof CodexProtocolError) && code !== 'unsafe_config' && code !== 'unsupported' && code !== 'not_signed_in') text = `${text} ${CODEX_CLI.updateHint(this.#d.cliVersion?.() ?? (this.#version || undefined))}`
      this.events.emit('failure', { message: text, ...(typeof code === 'string' ? { code } : {}) })
      const conn = this.#conn
      this.#teardown()
      conn?.kill('SIGKILL')
      this.#setStatus('error', text)
      throw new Error(text)
    }
  }

  async #open(opts: StartOptions, resumeId: string | undefined, fork: boolean): Promise<void> {
    const file = await this.#d.codexPath()
    this.#bin = basename(file)
    const env: Record<string, string> = {}
    const base: Record<string, string | undefined> = { ...(this.#d.baseEnv ?? {}) }
    for (const k of opts.envUnset ?? []) delete base[k]
    for (const [k, v] of Object.entries({ ...base, ...opts.profileEnv })) if (typeof v === 'string') env[k] = v
    env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
    const proc = (this.#d.spawn ?? realAcpSpawn)(file, [...CODEX_CLI.appServerArgs], { cwd: opts.cwd, env })
    const conn = new CodexConnection(proc, {
      request: (id, m, p) => this.#onRequest(id, m, p),
      notification: (m, p) => this.#onNotification(m, p),
      malformed: (line, why) => this.#violation(`Codex sent a message IDX cannot read (${why}): ${line.slice(0, 200)}`),
      exit: (x) => this.#onExit(conn, x),
    }, `${basename(file)} app-server`)
    this.#conn = conn
    this.#openConn = conn
    const ms = this.#handshakeMs()
    // Stable surface only: `experimentalApi: false` (InitializeCapabilities.ts). `assertSafeRequest` refuses anything else.
    const init = obj(await this.#request(conn, 'initialize', { clientInfo: { name: CODEX_CLI.clientName, title: 'IDX', version: this.#d.clientVersion ?? '0' }, capabilities: { experimentalApi: false, requestAttestation: false } }, ms), 'initialize')
    conn.notify('initialized')
    this.#version = parseCodexVersion(optStr(init.userAgent) ?? '') ?? this.#d.cliVersion?.() ?? ''
    if (!versionSupported(this.#version === '' ? undefined : this.#version)) throw Object.assign(new Error(CODEX_CLI.tooOldHint(this.#version, CODEX_CLI.minVersion)), { code: 'unsupported' })
    await this.#loadModels(conn, ms)
    const wanted = safetyOf(this.#mode)
    let method: string
    let params: JsonObject
    if (resumeId === undefined) { method = 'thread/start'; params = { ...threadParams({ cwd: opts.cwd, mode: this.#mode, model: this.#model }), serviceName: 'idx' } }
    else { method = fork ? 'thread/fork' : 'thread/resume'; params = threadParams({ cwd: opts.cwd, mode: this.#mode, model: this.#model, threadId: resumeId }) }
    const started = readThreadResponse(await this.#request(conn, method, params, ms), method)
    // Fail closed: what Codex says it runs with must be what IDX asked for. A user config that overrode it would otherwise let writes skip IDX.
    if (started.sandboxType !== 'readOnly' || started.approvalsReviewer !== 'user' || started.approvalPolicy !== wanted.approvalPolicy) {
      throw Object.assign(new Error(`Codex did not apply IDX's read-only setting (it reports sandbox ${started.sandboxType}, approvals ${started.approvalPolicy}, reviewer ${started.approvalsReviewer}). IDX stopped it so no change can skip your approval.`), { code: 'unsafe_config' })
    }
    if (resumeId !== undefined && !fork && started.threadId !== resumeId) throw new CodexProtocolError(`thread/resume answered another thread (${started.threadId})`)
    this.#threadId = started.threadId
    this.#providerSessionId = started.threadId
    this.#currentModel = started.model ?? this.#model
    this.#baselineKnown = resumeId === undefined
    this.#lastTotal = undefined
    this.#items.clear()
    this.events.emit('providerSession', { providerSessionId: started.threadId })
    const note = modeNote(this.#mode)
    if (note !== undefined) this.events.emit('status', { status: this.#status, detail: `${note} Running as Ask first.` })
    this.events.emit('init', {
      providerSessionId: started.threadId, model: this.#currentModel ?? '', permissionMode: effectiveMode(this.#mode), claudeCodeVersion: this.#version, slashCommands: [], terminalSlashCommands: [], capabilities: [],
    })
    this.#setStatus('idle')
    void this.#refreshLimits(conn)
  }

  async #loadModels(conn: CodexConnection, ms: number): Promise<void> {
    try {
      const all: CodexModel[] = []
      let cursor: string | undefined
      for (let page = 0; page < 10; page++) {
        const r = readModels(await this.#request(conn, 'model/list', cursor === undefined ? {} : { cursor }, ms))
        all.push(...r.models.filter((m) => !m.hidden))
        if (r.nextCursor === null) break
        cursor = r.nextCursor
      }
      this.#models = all
    } catch (e) {
      if (e instanceof CodexClosedError) throw e
      this.#note(`Codex did not list its models: ${errMsg(e)}`)
    }
  }

  /** `account/rateLimits/read` after a start and after every turn. A failure leaves the meter as it was (unknown, not zero). */
  async #refreshLimits(conn: CodexConnection): Promise<void> {
    if (conn.closed) return
    try {
      const r = obj(await this.#request(conn, 'account/rateLimits/read', {}, this.#handshakeMs()), 'account/rateLimits/read')
      this.#takeLimits(readRateLimits(r.rateLimits))
    } catch { /* not signed in with a plan, or an older build: nothing is shown */ }
  }

  #takeLimits(snap: ReturnType<typeof readRateLimits>): void {
    this.#usage = mergeUsage(this.#usage, usageInfoOf(snap))
    if (limitReached(snap)) this.#limitResetsAt = limitResetsAt(snap)
    if (this.#usage) this.events.emit('usage', this.#usage)
  }

  /** The one place a request leaves IDX: `assertSafeRequest` first. */
  #request<T>(conn: CodexConnection, method: string, params: JsonObject, timeoutMs?: number): Promise<T> {
    assertSafeRequest(method, params)
    return conn.request<T>(method, params, timeoutMs)
  }

  // ---- Codex -> IDX ----

  async #onRequest(id: RpcId, method: string, params: JsonObject): Promise<unknown> {
    if (isApprovalMethod(method)) return this.#approval(id, method, params)
    if (REFUSED_REQUESTS.has(method)) {
      this.#note('Codex asked a connected tool for input that IDX cannot show yet. It was declined.')
      return { action: 'cancel', content: null, _meta: null }
    }
    this.#violation(`Codex asked IDX for something it does not know (${method}).`)
    throw new CodexRequestError(-32601, `Method not supported by IDX: ${method}`)
  }

  async #approval(rpcId: RpcId, method: Parameters<typeof cancelOf>[0], params: JsonObject): Promise<JsonObject> {
    const turn = this.#turn
    // Outside a live, healthy turn nothing is ever allowed.
    if (!turn || turn.aborted !== undefined || turn.interrupted) return cancelOf(method)
    let req: ApprovalRequest
    try { req = readApproval(method, params) } catch (e) { this.#violation(errMsg(e)); return cancelOf(method) }
    if (method === APPROVAL_METHODS.permissions && wantsFileAccess(req.params)) {
      // A file grant widens the sandbox, so later writes would not come back to IDX. IDX never grants it.
      this.#note(`Codex asked for wider file access (${describePermissions(obj(req.params.permissions, 'permissions'))}). IDX does not grant that; edits come as separate requests.`)
      return { permissions: {}, scope: 'turn' }
    }
    const tracked = req.itemId !== undefined ? this.#items.get(req.itemId) : undefined
    let card: ReturnType<typeof cardOf>
    try { card = cardOf(req, this.#cwd, tracked) } catch (e) { this.#violation(errMsg(e)); return cancelOf(method) }
    // Accept edits: IDX answers a file change itself only when every file is known, inside the project and not a sensitive one.
    if (method === APPROVAL_METHODS.fileChange && effectiveMode(this.#mode) === 'accept-edits' && tracked !== undefined) {
      let changes: FileUpdateChange[] | undefined
      try { changes = readChanges(tracked.changes, 'fileChange.changes') } catch { changes = undefined }
      if (editsInsideProject(this.#cwd, changes)) { if (req.itemId !== undefined) turn.approved.add(req.itemId); return { decision: CODEX_CLI.decisions.allow } }
    }
    const id = (this.#d.newId ?? randomUUID)()
    const permission: DriverPermission = {
      id, sessionId: this.sessionId, tool: card.tool, input: card.input, suggestions: [], toolUseId: req.itemId ?? req.key, title: card.title, displayName: card.tool,
      ...(card.description !== undefined ? { description: card.description } : {}), ...(card.blockedPath !== undefined ? { blockedPath: card.blockedPath } : {}),
      // ticket 1956: "Always allow" is the host's memory (answered Allow once here), so the next request still reaches IDX.
      allowAlways: method === APPROVAL_METHODS.command || (method === APPROVAL_METHODS.fileChange && req.params.grantRoot == null), defaultToNo: card.defaultToNo, isQuestion: false,
    }
    return new Promise<JsonObject>((resolve) => {
      this.#permissions.set(id, { rpcId, req, card: permission, resolve })
      this.events.emit('permission', permission)
      // Bypass may answer inside the emit above; a late needs_you would then outlive the request.
      if (this.#permissions.has(id)) this.#setStatus('needs_you')
    })
  }

  #onNotification(method: string, params: JsonObject): void {
    if (!KNOWN_NOTIFICATIONS.has(method)) { this.#violation(`Codex sent a message IDX does not know (${method}).`, true); return }
    if (!USED_NOTIFICATIONS.has(method)) return // known to the schema, deliberately not shown
    const thread = optStr(params.threadId)
    if (thread !== undefined && this.#threadId !== undefined && thread !== this.#threadId) return // another thread of the same server (a sub-agent)
    const turn = this.#turn
    if (turn) this.#armQuiet(turn)
    try { this.#handle(method, params, turn) } catch (e) {
      if (e instanceof CodexProtocolError) this.#violation(`Codex sent a ${method} IDX cannot read: ${e.message}`)
      else throw e
    }
  }

  #handle(method: string, p: JsonObject, turn: Turn | null): void {
    switch (method) {
      case 'turn/started': {
        const t = readTurn(p.turn, 'turn/started.turn')
        if (turn && turn.id === undefined) { turn.id = t.id; turn.markReady() }
        return
      }
      case 'turn/completed': {
        const t = readTurn(p.turn, 'turn/completed.turn')
        if (!turn || (turn.id !== undefined && turn.id !== t.id)) return
        this.#endTurn(turn, t, undefined)
        return
      }
      case 'thread/tokenUsage/updated': {
        if (!turn) return
        turn.usage = readTokenUsage(p.tokenUsage)
        this.#lastTotal = turn.usage.total
        if (turn.baseline !== undefined) {
          const d = tokensBetween(turn.usage.total, turn.baseline)
          // Ticket 1383 (#1200 open point 2): an update that still equals the baseline (nothing counted for this turn yet) is unknown,
          // not 0 in / 0 out, so no line is stamped until Codex reports a real figure.
          if (d && d.inputTokens + d.outputTokens > 0) this.events.emit('turnUsage', { inputTokens: d.inputTokens, outputTokens: d.outputTokens })
        }
        return
      }
      case 'account/rateLimits/updated': this.#takeLimits(readRateLimits(obj(p, method).rateLimits)); return
      case 'thread/status/changed': {
        const status = obj(p.status, 'thread/status/changed.status')
        if (status.type === 'systemError' && turn) this.#fail(turn, 'Codex reported a system error.', 'exited')
        return
      }
      case 'error': {
        if (!turn) return
        const e = obj(p.error, 'error.error')
        const message = str(e.message, 'error.error.message')
        if (p.willRetry === true) { turn.retryError = message; this.events.emit('activity', { kind: 'retry', attempt: 1, maxRetries: 1, delayMs: 0, error: message }); return }
        turn.retryError = message
        return
      }
      case 'serverRequest/resolved': {
        const rid = p.requestId
        for (const [pid, pend] of this.#permissions) {
          if (pend.rpcId !== rid) continue
          this.#permissions.delete(pid)
          pend.resolve(cancelOf(pend.req.method))
          this.events.emit('permissionResolved', { id: pid, resolvedAs: 'cancelled' })
        }
        if (this.#turn && this.#permissions.size === 0 && this.#status === 'needs_you') this.#setStatus('working')
        return
      }
      case 'item/started': case 'item/completed': this.#item(method === 'item/started', p, turn); return
      case 'item/agentMessage/delta': case 'item/reasoning/summaryTextDelta': case 'item/reasoning/textDelta': {
        if (!turn || turn.aborted !== undefined) return
        const delta = str(p.delta, `${method}.delta`)
        const itemId = nonEmpty(p.itemId, `${method}.itemId`)
        if (delta === '') return
        turn.streamed.add(`${method === 'item/agentMessage/delta' ? 'a' : 'r'}:${itemId}`)
        if (method === 'item/agentMessage/delta') turn.text += delta
        this.#append(turn, method === 'item/agentMessage/delta' ? 'text' : 'thinking', delta)
        return
      }
      default: return // thread/started, thread/closed, command output, plan deltas: known, not shown
    }
  }

  #item(started: boolean, p: JsonObject, turn: Turn | null): void {
    const item = readItem(p.item, 'item')
    if (!KNOWN_ITEM_TYPES.has(item.type)) { this.#violation(`Codex sent a step of a type IDX does not know (${item.type}).`); return }
    this.#items.set(item.id, item.raw)
    if (this.#items.size > ITEMS_KEPT) this.#items.delete(this.#items.keys().next().value as string)
    // ticket 1956: Codex echoes a steered message as a step of the chat when it takes it in.
    if (item.type === 'userMessage') { this.#echoed(item); return }
    if (!turn || turn.aborted !== undefined) return
    if (started) { this.#itemStarted(turn, item); return }
    this.#itemCompleted(turn, item)
  }

  #echoed(item: ItemInfo): void {
    const clientId = optStr(item.raw.clientId)
    if (clientId !== undefined) { this.#steered.delivered(clientId); return }
    const content = Array.isArray(item.raw.content) ? item.raw.content : []
    this.#steered.deliveredByText(content.flatMap((c) => (typeof (c as { text?: unknown } | null)?.text === 'string' ? [(c as { text: string }).text] : [])))
  }

  #itemStarted(turn: Turn, item: ItemInfo): void {
    const step = stepOf(item, this.#cwd)
    if (!step) return
    if (item.type === 'fileChange') {
      // The write comes after the approval, so the host can snapshot the old content now. Only files inside the project are read.
      for (const c of readChanges(item.raw.changes, 'fileChange.changes')) {
        const targets = [c.path, ...(c.kind.move_path ? [c.kind.move_path] : [])]
        for (const target of targets) {
          if (insideProject(this.#cwd, target)) this.events.emit('fileWillChange', { path: resolvedChangePath(this.#cwd, target), toolUseId: item.id })
        }
      }
    }
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `codex-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    turn.open = undefined
    turn.toolCount += 1
    this.events.emit('message', { ...open, parts: [...open.parts, { type: 'tool_use', id: item.id, name: step.name, input: step.input }], partial: false })
  }

  #itemCompleted(turn: Turn, item: ItemInfo): void {
    const now = this.#d.now ?? Date.now
    if (item.type === 'agentMessage') {
      const text = optStr(item.raw.text) ?? ''
      if (!turn.streamed.has(`a:${item.id}`) && text !== '') { turn.text += text; this.#append(turn, 'text', text) }
      return
    }
    if (item.type === 'reasoning') {
      if (turn.streamed.has(`r:${item.id}`)) return
      const summary = Array.isArray(item.raw.summary) ? item.raw.summary.filter((x): x is string => typeof x === 'string').join('\n\n') : ''
      if (summary !== '') this.#append(turn, 'thinking', summary)
      return
    }
    if (item.type === 'plan') { const text = optStr(item.raw.text) ?? ''; if (text !== '') this.#append(turn, 'text', `**Plan**\n\n${text}`); return }
    if (item.type === 'contextCompaction') { this.events.emit('message', { id: `codex-compact:${item.id}`, sessionId: this.sessionId, role: 'system', ts: now(), parts: [{ type: 'notice', kind: 'compact', title: 'Codex compacted this chat to free up context' }] }); return }
    if (item.type === 'fileChange') this.#fileChangeDone(turn, item)
    this.#trackHelpers(item)
    const result = resultOf(item)
    if (!result) return
    this.events.emit('message', { id: `tool:${item.id}`, sessionId: this.sessionId, role: 'tool', ts: now(), parts: [{ type: 'tool_result', id: item.id, output: result.output, isError: result.isError }] })
  }

  /** One helper row per spawned agent, running until Codex says it ended (or its turn or the chat ends). */
  #trackHelpers(item: ItemInfo): void {
    const { spawned, ended } = helperChanges(item)
    for (const id of spawned) {
      const part: TaskPartShape = {
        type: 'task', taskId: `codex-agent:${id}`, toolUseId: item.id, taskType: 'local_agent', description: helperName(optStr(item.raw.prompt)),
        status: 'running', background: false, startedAt: (this.#d.now ?? Date.now)(),
      }
      this.#helpers.set(id, part)
      this.#putHelper(part)
    }
    for (const [id, end] of ended) this.#endHelper(id, end)
  }

  #endHelper(id: string, status: HelperEnd): void {
    const part = this.#helpers.get(id)
    if (!part) return
    this.#helpers.delete(id)
    this.#putHelper({ ...part, status, endedAt: (this.#d.now ?? Date.now)() })
  }

  #endHelpers(status: HelperEnd): void {
    for (const id of [...this.#helpers.keys()]) this.#endHelper(id, status)
  }

  #putHelper(part: TaskPartShape): void {
    this.events.emit('message', { id: `task:${part.taskId}`, sessionId: this.sessionId, role: 'system', parts: [part], ts: part.startedAt })
  }

  #fileChangeDone(turn: Turn, item: ItemInfo): void {
    const status = optStr(item.raw.status)
    if (status !== 'completed') return
    const changes = readChanges(item.raw.changes, 'fileChange.changes')
    turn.changes.push(...fileChangesOf(changes, this.#cwd))
    if (!turn.approved.has(item.id)) {
      // Codex wrote without asking IDX (for example an allow rule in the owner's own Codex config). It cannot be undone from here: say so and stop.
      const files = changes.map((c) => c.path).join(', ')
      const text = `Codex changed files without asking IDX (${clip(files, 300)}). IDX stopped the chat. Check the Changes view, and look for an allow rule in your Codex config (~/.codex).`
      this.events.emit('message', { id: `codex-unapproved:${item.id}`, sessionId: this.sessionId, role: 'system', ts: (this.#d.now ?? Date.now)(), parts: [{ type: 'notice', kind: 'info', tone: 'error', title: 'Codex changed files without an approval', detail: text }] })
      this.#abort(turn, text, 'unapproved_write')
    }
  }

  #append(turn: Turn, kind: 'text' | 'thinking', text: string): void {
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `codex-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    const parts = open.parts.slice()
    const last = parts.at(-1)
    if (last && last.type === kind) parts[parts.length - 1] = { type: kind, text: last.text + text }
    else parts.push({ type: kind, text })
    turn.open = { ...open, parts, partial: true }
    this.events.emit('delta', { messageId: open.id, kind, text })
  }

  // ---- ending a turn ----

  /** Something IDX cannot read or does not know. In a turn: stop it, cancel every request, show why. Outside one: show it. Never quietly ignored. */
  #violation(text: string, once = false): void {
    if (once) { if (this.#logged.has(text)) return; this.#logged.add(text) }
    this.#d.log?.(text)
    const turn = this.#turn
    const message = `${text} ${CODEX_CLI.unsupportedHint(this.#d.cliVersion?.() ?? (this.#version || undefined))}`
    this.events.emit('message', { id: `codex-protocol:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', ts: (this.#d.now ?? Date.now)(), parts: [{ type: 'notice', kind: 'info', tone: 'error', title: 'Codex sent something IDX does not understand', detail: message }] })
    if (!turn) { this.events.emit('failure', { message, code: 'protocol' }); return }
    this.#abort(turn, message, 'protocol')
  }

  #abort(turn: Turn, text: string, code: string): void {
    if (turn.aborted !== undefined) return
    turn.aborted = text
    this.#cancelPending()
    this.events.emit('failure', { message: text, code })
    const conn = this.#conn
    if (conn && turn.id !== undefined) void this.#request(conn, 'turn/interrupt', { threadId: this.#threadId!, turnId: turn.id }, this.#handshakeMs()).catch(() => undefined)
    this.#armEnd(turn, this.#d.cancelGraceMs ?? CODEX_CLI.cancelGraceMs)
  }

  #fail(turn: Turn, text: string, code: string): void {
    const conn = this.#conn
    const tail = conn ? stderrTail(conn.stderrTail) : ''
    const message = tail === '' ? text : `${text}\n\nLast lines from Codex:\n${tail}`
    this.#endTurn(turn, undefined, Object.assign(new Error(message), { code }))
  }

  #armQuiet(turn: Turn): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    turn.quiet = setTimeout(() => {
      if (this.#turn === turn && this.#status === 'working') this.events.emit('status', { status: 'working', detail: CODEX_CLI.quietHint })
    }, this.#d.quietHintMs ?? CODEX_CLI.quietHintMs)
    turn.quiet.unref?.()
  }

  /** End `turn` locally after `ms` if Codex has not sent `turn/completed` (a real one ends it first and clears this). */
  #armEnd(turn: Turn, ms: number): void {
    if (turn.endTimer) clearTimeout(turn.endTimer)
    turn.endTimer = setTimeout(() => {
      turn.endTimer = undefined
      if (this.#turn === turn) this.#endTurn(turn, { id: turn.id ?? '', status: 'interrupted', error: undefined }, undefined)
    }, ms)
    turn.endTimer.unref?.()
  }

  #endTurn(turn: Turn, info: TurnInfo | undefined, err: unknown): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    if (turn.endTimer) { clearTimeout(turn.endTimer); turn.endTimer = undefined }
    if (this.#turn !== turn) return
    this.#closeOpen(turn)
    this.#turn = null
    this.#cancelPending()
    turn.markReady()
    // Before the status below: the host reads its queue when it hears the turn is over.
    const failed = err !== undefined || turn.aborted !== undefined || info?.status === 'failed'
    this.#steered.turnEnded(turn.interrupted || info?.status === 'interrupted' ? 'stopped' : failed ? 'failed' : 'done')
    const now = this.#d.now ?? Date.now
    const durationMs = Math.max(0, now() - turn.startedAt)
    const parts: Part[] = []
    if (turn.toolCount > 0 || (err === undefined && turn.aborted === undefined)) parts.push({ type: 'worked', durationMs, toolCount: turn.toolCount })
    const files = aggregate(turn.changes)
    if (files.length > 0) parts.push({ type: 'files_changed', files })
    parts.push(...this.#usageParts(turn, durationMs))
    const interrupted = turn.interrupted || info?.status === 'interrupted'
    this.#endHelpers(interrupted || failed ? 'stopped' : 'completed')
    if (err === undefined && (turn.stopped === true || (!turn.interrupted && interrupted)) && turn.aborted === undefined) parts.push({ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow })
    if (parts.length > 0) this.events.emit('message', { id: `turn:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', parts, ts: now() })
    turn.finish()
    if (this.#stopping) return
    const conn = this.#conn
    if (conn && err === undefined) void this.#refreshLimits(conn)
    if (turn.aborted !== undefined) { this.#setStatus('error', turn.aborted); return }
    if (err !== undefined) {
      if (err instanceof CodexClosedError) return // #onExit reports it
      const code = (err as { code?: unknown }).code
      const { text, code: cls } = err instanceof CodexRequestError && err.code === -32600 ? { text: `Codex rejected the request: ${err.message}`, code: undefined } : classifyCodexError(errMsg(err), undefined, this.#bin)
      this.events.emit('failure', { message: text, ...(typeof code === 'string' ? { code } : cls ? { code: cls } : {}) })
      this.#setStatus('error', text)
      return
    }
    if (info?.status === 'failed') {
      const e = info.error
      const { text, code } = classifyCodexError(e?.message ?? turn.retryError ?? 'Codex stopped this turn with an error.', e?.info, this.#bin)
      const reset = code === 'rate_limit' && this.#limitResetsAt !== undefined ? ` It resets ${new Date(this.#limitResetsAt * 1000).toISOString()}.` : ''
      const full = `${text}${reset}${e?.details ? `\n${e.details}` : ''}`
      this.events.emit('failure', { message: full, ...(code ? { code } : {}) })
      this.#setStatus('error', full)
      return
    }
    if (interrupted) { this.#setStatus('idle'); return }
    if (info !== undefined && info.status !== 'completed') { this.#violation(`Codex ended a turn with an unknown status (${info.status}).`); return }
    if (turn.text === '' && turn.toolCount === 0) { this.#setStatus('done', CODEX_CLI.emptyTurn); return }
    this.#setStatus('done')
  }

  #closeOpen(turn: Turn): void {
    const open = turn.open
    if (!open) return
    turn.open = undefined
    this.events.emit('message', { ...open, partial: false })
  }

  /** Tokens only when Codex reported them AND the turn's starting total is known; cost is never reported by Codex: `costUsd` is null (unknown, never 0 = free). */
  #usageParts(turn: Turn, durationMs: number): Part[] {
    const u = turn.usage
    if (!u) return []
    const out: Part[] = []
    const d = turn.baseline !== undefined ? tokensBetween(u.total, turn.baseline) : undefined
    if (d && d.inputTokens + d.outputTokens > 0) {
      this.#totalTokens += d.inputTokens + d.outputTokens
      out.push({
        type: 'usage', inputTokens: d.inputTokens, outputTokens: d.outputTokens, durationMs, costUsd: null, totalCostUsd: null, totalTokens: this.#totalTokens,
        cacheReadTokens: d.cacheReadTokens, reasoningTokens: d.reasoningTokens, lastInputTokens: u.last.inputTokens, ...(this.#currentModel ? { model: this.#currentModel } : {}),
      })
    }
    if (u.modelContextWindow !== null && u.modelContextWindow > 0) {
      out.push({ type: 'context', usedTokens: u.last.inputTokens, maxTokens: u.modelContextWindow, percentage: (u.last.inputTokens / u.modelContextWindow) * 100 })
    }
    return out
  }

  #onExit(conn: CodexConnection, x: { code: number | null; signal: string | null; stderr: string }): void {
    if (this.#conn !== conn) return
    const turn = this.#turn
    if (turn) this.#endTurn(turn, undefined, new CodexClosedError('exited'))
    this.#teardown()
    if (this.#stopping) return
    const tail = stderrTail(x.stderr)
    const message = `Codex stopped unexpectedly${x.code !== null ? ` (exit ${x.code})` : x.signal ? ` (${x.signal})` : ''}.${tail !== '' ? `\n\nLast lines from Codex:\n${tail}` : ''} ${CODEX_CLI.updateHint(this.#d.cliVersion?.() ?? (this.#version || undefined))}`
    this.events.emit('failure', { message, code: 'exited' })
    this.#setStatus('error', message)
  }

  #cancelPending(): void {
    for (const [id, p] of this.#permissions) {
      p.resolve(cancelOf(p.req.method))
      this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' })
    }
    this.#permissions.clear()
  }

  #teardown(): void {
    this.#conn = null
    this.#turn = null
  }

  #require(): CodexConnection {
    if (!this.#conn || this.#conn.closed || this.#threadId === undefined) throw new Error(`${CODEX_CLI.copy.provider} session is not running`)
    return this.#conn
  }

  #handshakeMs(): number { return this.#d.handshakeTimeoutMs ?? CODEX_CLI.handshakeTimeoutMs }

  /** A quiet line in the status (not an error). */
  #note(detail: string): void { this.events.emit('status', { status: this.#status, detail }) }

  #setStatus(s: SessionStatus, detail?: string): void {
    this.#status = s
    const att = s === 'needs_you' ? 'permission' : s === 'done' ? 'done' : s === 'error' ? 'error' : undefined
    this.events.emit('status', { status: s, ...(att ? { attention: att } : {}), ...(detail ? { detail } : {}) })
  }
}

function aggregate(list: FileChange[]): FileChange[] {
  const by = new Map<string, FileChange>()
  for (const c of list) {
    const prev = by.get(c.path)
    by.set(c.path, prev ? { path: c.path, add: prev.add + c.add, del: prev.del + c.del } : { ...c })
  }
  return [...by.values()]
}

const EFFORTS: readonly EffortId[] = ['low', 'medium', 'high', 'xhigh', 'max']
/** The model list -> picker rows. Efforts are offered only when Codex reported them (and only the ids IDX has a name for). */
export function toModelOptions(models: readonly CodexModel[]): ModelOption[] {
  return models.map((m) => {
    const levels = m.supportedReasoningEfforts.map((e) => e.reasoningEffort).filter((e): e is EffortId => (EFFORTS as readonly string[]).includes(e))
    return {
      value: m.model, displayName: m.displayName, description: m.description, supportsAutoMode: false,
      ...(levels.length > 0 ? { supportsEffort: true, effortLevels: levels } : {}),
      ...(m.isDefault ? { cliDefault: true } : {}),
    }
  })
}

