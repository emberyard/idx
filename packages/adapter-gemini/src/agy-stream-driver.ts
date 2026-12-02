import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createInterface, type Interface } from 'node:readline'
import { AGY_CHAT, GEMINI_ERRORS, INTERRUPT } from '@idx/protocol/config'
import type {
  CommandInfo, DriverEvents, DriverMessage, FileChange, IdxPermissionMode, ModelOption, Part, PermissionAnswer,
  ResumeOptions, SendInput, SessionDriver, SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import { realAcpSpawn, type AcpProcess, type AcpSpawn } from './acp-connection.js'
import { aggregateChanges, classifyGeminiError, lineDelta } from './acp-map.js'
import { thoughtSeparator } from './thought-join.js'
import {
  AGY_STREAM_MODE, EDIT_TOOLS, agyToolOutput, agyUserLine, describeDenied, parseAgyLine, parseAgyModels, presentAgyTool,
  usageDelta, type AgyEvent, type AgyResult, type AgyStepUpdate,
} from './agy-stream-map.js'
import { decodeProviderId, encodeProviderId } from './backends.js'

export interface AgyRunResult { code: number | null; stdout: string; stderr?: string | undefined }
export interface AgyStreamDeps {
  /** The resolved `agy` executable. */
  agyPath: () => string | Promise<string>
  spawn?: AcpSpawn | undefined
  /** Short one-shot runs (`agy models`); never a prompt. */
  run?: ((file: string, args: readonly string[], timeoutMs: number, env?: Readonly<Record<string, string>>) => Promise<AgyRunResult>) | undefined
  baseEnv?: Record<string, string | undefined> | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  profileModelFor?: ((sessionId: string) => string | undefined) | undefined
  readText?: ((path: string) => Promise<string>) | undefined
  readySettleMs?: number | undefined
  quietHintMs?: number | undefined
}

interface Step { toolUseId: string; name: string; path: string | undefined; before: Promise<string | null> | undefined; done: boolean }
interface Turn {
  startedAt: number
  open: DriverMessage | undefined
  steps: Map<number, Step>
  toolCount: number
  changes: Promise<FileChange | null>[]
  lastText: string
  interrupted: boolean
  quiet: ReturnType<typeof setTimeout> | undefined
  /** Prompt text, kept so an approved retry can say what it is retrying. */
  text: string
  done: Promise<void>
  finish(): void
}
interface Proc { p: AcpProcess; stderr: string; ready: boolean; queue: string[]; settle: ReturnType<typeof setTimeout> | undefined; dead: boolean; skipPermissions: boolean; readers: Interface[] }

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const AUTH_PROMPT = new RegExp(AGY_CHAT.authPromptPattern, 'i')
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

/**
 * IDX-70: Antigravity CLI (`agy`) in the chat view over its headless stream-json mode. One long-lived
 * `agy --output-format stream-json --input-format stream-json` process per chat: each user message is one NDJSON line
 * on stdin, events come back as NDJSON. Flags are fixed per process, so a mode/model change (or an approved retry)
 * relaunches it between turns with `--conversation <id>`; Stop kills it (stream-json has no cancel message) and the
 * next message resumes the same conversation.
 *
 * Only used for a business sign-in (AGY_CHAT has the terms evidence). It never starts a sign-in: an auth prompt on
 * stderr kills the process at once, and no prompt is written to stdin before agy is ready (a signed-out agy reads
 * stdin as an OAuth code).
 */
export class AgyStreamDriver implements SessionDriver {
  readonly kind = 'gemini' as const
  /** IDX-547: takes SendInput.context ahead of the message in the same turn. */
  readonly acceptsContext = true
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  readonly #d: AgyStreamDeps
  #status: SessionStatus = 'idle'
  #proc: Proc | null = null
  #conversationId: string | undefined
  #cwd = ''
  #env: Record<string, string> = {}
  #mode: IdxPermissionMode = 'ask'
  #model: string | undefined
  #stale = false
  #turn: Turn | null = null
  #usage: { input: number; output: number; cacheRead?: number; thinking?: number } = { input: 0, output: 0 }
  #totalTokens = 0
  #models: ModelOption[] | null = null
  /** A pending "re-run with approvals" card: id → the turn text it retries. */
  #pendingRetry: { id: string; text: string } | null = null
  /** The user chose "always" on a retry card: every later process runs with --dangerously-skip-permissions. */
  #alwaysSkip = false
  /** One approved re-run: consumed by the next spawn (never leaks into a later ordinary message). */
  #retrySkip = false
  /** `agy models` answered with models: agy is signed in, so a spawned agy will not start a sign-in. */
  #signedIn = false
  /** Serialises spawns (two quick sends must not start two processes). */
  #spawnChain: Promise<unknown> = Promise.resolve()
  /** stop() bumps this. A spawn that is still in its sign-in probe must not start a process afterwards. */
  #life = 0
  #sendChain: Promise<unknown> = Promise.resolve()

  constructor(sessionId: string, deps: AgyStreamDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#status }
  get providerSessionId(): string | undefined { return this.#conversationId === undefined ? undefined : encodeProviderId('agy', this.#conversationId) }
  get running(): boolean { return this.#proc !== null && !this.#proc.dead }

  async start(opts: StartOptions): Promise<void> { await this.#launch(opts, undefined) }

  async resume(opts: ResumeOptions): Promise<void> {
    if (opts.fork === true) {
      const message = 'Antigravity chats cannot be forked from IDX. In agy, use /fork inside the terminal.'
      this.events.emit('failure', { message, code: 'unsupported' })
      throw new Error(message)
    }
    const { backend, id } = decodeAgyId(opts.providerSessionId)
    if (backend !== 'agy') throw new Error('This chat belongs to the gemini CLI, not Antigravity.')
    await this.#launch(opts, id)
  }

  /** Sends are serialised: a second quick send waits for the first turn instead of racing it to a process. */
  send(input: SendInput): Promise<{ messageId: string }> {
    const run = this.#sendChain.then(() => this.#send(input), () => this.#send(input))
    this.#sendChain = run.catch(() => undefined)
    return run
  }

  async #send(input: SendInput): Promise<{ messageId: string }> {
    if (this.#turn) {
      if (input.redirect === true) await this.interrupt()
      await this.#turn?.done
    }
    this.#resolveRetry('cancelled')
    const now = this.#d.now ?? Date.now
    const messageId = this.#id()
    const images = input.imagePaths ?? []
    this.events.emit('message', {
      id: messageId, sessionId: this.sessionId, role: 'user', ts: now(),
      parts: [{ type: 'text', text: input.text }, ...images.map((path) => ({ type: 'image' as const, path }))],
    })
    // agy takes text blocks only; images and files go as @-mentions it can read from disk.
    const text = [input.text, ...images.map((p) => `@${p}`)].join(' ')
    // IDX-547: agy has one text channel, so hidden context (Working rules, shell runs) goes ahead of the message in the same turn.
    await this.#runTurn(input.context ? `${input.context}\n\n${text}` : text)
    return { messageId }
  }

  async interrupt(): Promise<void> {
    const turn = this.#turn
    if (!turn) return
    turn.interrupted = true
    // stream-json has no cancel message (a control_request ends the session with exit 2): stop the process; the next
    // message resumes the same conversation with --conversation.
    this.#kill()
    this.#endTurn(turn, { status: 'CANCELED' })
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    const p = this.#pendingRetry
    if (!p || p.id !== permissionId) return
    this.#pendingRetry = null
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? 'cancelled' : answer.decision })
    if (answer.decision === 'deny') { this.#setStatus('done'); return }
    if (answer.decision === 'always') this.#alwaysSkip = true
    this.#retrySkip = true
    this.#stale = true
    const now = this.#d.now ?? Date.now
    const text = 'You may now run the actions that were skipped for lack of approval. Continue the previous request.'
    this.events.emit('message', { id: this.#id(), sessionId: this.sessionId, role: 'user', ts: now(), parts: [{ type: 'text', text }] })
    void this.#runTurn(text).catch((e: unknown) => {
      this.#retrySkip = false
      const message = errMsg(e)
      this.events.emit('failure', { message, ...(e instanceof AgySignedOutError ? { code: 'not_signed_in' } : {}) })
      this.#setStatus('error', message)
    })
  }

  async setModel(model: string | undefined): Promise<void> {
    if (model === this.#model) return
    // A model slug is a token, never a flag (agy's Go flag parser would take "--x" as the value, but refuse it anyway).
    if (model !== undefined && !/^[A-Za-z0-9][\w.:/@-]*$/.test(model)) {
      this.events.emit('status', { status: this.#status, detail: `Antigravity has no model "${model}"; kept ${this.#model ?? 'its default'}.` })
      return
    }
    if (model !== undefined && this.#models && this.#models.length > 0 && !this.#models.some((m) => m.value === model)) {
      this.events.emit('status', { status: this.#status, detail: `Antigravity has no model "${model}"; kept ${this.#model ?? 'its default'}.` })
      return
    }
    this.#model = model
    this.#stale = true
  }

  async setMode(mode: IdxPermissionMode): Promise<void> {
    if (mode === this.#mode) return
    this.#mode = mode
    this.#stale = true
    const detail = AGY_STREAM_MODE[mode].detail
    if (detail !== undefined) this.events.emit('status', { status: this.#status, detail })
  }

  /** `agy models` (no prompt, no quota, no sign-in flow). Cached per chat. */
  async supportedModels(): Promise<ModelOption[]> {
    if (this.#models) return this.#models
    const run = this.#d.run
    if (!run) return []
    try {
      const r = await run(await this.#d.agyPath(), AGY_CHAT.modelsArgs, AGY_CHAT.probeTimeoutMs, this.#env)
      if (r.code !== 0) return []
      this.#models = parseAgyModels(r.stdout).map((m) => ({ ...m, supportsAutoMode: false }))
      return this.#models
    } catch { return [] }
  }

  /** Slash commands are disabled in stream-json (they end the session); they run in the terminal. */
  async supportedCommands(): Promise<CommandInfo[]> { return [] }

  async stop(): Promise<void> {
    this.#life++
    const turn = this.#turn
    if (turn) { turn.interrupted = true; this.#endTurn(turn, { status: 'CANCELED' }) }
    this.#resolveRetry('cancelled')
    this.#kill()
    this.#setStatus('idle')
  }

  // ---- process ----

  async #launch(opts: StartOptions, conversationId: string | undefined): Promise<void> {
    this.#mode = opts.mode
    if (opts.model !== undefined) this.#model = opts.model
    else this.#model ??= this.#d.profileModelFor?.(this.sessionId)
    this.#cwd = opts.cwd
    if (conversationId !== undefined) this.#conversationId = conversationId
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries({ ...(this.#d.baseEnv ?? {}), ...opts.profileEnv })) if (typeof v === 'string') env[k] = v
    this.#env = env
    const life = this.#life
    if (this.#conversationId !== undefined) this.events.emit('providerSession', { providerSessionId: this.providerSessionId! })
    try {
      await this.#serialSpawn()
    } catch (err) {
      if (life !== this.#life) { this.#kill(); this.#setStatus('idle'); return }
      const message = errMsg(err)
      this.events.emit('failure', { message, ...(err instanceof AgySignedOutError ? { code: 'not_signed_in' } : {}) })
      this.#setStatus('error', message)
      throw err
    }
    if (life !== this.#life) { this.#kill(); this.#setStatus('idle'); return }
    const detail = AGY_STREAM_MODE[this.#mode].detail
    this.events.emit('init', {
      providerSessionId: this.providerSessionId ?? '', model: this.#model ?? '', permissionMode: this.#mode,
      claudeCodeVersion: '', slashCommands: [], terminalSlashCommands: [], capabilities: [],
    })
    this.#setStatus('idle', detail)
  }

  /** Approvals-off is never applied to a plan-mode chat (plan stays read-only). */
  #wantSkip(): boolean { return this.#mode !== 'plan' && (this.#alwaysSkip || this.#retrySkip) }

  #serialSpawn(): Promise<Proc> {
    const next = this.#spawnChain.then(() => this.#spawn(), () => this.#spawn())
    this.#spawnChain = next.catch(() => undefined)
    return next
  }

  /**
   * Before any agy process starts: `agy models` must list models. A signed-out agy says "Please sign in" there
   * WITHOUT starting a sign-in (verified 2026-10-13), whereas a signed-out stream-json agy starts Google's OAuth
   * flow and reads stdin as the code. So a signed-out agy is never spawned; the stderr kill is only a backstop.
   */
  async #ensureSignedIn(file: string): Promise<void> {
    if (this.#signedIn || !this.#d.run) return
    let r: AgyRunResult
    try { r = await this.#d.run(file, AGY_CHAT.modelsArgs, AGY_CHAT.probeTimeoutMs, this.#env) } catch { throw new AgySignedOutError(GEMINI_ERRORS.agy_not_signed_in) }
    const models = r.code === 0 ? parseAgyModels(r.stdout) : []
    if (models.length === 0) throw new AgySignedOutError(GEMINI_ERRORS.agy_not_signed_in)
    this.#signedIn = true
    this.#models = models.map((m) => ({ ...m, supportsAutoMode: false }))
  }

  async #spawn(): Promise<Proc> {
    const life = this.#life
    this.#kill()
    const file = await this.#d.agyPath()
    if (life !== this.#life) throw new Error('stopped')
    await this.#ensureSignedIn(file)
    if (life !== this.#life) throw new Error('stopped')
    const skip = this.#wantSkip()
    // A one-off approval is consumed here: only this process runs with approvals off.
    this.#retrySkip = false
    const args = [
      ...AGY_CHAT.streamArgs,
      ...(this.#conversationId !== undefined ? ['--conversation', this.#conversationId] : []),
      ...(skip ? ['--dangerously-skip-permissions'] : AGY_STREAM_MODE[this.#mode].args),
      ...(this.#model !== undefined ? ['--model', this.#model] : []),
    ]
    const env = { ...this.#env, PATH: [dirname(file), this.#env.PATH].filter((x) => x !== undefined && x !== '').join(':') }
    const p = (this.#d.spawn ?? realAcpSpawn)(file, args, { cwd: this.#cwd, env })
    if (life !== this.#life) { try { p.kill('SIGTERM') } catch { /* already gone */ } throw new Error('stopped') }
    const proc: Proc = { p, stderr: '', ready: false, queue: [], settle: undefined, dead: false, skipPermissions: skip, readers: [] }
    this.#proc = proc
    this.#stale = false
    // agy closing its stdin (EPIPE) ends the chat's process like an exit, never an uncaught error.
    p.stdin.on('error', (e: Error) => { if (!proc.dead) { proc.p.kill('SIGKILL'); this.#onExit(proc, null, null, e.message) } })
    const outRl = createInterface({ input: p.stdout })
    outRl.on('error', () => undefined)
    outRl.on('line', (line) => this.#onLine(proc, line))
    proc.readers.push(outRl)
    p.stdout.on('error', () => undefined)
    if (p.stderr) {
      const errRl = createInterface({ input: p.stderr })
      errRl.on('error', () => undefined)
      errRl.on('line', (line) => this.#onStderr(proc, line))
      proc.readers.push(errRl)
      p.stderr.on('error', () => undefined)
    }
    p.on('error', (e) => this.#onExit(proc, null, null, e.message))
    p.on('exit', (code, signal) => this.#onExit(proc, code, signal))
    proc.settle = setTimeout(() => this.#markReady(proc), this.#d.readySettleMs ?? AGY_CHAT.readySettleMs)
    proc.settle.unref?.()
    return proc
  }

  #markReady(proc: Proc): void {
    if (proc.dead || proc.ready) return
    proc.ready = true
    if (proc.settle) clearTimeout(proc.settle)
    for (const line of proc.queue.splice(0)) proc.p.stdin.write(line)
  }

  #write(proc: Proc, line: string): void {
    if (proc.ready) proc.p.stdin.write(line)
    else proc.queue.push(line)
  }

  #kill(): void {
    const proc = this.#proc
    if (!proc) return
    this.#proc = null
    proc.dead = true
    if (proc.settle) clearTimeout(proc.settle)
    for (const rl of proc.readers) { try { rl.close() } catch { /* already closed */ } }
    proc.readers = []
    try { proc.p.stdin.end() } catch { /* already closed */ }
    // A signalled child keeps exitCode null. Clear on exit, and do not SIGKILL a pid that already died.
    let gone = false
    const t = setTimeout(() => {
      if (gone) return
      const child = proc.p as AcpProcess & { signalCode?: NodeJS.Signals | null }
      if (child.exitCode !== null || child.signalCode != null) return
      child.kill('SIGKILL')
    }, AGY_CHAT.killGraceMs)
    t.unref?.()
    proc.p.on('exit', () => { gone = true; clearTimeout(t) })
    proc.p.kill('SIGTERM')
  }

  async #runTurn(text: string): Promise<void> {
    let proc = this.#proc
    if (!proc || proc.dead || this.#stale || proc.skipPermissions !== this.#wantSkip()) proc = await this.#serialSpawn()
    const now = this.#d.now ?? Date.now
    let finish: () => void = () => undefined
    const done = new Promise<void>((r) => { finish = r })
    const turn: Turn = { startedAt: now(), open: undefined, steps: new Map(), toolCount: 0, changes: [], lastText: '', interrupted: false, quiet: undefined, text, done, finish }
    this.#turn = turn
    this.#setStatus('working')
    this.#armQuiet(turn)
    this.#write(proc, agyUserLine(text))
  }

  // ---- agy → IDX ----

  #onStderr(proc: Proc, line: string): void {
    proc.stderr = `${proc.stderr}${line}\n`.slice(-4000)
    if (AUTH_PROMPT.test(line) && !proc.dead) {
      // Never let a chat start (or receive a code for) a Google sign-in.
      proc.dead = true
      if (this.#proc === proc) this.#proc = null
      if (proc.settle) clearTimeout(proc.settle)
      proc.p.kill('SIGKILL')
      const message = GEMINI_ERRORS.agy_not_signed_in
      const turn = this.#turn
      if (turn) this.#endTurn(turn, { status: 'ERROR' }, { message, code: 'not_signed_in' })
      else { this.events.emit('failure', { message, code: 'not_signed_in' }); this.#setStatus('error', message) }
    }
  }

  #onLine(proc: Proc, line: string): void {
    if (proc !== this.#proc) return
    const ev = parseAgyLine(line)
    if (!ev) return
    this.#markReady(proc)
    this.#onEvent(ev)
  }

  #onEvent(ev: AgyEvent): void {
    if (ev.event === 'other') return
    if (ev.event === 'init' && typeof ev.data.model === 'string' && ev.data.model !== '' && this.#model === undefined) this.#model = ev.data.model
    const cid = (ev.data as { conversation_id?: unknown }).conversation_id
    if (typeof cid === 'string' && cid !== '' && cid !== this.#conversationId && SAFE_ID.test(cid)) {
      this.#conversationId = cid
      this.events.emit('providerSession', { providerSessionId: this.providerSessionId! })
    }
    if (ev.event === 'init') return
    const turn = this.#turn
    if (!turn) return
    if (ev.event === 'result') { this.#endTurn(turn, ev.data); return }
    this.#armQuiet(turn)
    this.#onStep(turn, ev.data)
  }

  #onStep(turn: Turn, s: AgyStepUpdate): void {
    if (s.step_type === 'agent_response' || (s.step_type === undefined && typeof s.text_delta === 'string')) {
      if (typeof s.thinking_delta === 'string' && s.thinking_delta !== '') this.#appendText(turn, 'thinking', s.thinking_delta)
      if (typeof s.text_delta === 'string' && s.text_delta !== '') this.#appendText(turn, 'text', s.text_delta)
      return
    }
    if (s.step_type !== 'tool' && s.tool_info === undefined && s.tool_name === undefined) return
    const idx = s.step_index ?? -1
    let step = turn.steps.get(idx)
    if (!step) step = this.#openTool(turn, idx, s)
    if (s.state !== 'DONE' || step.done) return
    step.done = true
    const out = agyToolOutput(s.tool_info)
    const now = this.#d.now ?? Date.now
    this.events.emit('message', {
      id: `tool:${step.toolUseId}`, sessionId: this.sessionId, role: 'tool', ts: now(),
      parts: [{ type: 'tool_result', id: step.toolUseId, output: out.text || (out.isError ? 'Failed' : 'Done'), isError: out.isError }],
    })
    if (!out.isError && step.path !== undefined && step.before !== undefined) {
      const path = step.path
      const before = step.before
      turn.changes.push(before.then(async (old) => {
        const next = await this.#read(path)
        if (next === null || next === old) return null
        return { path, ...lineDelta(old ?? '', next) }
      }))
    }
  }

  #openTool(turn: Turn, idx: number, s: AgyStepUpdate): Step {
    const { name, input, path } = presentAgyTool(s, this.#cwd)
    const toolUseId = `agy-tool:${this.#id()}`
    const isEdit = EDIT_TOOLS.has(name) && path !== undefined
    // Contract: listeners snapshot the old content synchronously, before agy writes (best effort: agy writes itself,
    // so this relies on the ACTIVE step arriving before the write).
    if (isEdit) this.events.emit('fileWillChange', { path, toolUseId })
    const step: Step = { toolUseId, name, path: isEdit ? path : undefined, before: isEdit ? this.#read(path) : undefined, done: false }
    turn.steps.set(idx, step)
    turn.toolCount += 1
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `agy-msg:${this.#id()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    turn.open = undefined
    turn.lastText = ''
    this.events.emit('message', { ...open, parts: [...open.parts, { type: 'tool_use', id: toolUseId, name, input }], partial: false })
    return step
  }

  #appendText(turn: Turn, kind: 'text' | 'thinking', text: string): void {
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `agy-msg:${this.#id()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    const parts = open.parts.slice()
    const last = parts.at(-1)
    if (kind === 'thinking' && last?.type === 'thinking') text = thoughtSeparator(last.text, text) + text
    if (last && last.type === kind) parts[parts.length - 1] = { type: kind, text: last.text + text }
    else parts.push({ type: kind, text })
    turn.open = { ...open, parts, partial: true }
    if (kind === 'text') turn.lastText = (parts.at(-1) as { text: string }).text
    this.events.emit('delta', { messageId: open.id, kind, text })
  }

  #endTurn(turn: Turn, result: AgyResult, failure?: { message: string; code: string }): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    if (this.#turn !== turn) return
    this.#turn = null
    this.#retrySkip = false
    turn.finish()
    if (turn.open) {
      // A final response that never streamed as deltas still shows.
      this.events.emit('message', { ...turn.open, partial: false })
      turn.open = undefined
    } else if (typeof result.response === 'string' && result.response !== '' && turn.lastText === '' && turn.toolCount === 0) {
      const now = this.#d.now ?? Date.now
      turn.lastText = result.response
      this.events.emit('message', { id: `agy-msg:${this.#id()}`, sessionId: this.sessionId, role: 'assistant', ts: now(), parts: [{ type: 'text', text: result.response }] })
    }
    const now = this.#d.now ?? Date.now
    const durationMs = Math.max(0, now() - turn.startedAt)
    const delta = usageDelta(result.usage, this.#usage)
    if (result.usage) this.#usage = { input: result.usage.input_tokens ?? this.#usage.input, output: (result.usage.output_tokens ?? 0) + (result.usage.thinking_tokens ?? 0), ...(typeof result.usage.cache_read_tokens === 'number' ? { cacheRead: result.usage.cache_read_tokens } : {}), ...(typeof result.usage.thinking_tokens === 'number' ? { thinking: result.usage.thinking_tokens } : {}) }
    const changes = turn.changes
    void Promise.all(changes).then((list) => {
      const parts: Part[] = []
      if (turn.toolCount > 0) parts.push({ type: 'worked', durationMs, toolCount: turn.toolCount })
      const files = aggregateChanges(list.filter((c): c is FileChange => c !== null))
      if (files.length > 0) parts.push({ type: 'files_changed', files })
      if (delta.input > 0 || delta.output > 0) {
        this.#totalTokens += delta.input + delta.output
        // agy reports no cost; 0 = not reported (the chat omits it).
        // IDX-155: the model agy was started with (absent = its own default; the host fills the chat's model).
        parts.push({ type: 'usage', inputTokens: delta.input, outputTokens: delta.output, ...(delta.cacheRead === undefined ? {} : { cacheReadTokens: delta.cacheRead }), ...(delta.reasoning === undefined ? {} : { reasoningTokens: delta.reasoning }), durationMs, costUsd: null, totalCostUsd: null, totalTokens: this.#totalTokens, ...(this.#model ? { model: this.#model } : {}) })
      }
      if (parts.length > 0) this.events.emit('message', { id: `turn:${this.#id()}`, sessionId: this.sessionId, role: 'system', parts, ts: now() })
    })
    if (failure) { this.events.emit('failure', failure); this.#setStatus('error', failure.message); return }
    if (turn.interrupted || result.status === 'CANCELED' || result.status === 'INTERRUPTED') {
      this.events.emit('message', { id: `stopped:${this.#id()}`, sessionId: this.sessionId, role: 'system', ts: now(), parts: [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }] })
      this.#setStatus('idle')
      return
    }
    if (result.status === 'ERROR' || result.status === 'INVALID') {
      const raw = result.error ?? 'Antigravity ended the turn with an error.'
      const cause = /auth/i.test(raw) ? 'not_signed_in' : classifyGeminiError(raw)
      const message = cause === 'not_signed_in' ? `${GEMINI_ERRORS.agy_not_signed_in} (${raw.slice(0, 300)})` : cause ? `${GEMINI_ERRORS[cause]} (${raw.slice(0, 300)})` : raw
      this.events.emit('failure', { message, ...(cause ? { code: cause } : {}) })
      this.#setStatus('error', message)
      return
    }
    const denied = describeDenied(result.denied_actions)
    if (denied.length > 0 && this.#mode !== 'plan') { this.#askRetry(turn, denied); return }
    // IDX-93: a finished reply is done, even one ending with "?"; only the approval card above waits on the user.
    this.#setStatus('done')
  }

  /** The IDX-side approval layer: agy skipped actions it could not ask about; offer to re-run with approvals on. */
  #askRetry(turn: Turn, denied: string[]): void {
    const id = this.#id()
    this.#pendingRetry = { id, text: turn.text }
    this.events.emit('permission', {
      id, sessionId: this.sessionId, tool: 'Antigravity', displayName: 'Antigravity', title: AGY_CHAT.deniedTitle,
      input: { skipped: denied, note: AGY_CHAT.deniedBody }, suggestions: [], toolUseId: `agy-denied:${id}`,
      allowAlways: true, defaultToNo: true, isQuestion: false,
    })
    this.#setStatus('needs_you')
  }

  #resolveRetry(as: 'cancelled'): void {
    const p = this.#pendingRetry
    if (!p) return
    this.#pendingRetry = null
    this.events.emit('permissionResolved', { id: p.id, resolvedAs: as })
  }

  #onExit(proc: Proc, code: number | null, signal: string | null, error?: string): void {
    if (proc.settle) clearTimeout(proc.settle)
    const wasDead = proc.dead
    proc.dead = true
    if (this.#proc === proc) this.#proc = null
    if (wasDead) return // IDX stopped it (Stop, relaunch, or an auth prompt)
    const tail = (error ?? proc.stderr).trim().split('\n').slice(-3).join(' ').slice(0, 300)
    const message = `${GEMINI_ERRORS.agy_exited}${code !== null ? ` (exit ${code})` : signal ? ` (${signal})` : ''}${tail ? `: ${tail}` : ''}`
    const turn = this.#turn
    if (turn) { this.#endTurn(turn, { status: 'ERROR' }, { message, code: 'exited' }); return }
    if (code === 0) return // a clean exit between turns: the next message relaunches with --conversation
    this.events.emit('failure', { message, code: 'exited' })
    this.#setStatus('error', message)
  }

  #armQuiet(turn: Turn): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    turn.quiet = setTimeout(() => {
      if (this.#turn === turn && this.#status === 'working') this.events.emit('status', { status: 'working', detail: AGY_CHAT.quietHint })
    }, this.#d.quietHintMs ?? AGY_CHAT.quietHintMs)
    turn.quiet.unref?.()
  }

  async #read(path: string): Promise<string | null> {
    try { return await (this.#d.readText ?? ((p: string) => readFile(p, 'utf8')))(path) } catch { return null }
  }

  #id(): string { return (this.#d.newId ?? randomUUID)() }

  #setStatus(s: SessionStatus, detail?: string, attention?: 'question'): void {
    this.#status = s
    const att = attention ?? (s === 'needs_you' ? 'permission' : s === 'done' ? 'done' : s === 'error' ? 'error' : undefined)
    this.events.emit('status', { status: s, ...(att ? { attention: att } : {}), ...(detail ? { detail } : {}) })
  }
}

/** agy is not signed in: IDX refuses to start it (it would start Google's sign-in). */
export class AgySignedOutError extends Error {
  constructor(message: string) { super(message); this.name = 'AgySignedOutError' }
}

/** `agy:<id>` → the conversation id (agy ids are checked as safe tokens, not only UUIDs). */
export function decodeAgyId(v: string): { backend: 'agy' | 'gemini'; id: string } {
  const m = /^agy:(.+)$/.exec(v)
  if (m && SAFE_ID.test(m[1]!)) return { backend: 'agy', id: m[1]! }
  return decodeProviderId(v)
}
