import { GEMINI_CLI } from '@idx/protocol/config'
import { EventEmitter } from 'node:events'
import type {
  CommandInfo, DriverEvents, EffortId, IdxPermissionMode, ModelOption, PermissionAnswer, ResumeOptions, SendInput, SessionDriver,
  SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import { GeminiAcpDriver, type GeminiAcpDeps } from './acp-driver.js'
import { AcpHarnessDriver } from '@idx/acp'
import { createAgyAcpDriver } from './agy-acp.js'
import type { AgyDeps } from './agy-acp.js'
import { GeminiDriver, type GeminiDriverDeps } from './gemini-driver.js'

/**
 * `acp` = gemini CLI in the chat view; `agy-stream` = Antigravity over ACP (`agy acp`, IDX-1230);
 * `terminal` = the PTY, only when the chat view is turned off for that account.
 */
export type GeminiTransport = 'acp' | 'agy-stream' | 'terminal'

export interface GeminiSessionDeps {
  acp: GeminiAcpDeps
  terminal: GeminiDriverDeps
  /** agy over ACP (`agy acp`); absent = `agy` chats stay in the terminal. */
  agy?: AgyDeps | undefined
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
  #inner: GeminiAcpDriver | AcpHarnessDriver | GeminiDriver | null = null
  #model: string | undefined
  #modelSet = false
  /** IDX-1366: the start or resume in progress; the next one waits for it (two at once each spawned gemini and dropped the first). */
  #launching: Promise<void> = Promise.resolve()

  constructor(sessionId: string, deps: GeminiSessionDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#inner?.status ?? 'idle' }
  /** Working rules, memory, `!` output and project context go to whichever driver runs; the terminal takes none. */
  get acceptsContext(): boolean { return (this.#inner as SessionDriver | null)?.acceptsContext === true }
  get running(): boolean | undefined { return (this.#inner as SessionDriver | null)?.running }
  get providerSessionId(): string | undefined { return this.#inner?.providerSessionId }
  get transport(): GeminiTransport | undefined {
    if (this.#inner === null) return undefined
    if (this.#inner instanceof GeminiAcpDriver) return 'acp'
    if (this.#inner instanceof GeminiDriver) return 'terminal'
    return 'agy-stream'
  }
  /** The PTY id when the terminal transport runs (any window can attach a TerminalView to it). */
  get terminalId(): string | undefined { return this.#inner instanceof GeminiDriver ? this.#inner.terminalId : undefined }

  /** IDX-1411: the host's ship-hold check, kept here because the inner driver is made later (#pick); every inner ACP driver (Gemini, agy) gets it. The terminal driver asks nothing of IDX. */
  #shipHold: ((tool: string, input: unknown) => string | null) | undefined
  setShipHold(check: (tool: string, input: unknown) => string | null): void {
    this.#shipHold = check
    this.#giveShipHold(this.#inner)
  }
  #giveShipHold(inner: unknown): void {
    const d = inner as { setShipHold?: (c: (tool: string, input: unknown) => string | null) => void } | null
    if (this.#shipHold && d?.setShipHold) d.setShipHold(this.#shipHold)
  }

  async start(opts: StartOptions): Promise<void> { return this.#oneAtATime(async () => { await (await this.#pick(opts, undefined)).start(opts) }) }
  async resume(opts: ResumeOptions): Promise<void> { return this.#oneAtATime(async () => { await (await this.#pick(opts, opts.providerSessionId)).resume(opts) }) }
  send(input: SendInput): Promise<{ messageId: string }> { return this.#require().send(input) }
  interrupt(opts?: { redirect?: boolean }): Promise<void> { return this.#require().interrupt(opts) }
  answerPermission(id: string, a: PermissionAnswer): void { this.#inner?.answerPermission(id, a) }
  async setModel(model: string | undefined): Promise<void> { this.#model = model; this.#modelSet = true; await this.#inner?.setModel(model) }
  async setMode(mode: IdxPermissionMode): Promise<void> { await this.#inner?.setMode(mode) }
  async stop(): Promise<void> { await this.#inner?.stop() }
  async supportedModels(): Promise<ModelOption[]> { return this.#inner instanceof GeminiDriver || this.#inner === null ? [] : this.#inner.supportedModels() }
  /** IDX-98: the ACP session's mode ids (none for agy / the terminal). */
  async supportedModes(): Promise<string[]> {
    const inner = this.#inner
    if (!inner || inner instanceof GeminiDriver) return []
    return inner.supportedModes()
  }
  async supportedCommands(): Promise<CommandInfo[]> { return this.#inner instanceof GeminiDriver || this.#inner === null ? [] : this.#inner.supportedCommands() }
  async setChatOptions(o: { effort?: EffortId | null | undefined }): Promise<void> {
    const inner = this.#inner as { setChatOptions?: (x: typeof o) => Promise<void> } | null
    if (inner?.setChatOptions) await inner.setChatOptions(o)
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
      : want === 'agy-stream' ? createAgyAcpDriver(this.sessionId, this.#d.agy!)
      : new GeminiDriver(this.sessionId, this.#d.terminal)
    for (const name of EVENTS) {
      inner.events.on(name, ((...args: unknown[]) => { (this.events.emit as (n: string, ...a: unknown[]) => boolean)(name, ...args) }) as never)
    }
    this.#giveShipHold(inner)
    if (this.#modelSet) await inner.setModel(this.#model)
    else if (want === 'agy-stream' && opts.model === undefined) await inner.setModel(this.#d.acp.profileModelFor?.(this.sessionId)) // the account's saved model
    this.#inner = inner
    return inner
  }

  /** One launch at a time: the second runs after the first settles, and finds the live process (the driver's own "already running" path). */
  #oneAtATime(work: () => Promise<void>): Promise<void> {
    // Review P-8: the wait is capped, so a start that hangs before its own timeout (a stuck `choose()`) cannot block every later one.
    // Twice the start timeout: at exactly one timeout the next start raced the first one's own timeout, joined the dying process
    // and reported success with no process left (measured in gemini-session-lock.test.ts).
    const limit = 2 * (this.#d.acp.handshakeTimeoutMs ?? GEMINI_CLI.handshakeTimeoutMs)
    let timer: ReturnType<typeof setTimeout> | undefined
    const capped = Promise.race([this.#launching, new Promise<void>((r) => { timer = setTimeout(r, limit); timer.unref?.() })])
      .finally(() => { if (timer) clearTimeout(timer) })
    const run = capped.then(work, work)
    this.#launching = run.catch(() => undefined)
    return run
  }

  #require(): SessionDriver {
    if (!this.#inner) throw new Error('gemini session is not running')
    return this.#inner
  }
}
