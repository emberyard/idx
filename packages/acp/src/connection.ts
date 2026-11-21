import { spawnGroup } from '@idx/protocol/proc'
import { createInterface, type Interface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'

/** The bits of a child process the connection needs; a test passes a fake wired to a recorded exchange. */
export interface AcpProcess {
  stdin: Writable
  stdout: Readable
  stderr: Readable | null
  kill(signal?: NodeJS.Signals): boolean
  on(ev: 'exit', cb: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  on(ev: 'error', cb: (err: Error) => void): unknown
  readonly exitCode: number | null
}
export type AcpSpawn = (file: string, args: readonly string[], o: { cwd: string; env: Record<string, string> }) => AcpProcess

/**
 * IDX-158: its own process group (an agent may relaunch itself or spawn helpers), so `kill`
 * reaches the whole tree and the host can reap it after a crash.
 */
export const realAcpSpawn: AcpSpawn = (file, args, o) =>
  spawnGroup(file, [...args], { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as AcpProcess

/** A JSON-RPC error answered by the agent (code + message as sent). */
export class AcpRequestError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message)
    this.name = 'AcpRequestError'
  }
}
/** The agent process went away (or never answered) while a request was pending. */
export class AcpClosedError extends Error {
  /** IDX-551: true when a request ran out of time (the agent is alive but silent), false when the process went away. */
  constructor(message: string, readonly timedOut = false) {
    super(message)
    this.name = 'AcpClosedError'
  }
}

type Json = Record<string, unknown>
export interface AcpHandlers {
  /** Agent → client requests (session/request_permission, fs/write_text_file…). Throw AcpRequestError to answer an error. */
  request(method: string, params: Json): Promise<unknown>
  notification(method: string, params: Json): void
  exit(info: { code: number | null; signal: string | null; stderr: string }): void
}

const STDERR_KEEP = 4000

/**
 * Newline-delimited JSON-RPC 2.0 over a child's stdio (the ACP stdio transport). Requests get numeric ids;
 * agent requests are answered with whatever the handler resolves. Never throws from stream callbacks.
 */
export class AcpConnection {
  readonly #proc: AcpProcess
  readonly #h: AcpHandlers
  /** Names the agent in errors, e.g. `cursor-agent acp`. */
  readonly #label: string
  #nextId = 0
  readonly #pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> | undefined }>()
  #stderr = ''
  /** IDX-551: frames seen on stdout, and the lines that were not frames (oldest first, capped). */
  #frames = 0
  readonly #junk: string[] = []
  #closed = false
  #exited!: () => void
  /** IDX-157: resolves once the agent process has exited (or failed to start). */
  readonly exited: Promise<void> = new Promise((r) => { this.#exited = r })
  readonly #rl: Interface

  constructor(proc: AcpProcess, handlers: AcpHandlers, label = 'ACP agent') {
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
    proc.stdin.on('error', () => undefined) // EPIPE after the agent exits; the exit handler reports it
    proc.on('error', (err) => { try { this.#close(err.message, null, null) } finally { this.#exited() } })
    proc.on('exit', (code, signal) => { try { this.#close(undefined, code, signal) } finally { this.#exited() } })
  }

  get closed(): boolean { return this.#closed }
  get stderrTail(): string { return this.#stderr }
  /** IDX-551: how many protocol frames the agent has sent. 0 after a start = it never spoke ACP. */
  get framesSeen(): number { return this.#frames }
  /** IDX-551: stdout lines that were not protocol frames. */
  get junkLines(): readonly string[] { return this.#junk }

  request<T>(method: string, params: Json, timeoutMs?: number): Promise<T> {
    if (this.#closed) return Promise.reject(new AcpClosedError(`${this.#label} is not running (${method})`))
    const id = ++this.#nextId
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
        this.#pending.delete(id)
        reject(new AcpClosedError(`${this.#label} did not answer ${method} within ${timeoutMs} ms`, true))
      }, timeoutMs)
      this.#pending.set(id, { resolve: (v) => resolve(v as T), reject, timer })
      if (!this.#write({ jsonrpc: '2.0', id, method, params })) {
        this.#pending.delete(id)
        if (timer) clearTimeout(timer)
        reject(new AcpClosedError(`${this.#label} could not send ${method}`))
      }
    })
  }

  notify(method: string, params: Json): void {
    if (!this.#closed) this.#write({ jsonrpc: '2.0', method, params })
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    try { this.#proc.kill(signal) } catch { /* already gone */ }
  }

  /** False when the write threw (the pipe is already dead). A full buffer returns false from write() and is not a failure. */
  #write(msg: Json): boolean {
    try { this.#proc.stdin.write(`${JSON.stringify(msg)}\n`); return true } catch { return false }
  }

  #noteJunk(line: string): void {
    this.#junk.push(line.slice(0, 300))
    if (this.#junk.length > 12) this.#junk.shift()
  }

  #onLine(line: string): void {
    const trimmed = line.trim()
    if (trimmed === '') return
    if (!trimmed.startsWith('{')) { this.#noteJunk(trimmed); return } // stray log output; the CLI keeps stdout for protocol frames
    let m: Json
    try { m = JSON.parse(trimmed) as Json } catch { this.#noteJunk(trimmed); return }
    // A log line that happens to be JSON is not a frame. Only JSON-RPC 2.0 counts (and is handled).
    if (m.jsonrpc !== '2.0') { this.#noteJunk(trimmed); return }
    this.#frames++
    const id = m.id
    const method = typeof m.method === 'string' ? m.method : undefined
    if (method !== undefined && (typeof id === 'number' || typeof id === 'string')) { void this.#answer(id, method, (m.params ?? {}) as Json); return }
    if (method !== undefined) {
      try { this.#h.notification(method, (m.params ?? {}) as Json) } catch { /* a bad update never kills the stream */ }
      return
    }
    if (typeof id !== 'number') return
    const p = this.#pending.get(id)
    if (!p) return
    this.#pending.delete(id)
    if (p.timer) clearTimeout(p.timer)
    const err = m.error as { code?: unknown; message?: unknown; data?: unknown } | undefined
    if (err) {
      // gemini 0.63 sends generic messages ("Internal error") with the real reason in `data.details`.
      const base = typeof err.message === 'string' ? err.message : 'ACP error'
      const details = (err.data as { details?: unknown } | undefined)?.details
      const message = typeof details === 'string' && details !== '' && !base.includes(details) ? `${base}: ${details}` : base
      p.reject(new AcpRequestError(typeof err.code === 'number' ? err.code : -32603, message, err.data))
    }
    else p.resolve(m.result ?? null)
  }

  async #answer(id: number | string, method: string, params: Json): Promise<void> {
    try {
      const result = await this.#h.request(method, params)
      this.#write({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (e) {
      const code = e instanceof AcpRequestError ? e.code : -32603
      this.#write({ jsonrpc: '2.0', id, error: { code, message: e instanceof Error ? e.message : String(e) } })
    }
  }

  #close(error: string | undefined, code: number | null, signal: NodeJS.Signals | null): void {
    if (this.#closed) return
    this.#closed = true
    try { this.#rl.close() } catch { /* already closed */ }
    const why = error ?? `${this.#label} exited (${signal ?? `code ${code ?? 'none'}`})`
    for (const p of this.#pending.values()) { if (p.timer) clearTimeout(p.timer); p.reject(new AcpClosedError(why)) }
    this.#pending.clear()
    try { this.#h.exit({ code, signal: error ?? signal, stderr: this.#stderr }) } catch { /* a listener must not skip the exit or escape the process event */ }
  }
}
