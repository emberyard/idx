import { createInterface, type Interface } from 'node:readline'
import type { AcpProcess } from '@idx/acp'
import { isObject } from './codex-guards.js'
import type { JsonObject, RpcId } from './codex-types.js'

/** A JSON-RPC error answered by Codex (code + message as sent). */
export class CodexRequestError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message)
    this.name = 'CodexRequestError'
  }
}
/** The process went away (or never answered) while a request was pending. */
export class CodexClosedError extends Error {
  constructor(message: string, readonly timedOut = false) {
    super(message)
    this.name = 'CodexClosedError'
  }
}

export interface CodexHandlers {
  /** Codex -> IDX request (an approval). The resolved value is the `result`; a throw is answered as an error. */
  request(id: RpcId, method: string, params: JsonObject): Promise<unknown>
  notification(method: string, params: JsonObject): void
  /** A line that is not a protocol frame: not JSON, or JSON that is neither request, response nor notification. Never dropped quietly. */
  malformed(line: string, why: string): void
  exit(info: { code: number | null; signal: string | null; stderr: string }): void
}

const STDERR_KEEP = 4000

/**
 * Newline-delimited JSON-RPC over a child's stdio, the way `codex app-server` speaks it: no `jsonrpc` header in either direction (IDX
 * accepts one if it is there), numeric request ids from IDX, any id from Codex. Never throws from a stream callback.
 */
export class CodexConnection {
  readonly #proc: AcpProcess
  readonly #h: CodexHandlers
  readonly #label: string
  #nextId = 0
  readonly #pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> | undefined }>()
  #stderr = ''
  #frames = 0
  #closed = false
  #exited!: () => void
  readonly exited: Promise<void> = new Promise((r) => { this.#exited = r })
  readonly #rl: Interface

  constructor(proc: AcpProcess, handlers: CodexHandlers, label = 'codex app-server') {
    this.#proc = proc
    this.#h = handlers
    this.#label = label
    this.#rl = createInterface({ input: proc.stdout })
    this.#rl.on('line', (line) => this.#onLine(line))
    // readline re-emits stdout errors, and stderr has no listener of its own. Either one crashes the host if nobody handles it.
    this.#rl.on('error', () => undefined)
    proc.stdout.on('error', () => undefined)
    proc.stderr?.on('data', (d: Buffer | string) => { this.#stderr = (this.#stderr + String(d)).slice(-STDERR_KEEP) })
    proc.stderr?.on('error', () => undefined)
    proc.stdin.on('error', () => undefined) // EPIPE after the process exits; the exit handler reports it
    proc.on('error', (err) => { try { this.#close(err.message, null, null) } finally { this.#exited() } })
    proc.on('exit', (code, signal) => { try { this.#close(undefined, code, signal) } finally { this.#exited() } })
  }

  get closed(): boolean { return this.#closed }
  get stderrTail(): string { return this.#stderr }
  get framesSeen(): number { return this.#frames }

  request<T>(method: string, params: JsonObject, timeoutMs?: number): Promise<T> {
    if (this.#closed) return Promise.reject(new CodexClosedError(`${this.#label} is not running (${method})`))
    const id = ++this.#nextId
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
        this.#pending.delete(id)
        reject(new CodexClosedError(`${this.#label} did not answer ${method} within ${timeoutMs} ms`, true))
      }, timeoutMs)
      this.#pending.set(id, { resolve: (v) => resolve(v as T), reject, timer })
      if (!this.#write({ id, method, params })) {
        this.#pending.delete(id)
        if (timer) clearTimeout(timer)
        reject(new CodexClosedError(`${this.#label} could not send ${method}`))
      }
    })
  }

  notify(method: string, params?: JsonObject): void {
    if (!this.#closed) this.#write(params === undefined ? { method } : { method, params })
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    try { this.#proc.kill(signal) } catch { /* already gone */ }
  }

  /** False when the write threw (the pipe is already dead). A full buffer returns false from write() and is not a failure. */
  #write(msg: JsonObject): boolean {
    try { this.#proc.stdin.write(`${JSON.stringify(msg)}\n`); return true } catch { return false }
  }

  #onLine(line: string): void {
    const trimmed = line.trim()
    if (trimmed === '') return
    let m: unknown
    try { m = JSON.parse(trimmed) } catch { this.#safe(() => this.#h.malformed(trimmed, 'not JSON')); return }
    if (!isObject(m)) { this.#safe(() => this.#h.malformed(trimmed, 'not a JSON object')); return }
    this.#frames++
    const id = m.id
    const method = typeof m.method === 'string' ? m.method : undefined
    const hasId = typeof id === 'number' || typeof id === 'string'
    if (method !== undefined && hasId) { void this.#answer(id, method, isObject(m.params) ? m.params : {}); return }
    if (method !== undefined) {
      if (m.params !== undefined && !isObject(m.params)) { this.#safe(() => this.#h.malformed(trimmed, `${method}: params is not an object`)); return }
      this.#safe(() => this.#h.notification(method, isObject(m.params) ? m.params : {}))
      return
    }
    if (typeof id !== 'number' || (m.result === undefined && m.error === undefined)) { this.#safe(() => this.#h.malformed(trimmed, 'neither a request, a response nor a notification')); return }
    const p = this.#pending.get(id)
    if (!p) return
    this.#pending.delete(id)
    if (p.timer) clearTimeout(p.timer)
    const err = m.error
    if (err !== undefined && err !== null) {
      const e = isObject(err) ? err : {}
      p.reject(new CodexRequestError(typeof e.code === 'number' ? e.code : -32603, typeof e.message === 'string' ? e.message : 'Codex error', e.data))
    } else p.resolve(m.result ?? null)
  }

  #safe(f: () => void): void {
    try { f() } catch { /* a bad message never kills the stream; the driver reports it through its own path */ }
  }

  async #answer(id: RpcId, method: string, params: JsonObject): Promise<void> {
    try {
      const result = await this.#h.request(id, method, params)
      this.#write({ id, result: result ?? null })
    } catch (e) {
      const code = e instanceof CodexRequestError ? e.code : -32603
      this.#write({ id, error: { code, message: e instanceof Error ? e.message : String(e) } })
    }
  }

  #close(error: string | undefined, code: number | null, signal: NodeJS.Signals | null): void {
    if (this.#closed) return
    this.#closed = true
    try { this.#rl.close() } catch { /* already closed */ }
    const why = error ?? `${this.#label} exited (${signal ?? `code ${code ?? 'none'}`})`
    for (const p of this.#pending.values()) { if (p.timer) clearTimeout(p.timer); p.reject(new CodexClosedError(why)) }
    this.#pending.clear()
    try { this.#h.exit({ code, signal: error ?? signal, stderr: this.#stderr }) } catch { /* a listener must not skip the exit or escape the process event */ }
  }
}
