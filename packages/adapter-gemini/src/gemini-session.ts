import { EventEmitter } from 'node:events'
import type {
  CommandInfo, DriverEvents, IdxPermissionMode, ModelOption, PermissionAnswer, ResumeOptions, SendInput, SessionDriver,
  SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import { GeminiAcpDriver, type GeminiAcpDeps } from './acp-driver.js'
import { AgyStreamDriver, type AgyStreamDeps } from './agy-stream-driver.js'
import { GeminiDriver, type GeminiDriverDeps } from './gemini-driver.js'

/**
 * `acp` = gemini CLI in the chat view (default); `agy-stream` = Antigravity `agy` in the chat view (business sign-in
 * only, IDX-70); `terminal` = the PTY driver (a personal `agy` login, terminal-only).
 */
export type GeminiTransport = 'acp' | 'agy-stream' | 'terminal'

export interface GeminiSessionDeps {
  acp: GeminiAcpDeps
  terminal: GeminiDriverDeps
  /** agy over stream-json; absent = `agy` chats stay in the terminal. */
  agy?: AgyStreamDeps | undefined
  /** Which transport a launch uses. A resumed `agy:` chat is never handed to the gemini CLI (`acp`). */
  choose(o: { profileEnv: Record<string, string>; providerSessionId?: string | undefined }): Promise<GeminiTransport>
}

const EVENTS: Array<keyof DriverEvents> = [
  'message', 'delta', 'permission', 'permissionResolved', 'status', 'providerSession', 'init', 'commands', 'checkpoint',
  'paused', 'failure', 'fileWillChange',
]

/**
 * The host's `gemini` driver: picks ACP (chat view) or the PTY fallback per launch and forwards the chosen
 * driver's events unchanged, so the host sees one SessionDriver per session.
 */
export class GeminiSession implements SessionDriver {
  readonly kind = 'gemini' as const
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  readonly #d: GeminiSessionDeps
  #inner: GeminiAcpDriver | AgyStreamDriver | GeminiDriver | null = null
  #model: string | undefined
  #modelSet = false
  #flight: Promise<void> | null = null

  constructor(sessionId: string, deps: GeminiSessionDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#inner?.status ?? 'idle' }
  get providerSessionId(): string | undefined { return this.#inner?.providerSessionId }
  get transport(): GeminiTransport | undefined {
    return this.#inner === null ? undefined : this.#inner instanceof GeminiAcpDriver ? 'acp' : this.#inner instanceof AgyStreamDriver ? 'agy-stream' : 'terminal'
  }
  /** The PTY id when the terminal transport runs (any window can attach a TerminalView to it). */
  get terminalId(): string | undefined { return this.#inner instanceof GeminiDriver ? this.#inner.terminalId : undefined }

  async start(opts: StartOptions): Promise<void> { return this.#once(() => this.#pick(opts, undefined).then((d) => d.start(opts))) }
  async resume(opts: ResumeOptions): Promise<void> { return this.#once(() => this.#pick(opts, opts.providerSessionId).then((d) => d.resume(opts))) }
  send(input: SendInput): Promise<{ messageId: string }> { return this.#require().send(input) }
  interrupt(): Promise<void> { return this.#require().interrupt() }
  answerPermission(id: string, a: PermissionAnswer): void { this.#inner?.answerPermission(id, a) }
  async setModel(model: string | undefined): Promise<void> { this.#model = model; this.#modelSet = true; await this.#inner?.setModel(model) }
  async setMode(mode: IdxPermissionMode): Promise<void> { await this.#inner?.setMode(mode) }
  async stop(): Promise<void> { await this.#inner?.stop() }
  async supportedModels(): Promise<ModelOption[]> { return this.#inner instanceof GeminiDriver || this.#inner === null ? [] : this.#inner.supportedModels() }
  /** IDX-98: the ACP session's mode ids (none for agy / the terminal). */
  async supportedModes(): Promise<string[]> { return this.#inner instanceof GeminiAcpDriver ? this.#inner.supportedModes() : [] }
  async supportedCommands(): Promise<CommandInfo[]> { return this.#inner instanceof GeminiDriver || this.#inner === null ? [] : this.#inner.supportedCommands() }

  /** Two overlapping launches must not each spawn and then drop the first process. */
  #once(work: () => Promise<void>): Promise<void> {
    if (this.#flight) return this.#flight
    const flight = work().finally(() => { if (this.#flight === flight) this.#flight = null })
    this.#flight = flight
    return flight
  }

  async #pick(opts: StartOptions, providerSessionId: string | undefined): Promise<SessionDriver> {
    let want = await this.#d.choose({ profileEnv: opts.profileEnv, providerSessionId })
    const isAgy = providerSessionId?.startsWith('agy:') === true
    // An `agy:` conversation only reopens in agy: the chat view when allowed for this profile, else the terminal.
    if (isAgy && want !== 'agy-stream') want = 'terminal'
    if (!isAgy && providerSessionId !== undefined && want === 'agy-stream') want = 'acp'
    if (want === 'agy-stream' && this.#d.agy === undefined) want = 'terminal'
    const have = this.transport
    if (this.#inner && have === want) return this.#inner
    if (this.#inner) await this.#inner.stop()
    const inner = want === 'acp' ? new GeminiAcpDriver(this.sessionId, this.#d.acp)
      : want === 'agy-stream' ? new AgyStreamDriver(this.sessionId, this.#d.agy!)
      : new GeminiDriver(this.sessionId, this.#d.terminal)
    for (const name of EVENTS) {
      inner.events.on(name, ((...args: unknown[]) => { (this.events.emit as (n: string, ...a: unknown[]) => boolean)(name, ...args) }) as never)
    }
    if (this.#modelSet) await inner.setModel(this.#model)
    this.#inner = inner
    return inner
  }

  #require(): SessionDriver {
    if (!this.#inner) throw new Error('gemini session is not running')
    return this.#inner
  }
}
