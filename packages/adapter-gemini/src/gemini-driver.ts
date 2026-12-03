import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ANTIGRAVITY, GEMINI, TERMINAL } from '@idx/protocol'
import { bundleItems } from '@idx/protocol/send-bundle'
import type {
  AttentionKind, DriverEvents, IdxPermissionMode, PermissionAnswer, ResumeOptions, SendInput,
  SessionDriver, SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import type { TerminalHandle } from '@idx/salvage-pty'
import { backendById, decodeProviderId, encodeProviderId, modeFallbackDetail, type GeminiBackend, type GeminiBackendId } from './backends.js'
import { GeminiBackendUnavailableError, loginShellWhich, resolveGeminiBackend, type Which } from './resolve-backend.js'
import { readLastConversations, watchAgyConversation } from './agy-session.js'
import { GeminiStatusTracker, PassiveStatusTracker } from './status.js'

/** Structurally a TerminalOpenParams with a `command` launch; the host's TerminalService satisfies TerminalOpener. */
export interface GeminiTerminalRequest {
  terminalId: string
  projectId: string
  cwd: string
  cols: number
  rows: number
  launch: { type: 'command'; file: string; args: string[] }
}
export interface TerminalOpener {
  openHandle(req: GeminiTerminalRequest, o: { env: Record<string, string>; envUnset?: readonly string[] | undefined }): Promise<TerminalHandle>
}

export interface GeminiDriverDeps {
  terminals: TerminalOpener
  which?: Which | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  home?: string | undefined
  idleMs?: number | undefined
  tickMs?: number | undefined
  agyPoll?: { intervalMs: number; maxAttempts: number } | undefined
  /** The contract's DriverFactory only passes a sessionId; the host may map it to the owning project. */
  projectIdFor?: ((sessionId: string) => string) | undefined
  /** The session profile's model alias (host profile store); used when neither StartOptions nor setModel chose one. */
  profileModelFor?: ((sessionId: string) => string | undefined) | undefined
}

export interface GeminiSessionDriver extends SessionDriver {
  readonly kind: 'gemini'
  /** Deterministic PTY id (GEMINI.terminalIdPrefix + sessionId): any window attaches a TerminalView to it. */
  readonly terminalId: string
}

const ATTENTION: Partial<Record<SessionStatus, AttentionKind>> = { needs_you: 'permission', done: 'done', error: 'error' }

/** Drop the bytes that leave bracketed paste. A path or prompt that contains them would be typed as real keys. */
const stripPasteBreak = (s: string): string => s.replace(/\u001b/g, '')
/** `@path` file references for the gemini CLI; spaces escaped as the CLI's @-completion does. */
const atPath = (p: string): string => `@${stripPasteBreak(p).replace(/ /g, '\\ ')}`

/**
 * PTY-backed Gemini session (spec §7): the terminal is the view, status is heuristic, chat rendering is v1.1.
 * Implements the shared SessionDriver contract from @idx/protocol/driver.
 */
export class GeminiDriver implements GeminiSessionDriver {
  readonly kind = 'gemini' as const
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  readonly #d: GeminiDriverDeps
  #status: SessionStatus = 'idle'
  #handle: TerminalHandle | null = null
  #backend: GeminiBackend | null = null
  #ticker: ReturnType<typeof setInterval> | null = null
  #capture: { cancel(): void } | null = null
  #providerSessionId: string | undefined
  #model: string | undefined
  #mode: IdxPermissionMode | undefined
  #unlisten: Array<() => void> = []

  constructor(sessionId: string, deps: GeminiDriverDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  get status(): SessionStatus { return this.#status }
  get providerSessionId(): string | undefined { return this.#providerSessionId }
  get terminalId(): string { return `${GEMINI.terminalIdPrefix}${this.sessionId}` }

  async start(opts: StartOptions): Promise<void> { await this.#launch(opts, undefined) }

  async resume(opts: ResumeOptions): Promise<void> {
    if (opts.fork === true) {
      const message = 'Gemini sessions cannot be forked from IDX: neither gemini nor agy has a fork launch flag. In agy, use /fork inside the terminal.'
      this.events.emit('failure', { message, code: 'unsupported' })
      throw new Error(message)
    }
    await this.#launch(opts, opts.providerSessionId)
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    const h = this.#require()
    // IDX-275: Google does not support wrapping agy in other apps on consumer plans: the user types to it, IDX never does.
    if (this.#backend?.id === 'agy') throw new Error(ANTIGRAVITY.copy.typeInTerminal)
    if (input.redirect === true && this.#status === 'working') h.write('\x1b')
    // IDX-1626: messages sent together are one paste (each bounded, its own pictures inside it) but keep their own thread rows.
    const items = bundleItems(input)
    const text = items.map((it) => [stripPasteBreak(it.promptText), ...(this.#backend?.id === 'gemini' ? it.imagePaths.map(atPath) : [])].join(' ')).join('\n')
    h.write(`\x1b[200~${text}\x1b[201~`) // bracketed paste keeps multi-line prompts intact
    h.write('\r')
    const ids = items.map(() => randomUUID())
    items.forEach((it, i) => {
      this.events.emit('message', {
        id: ids[i]!, sessionId: this.sessionId, role: 'user', ts: (this.#d.now ?? Date.now)(),
        parts: [{ type: 'text', text: it.text }, ...it.imagePaths.map((path) => ({ type: 'image' as const, path }))],
      })
    })
    return { messageId: ids[0]! }
  }

  async interrupt(): Promise<void> {
    if (this.#backend?.id === 'agy') throw new Error(ANTIGRAVITY.copy.typeInTerminal) // IDX-275: no keys are sent for the user
    this.#require().write('\x1b') // gemini: "esc to cancel"
  }

  /** Gemini prompts are answered inside the terminal; this driver never emits `permission` events. */
  answerPermission(_permissionId: string, _answer: PermissionAnswer): void {}

  /** CLI flags are fixed at launch: the new model/mode applies on the next start/resume. */
  async setModel(model: string | undefined): Promise<void> { this.#model = model }
  async setMode(mode: IdxPermissionMode): Promise<void> { this.#mode = mode }

  async stop(): Promise<void> {
    const h = this.#handle
    this.#teardown()
    if (h) { h.kill(); this.#setStatus('idle') }
  }

  async #launch(opts: StartOptions, providerSessionId: string | undefined): Promise<void> {
    if (this.#handle) throw new Error('gemini session already running')
    if (opts.model !== undefined) this.#model = opts.model
    this.#mode = opts.mode
    try {
      await this.#open(opts, providerSessionId)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.events.emit('failure', { message, code: err instanceof GeminiBackendUnavailableError ? 'backend_unavailable' : undefined })
      this.#setStatus('error')
      throw err
    }
  }

  async #open(opts: StartOptions, providerSessionId: string | undefined): Promise<void> {
    const which = this.#d.which ?? loginShellWhich
    const now = this.#d.now ?? Date.now
    const decoded = providerSessionId !== undefined ? decodeProviderId(providerSessionId) : undefined
    let backend: GeminiBackend
    if (decoded) {
      backend = backendById(decoded.backend)
      if ((await which(backend.bin)) === null) throw new GeminiBackendUnavailableError()
    } else {
      backend = await resolveGeminiBackend(opts.profileEnv, which)
    }
    const cwdKey = await realpath(opts.cwd).catch(() => opts.cwd)
    // IDX-275: an Antigravity account has its own HOME, so its conversation list is under that folder.
    const convFile = join(opts.profileEnv.HOME && opts.profileEnv[ANTIGRAVITY.agentEnv] === ANTIGRAVITY.agentValue ? opts.profileEnv.HOME : this.#d.home ?? homedir(), GEMINI.agyLastConversations)
    const before = backend.needsIdCapture && !decoded ? (await readLastConversations(convFile))[cwdKey] : undefined
    const model = this.#model ?? this.#d.profileModelFor?.(this.sessionId)
    const launch = backend.launch({ resumeId: decoded?.id, newId: this.#d.newId ?? randomUUID, model, mode: this.#mode })
    const tracker = backend.id === 'agy' ? new PassiveStatusTracker() : new GeminiStatusTracker(backend.prompts, this.#d.idleMs ?? GEMINI.idleMs, GEMINI.windowChars)

    const h = await this.#d.terminals.openHandle({
      terminalId: this.terminalId,
      projectId: this.#d.projectIdFor?.(this.sessionId) ?? this.sessionId,
      cwd: opts.cwd, cols: TERMINAL.defaultCols, rows: TERMINAL.defaultRows, // renderer resyncs on attach
      launch: { type: 'command', file: launch.file, args: launch.args },
    }, { env: opts.profileEnv, envUnset: opts.envUnset })
    this.#handle = h
    this.#backend = backend

    if (launch.providerSessionId !== undefined) {
      this.#setProvider(backend.id, launch.providerSessionId)
    } else if (backend.needsIdCapture) {
      const poll = this.#d.agyPoll ?? { intervalMs: GEMINI.agyPollIntervalMs, maxAttempts: GEMINI.agyPollMaxAttempts }
      const w = watchAgyConversation({ file: convFile, cwd: cwdKey, before, ...poll })
      this.#capture = w
      void w.result.then((id) => { if (id !== null) this.#setProvider('agy', id) })
    }

    // The CLI may lack the chosen mode: say which safer mode it runs in instead (status detail).
    const fallback = modeFallbackDetail(backend.id, this.#mode)
    if (fallback !== undefined) this.events.emit('status', { status: this.#status, detail: fallback })

    this.#unlisten = [
      h.onData((d) => this.#apply(tracker.onOutput(d, now()))),
      h.onInput((d) => this.#apply(tracker.onInput(d))),
      h.onExit((x) => { this.#teardown(); this.#apply(tracker.onExit(x.exitCode)) }),
    ]
    this.#ticker = setInterval(() => this.#apply(tracker.tick(now())), this.#d.tickMs ?? GEMINI.tickMs)
  }

  #require(): TerminalHandle {
    if (!this.#handle) throw new Error('gemini session is not running')
    return this.#handle
  }

  #teardown(): void {
    this.#capture?.cancel()
    this.#capture = null
    for (const u of this.#unlisten.splice(0)) u()
    if (this.#ticker) clearInterval(this.#ticker)
    this.#ticker = null
    this.#handle = null
  }

  #setProvider(backend: GeminiBackendId, id: string): void {
    this.#providerSessionId = encodeProviderId(backend, id)
    this.events.emit('providerSession', { providerSessionId: this.#providerSessionId })
  }

  #apply(s: SessionStatus | null): void { if (s !== null) this.#setStatus(s) }

  #setStatus(s: SessionStatus): void {
    this.#status = s
    const attention = ATTENTION[s]
    this.events.emit('status', attention === undefined ? { status: s } : { status: s, attention })
  }
}
