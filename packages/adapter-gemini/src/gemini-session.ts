import { EventEmitter } from 'node:events'
import type {
  CommandInfo, DriverEvents, IdxPermissionMode, ModelOption, PermissionAnswer, ResumeOptions, SendInput, SessionDriver,
  SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import { GeminiAcpDriver, type GeminiAcpDeps } from './acp-driver.js'
import { GeminiDriver, type GeminiDriverDeps } from './gemini-driver.js'

/** `acp` = gemini CLI in the chat view (default); `terminal` = the PTY driver (Antigravity `agy`, terminal-only). */
export type GeminiTransport = 'acp' | 'terminal'

export interface GeminiSessionDeps {
  acp: GeminiAcpDeps
  terminal: GeminiDriverDeps
  /** Which transport a launch uses; a resumed `agy:` chat always goes to the terminal. */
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
  #inner: GeminiAcpDriver | GeminiDriver | null = null
  #model: string | undefined
  #modelSet = false

  constructor(sessionId: string, deps: GeminiSessionDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#inner?.status ?? 'idle' }
  get providerSessionId(): string | undefined { return this.#inner?.providerSessionId }
  get transport(): GeminiTransport | undefined { return this.#inner === null ? undefined : this.#inner instanceof GeminiAcpDriver ? 'acp' : 'terminal' }
  /** The PTY id when the terminal transport runs (any window can attach a TerminalView to it). */
  get terminalId(): string | undefined { return this.#inner instanceof GeminiDriver ? this.#inner.terminalId : undefined }

  async start(opts: StartOptions): Promise<void> { await (await this.#pick(opts, undefined)).start(opts) }
  async resume(opts: ResumeOptions): Promise<void> { await (await this.#pick(opts, opts.providerSessionId)).resume(opts) }
  send(input: SendInput): Promise<{ messageId: string }> { return this.#require().send(input) }
  interrupt(): Promise<void> { return this.#require().interrupt() }
  answerPermission(id: string, a: PermissionAnswer): void { this.#inner?.answerPermission(id, a) }
  async setModel(model: string | undefined): Promise<void> { this.#model = model; this.#modelSet = true; await this.#inner?.setModel(model) }
  async setMode(mode: IdxPermissionMode): Promise<void> { await this.#inner?.setMode(mode) }
  async stop(): Promise<void> { await this.#inner?.stop() }
  async supportedModels(): Promise<ModelOption[]> { return this.#inner instanceof GeminiAcpDriver ? this.#inner.supportedModels() : [] }
  async supportedCommands(): Promise<CommandInfo[]> { return this.#inner instanceof GeminiAcpDriver ? this.#inner.supportedCommands() : [] }

  async #pick(opts: StartOptions, providerSessionId: string | undefined): Promise<SessionDriver> {
    const want = providerSessionId?.startsWith('agy:') ? 'terminal' : await this.#d.choose({ profileEnv: opts.profileEnv, providerSessionId })
    const have = this.transport
    if (this.#inner && have === want) return this.#inner
    if (this.#inner) await this.#inner.stop()
    const inner = want === 'acp' ? new GeminiAcpDriver(this.sessionId, this.#d.acp) : new GeminiDriver(this.sessionId, this.#d.terminal)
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
