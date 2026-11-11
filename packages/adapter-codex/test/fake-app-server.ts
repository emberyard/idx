import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import type { AcpProcess, AcpSpawn } from '@idx/acp'

/**
 * A fake `codex app-server` for the driver tests: an in-process JSONL peer. It speaks the shapes of the generated schema of rust-v0.167.1
 * (codex-rs/app-server-protocol/schema/typescript, trimmed copy in fixtures/schema-0.167.1/) and the examples of the app-server docs
 * (learn.chatgpt.com/docs/app-server): no `jsonrpc` header, `initialize` then `initialized`, `thread/start`, `turn/start` answered with a Turn,
 * then `item/*` notifications and `turn/completed`; approvals are server requests answered by the client.
 * It records every frame the client sends so a test can assert what IDX asked for.
 */
export interface Frame { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown }

export interface FakeOptions {
  /** What `thread/start` and friends report back (default: exactly what was asked for). */
  report?: { sandbox?: unknown; approvalPolicy?: unknown; approvalsReviewer?: unknown }
  userAgent?: string
  models?: unknown[]
  /** `account/rateLimits/read` result; undefined = an error answer (not signed in with a plan). */
  rateLimits?: unknown
  /** The thread id `thread/start` answers. */
  threadId?: string
  /** Answers per method, replacing the default. A function may throw `{ code, message }` to answer an error. */
  override?: Record<string, (params: Record<string, unknown>) => unknown>
}

export const MODEL = (id: string, o: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, model: id, upgrade: null, upgradeInfo: null, availabilityNux: null, displayName: id.toUpperCase(), description: `${id} (fake)`, modelSpecialty: null, hidden: false,
  supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Fast' }, { reasoningEffort: 'high', description: 'Deep' }], defaultReasoningEffort: 'low',
  inputModalities: ['text'], supportsPersonality: false, multiAgentVersion: null, additionalSpeedTiers: [], serviceTiers: [], defaultServiceTier: null, availableAccessPrograms: null,
  isDefault: false, ...o,
})

export class FakeAppServer {
  readonly received: Frame[] = []
  readonly stderr = new PassThrough()
  readonly stdout = new PassThrough()
  spawned = 0
  exited = false
  killed: string[] = []
  readonly #emitter = new EventEmitter()
  readonly #o: FakeOptions
  #serverId = 0
  readonly #awaiting = new Map<number | string, (f: Frame) => void>()
  readonly #wait: Array<{ test: (f: Frame) => boolean; resolve: (f: Frame) => void }> = []
  /** Called for each `turn/start`; the test scripts the notifications that follow. */
  onTurn: ((turnId: string, params: Record<string, unknown>) => void | Promise<void>) | undefined
  #turns = 0
  #thread = ''

  constructor(o: FakeOptions = {}) { this.#o = o }

  readonly spawn: AcpSpawn = () => {
    this.spawned++
    const stdin = new Writable({ write: (chunk: Buffer, _enc, cb) => { for (const line of String(chunk).split('\n')) if (line.trim() !== '') this.#onClient(JSON.parse(line) as Frame); cb() } })
    const proc: AcpProcess = {
      stdin, stdout: this.stdout, stderr: this.stderr,
      kill: (sig) => { this.killed.push(String(sig ?? 'SIGTERM')); this.exit(); return true },
      on: ((ev: string, cb: (...a: unknown[]) => void) => { this.#emitter.on(ev, cb); return proc }) as AcpProcess['on'],
      get exitCode() { return null },
    }
    return proc
  }

  /** The process ends (a crash when the test calls it, a kill otherwise). */
  exit(code: number | null = 0): void {
    if (this.exited) return
    this.exited = true
    this.stdout.end()
    setImmediate(() => this.#emitter.emit('exit', code, null))
  }

  /** Raw bytes on stdout (a malformed line, a log line). */
  raw(line: string): void { this.stdout.write(`${line}\n`) }
  notify(method: string, params: Record<string, unknown>): void { this.raw(JSON.stringify({ method, params })) }

  /** A server request to the client (an approval). Resolves with the client's answer frame. */
  request(method: string, params: Record<string, unknown>): Promise<Frame> {
    const id = `srv-${++this.#serverId}`
    return new Promise((resolve) => { this.#awaiting.set(id, resolve); this.raw(JSON.stringify({ id, method, params })) })
  }

  /** The first client frame that satisfies `test`, waiting for it when it has not come yet. */
  until(test: (f: Frame) => boolean, ms = 4000): Promise<Frame> {
    const have = this.received.find(test)
    if (have) return Promise.resolve(have)
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timed out waiting for a client frame (saw: ${this.received.map((f) => f.method ?? `#${String(f.id)}`).join(', ')})`)), ms)
      this.#wait.push({ test, resolve: (f) => { clearTimeout(t); resolve(f) } })
    })
  }
  sent(method: string): Frame[] { return this.received.filter((f) => f.method === method) }
  /** Every result the client answered to a server request, in order. */
  answers(): Frame[] { return this.received.filter((f) => f.method === undefined && f.id !== undefined && String(f.id).startsWith('srv-')) }

  #reply(id: number | string | undefined, result: unknown): void { if (id !== undefined) this.raw(JSON.stringify({ id, result })) }
  #fail(id: number | string | undefined, code: number, message: string): void { if (id !== undefined) this.raw(JSON.stringify({ id, error: { code, message } })) }

  #onClient(f: Frame): void {
    this.received.push(f)
    for (const w of [...this.#wait]) if (w.test(f)) { this.#wait.splice(this.#wait.indexOf(w), 1); w.resolve(f) }
    if (f.method === undefined && f.id !== undefined) { this.#awaiting.get(f.id)?.(f); this.#awaiting.delete(f.id); return }
    if (f.method === undefined || f.id === undefined) return // `initialized` and other notifications
    const p = f.params ?? {}
    const over = this.#o.override?.[f.method]
    if (over) {
      try { this.#reply(f.id, over(p)) } catch (e) { const x = e as { code?: number; message?: string }; this.#fail(f.id, x.code ?? -32603, x.message ?? 'error') }
      return
    }
    switch (f.method) {
      case 'initialize': this.#reply(f.id, { userAgent: this.#o.userAgent ?? 'idx_fake/0.167.1 (Mac OS; arm64)', codexHome: '/tmp/fake-codex-home', platformFamily: 'unix', platformOs: 'macos' }); return
      case 'model/list': this.#reply(f.id, { data: this.#o.models ?? [MODEL('fake-model', { isDefault: true })], nextCursor: null }); return
      case 'account/rateLimits/read':
        if (this.#o.rateLimits === undefined) this.#fail(f.id, -32603, 'not signed in with a plan')
        else this.#reply(f.id, this.#o.rateLimits)
        return
      case 'thread/start': case 'thread/resume': case 'thread/fork': {
        this.#thread = f.method === 'thread/resume' ? String(p.threadId) : this.#o.threadId ?? '0198d6a1-0000-7000-8000-000000000001'
        const r = this.#o.report ?? {}
        const sandbox = r.sandbox ?? (p.sandbox === 'read-only' ? { type: 'readOnly', networkAccess: false } : { type: String(p.sandbox) })
        this.#reply(f.id, {
          thread: { id: this.#thread, sessionId: this.#thread, forkedFromId: f.method === 'thread/fork' ? String(p.threadId) : null, preview: '', ephemeral: false, modelProvider: 'openai', model: p.model ?? 'fake-model', status: { type: 'idle' }, cwd: p.cwd, turns: [] },
          model: p.model ?? 'fake-model', modelProvider: 'openai', serviceTier: null, disabledPluginIds: [], cwd: p.cwd, instructionSources: [],
          approvalPolicy: r.approvalPolicy ?? p.approvalPolicy, approvalsReviewer: r.approvalsReviewer ?? p.approvalsReviewer, sandbox, reasoningEffort: null,
        })
        return
      }
      case 'turn/start': {
        const turnId = `turn-${++this.#turns}`
        this.#reply(f.id, { turn: { id: turnId, rootTurnId: turnId, items: [], itemsView: 'full', status: 'inProgress', error: null, startedAt: 1, completedAt: null, durationMs: null } })
        void Promise.resolve(this.onTurn?.(turnId, p))
        return
      }
      case 'turn/steer': this.#reply(f.id, { turnId: String(p.expectedTurnId) }); return
      case 'turn/interrupt': this.#reply(f.id, {}); return
      default: this.#fail(f.id, -32601, `fake app-server: no handler for ${f.method}`)
    }
  }

  // ---- shapes a test scripts (ThreadItem.ts, TurnCompletedNotification.ts, ...) ----
  get thread(): string { return this.#thread }
  turnStarted(turnId: string): void { this.notify('turn/started', { threadId: this.#thread, turn: this.#turn(turnId, 'inProgress') }) }
  turnCompleted(turnId: string, status: 'completed' | 'interrupted' | 'failed' = 'completed', error?: { message: string; codexErrorInfo: unknown }): void {
    this.notify('turn/completed', { threadId: this.#thread, turn: { ...this.#turn(turnId, status), error: error ? { message: error.message, codexErrorInfo: error.codexErrorInfo, additionalDetails: null, misalignment: null } : null } })
  }
  #turn(id: string, status: string): Record<string, unknown> { return { id, rootTurnId: id, items: [], itemsView: 'full', status, error: null, startedAt: 1, completedAt: status === 'inProgress' ? null : 2, durationMs: null } }
  itemStarted(turnId: string, item: Record<string, unknown>): void { this.notify('item/started', { item, threadId: this.#thread, turnId, startedAtMs: 1 }) }
  itemCompleted(turnId: string, item: Record<string, unknown>): void { this.notify('item/completed', { item, threadId: this.#thread, turnId, completedAtMs: 2 }) }
  agentDelta(turnId: string, itemId: string, delta: string): void { this.notify('item/agentMessage/delta', { threadId: this.#thread, turnId, itemId, delta }) }
  tokenUsage(turnId: string, total: Partial<Record<string, number>>, last: Partial<Record<string, number>>, window: number | null = 258_000): void {
    const b = (x: Partial<Record<string, number>>) => ({ totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, ...x })
    this.notify('thread/tokenUsage/updated', { threadId: this.#thread, turnId, tokenUsage: { total: b(total), last: b(last), modelContextWindow: window } })
  }

  commandItem(id: string, command: string, status = 'inProgress', extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { type: 'commandExecution', id, pluginId: null, scriptPath: null, command, cwd: '/proj', processId: null, source: 'agent', status, commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null, ...extra }
  }
  fileItem(id: string, changes: Array<{ path: string; kind: 'add' | 'delete' | 'update'; diff: string }>, status = 'inProgress'): Record<string, unknown> {
    return { type: 'fileChange', id, status, changes: changes.map((c) => ({ path: c.path, kind: c.kind === 'update' ? { type: 'update', move_path: null } : { type: c.kind }, diff: c.diff })) }
  }
  agentItem(id: string, text: string): Record<string, unknown> { return { type: 'agentMessage', id, text, phase: null, memoryCitation: null, delivery: null, questions: null } }
  commandApproval(itemId: string, command: string, extra: Record<string, unknown> = {}): Promise<Frame> {
    return this.request('item/commandExecution/requestApproval', { kind: 'command', threadId: this.#thread, turnId: 'turn-1', itemId, startedAtMs: 1, environmentId: null, command, cwd: '/proj', reason: null, ...extra })
  }
  fileApproval(itemId: string, extra: Record<string, unknown> = {}): Promise<Frame> {
    return this.request('item/fileChange/requestApproval', { threadId: this.#thread, turnId: 'turn-1', itemId, startedAtMs: 1, reason: null, ...extra })
  }
}
