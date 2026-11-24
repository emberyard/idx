import type { SessionStatus } from '@idx/protocol/driver'
import type { StatusPatterns } from './backends.js'
import { stripAnsi } from './strip-ansi.js'

/** Heuristic status from the TUI stream: prompts, quiet time and exit code. Methods return the new status on change. */
export class GeminiStatusTracker {
  readonly #p: StatusPatterns
  readonly #idleMs: number
  readonly #windowChars: number
  #status: SessionStatus = 'idle'
  #window = ''
  #lastOutputAt = 0

  constructor(p: StatusPatterns, idleMs: number, windowChars: number) {
    this.#p = p
    this.#idleMs = idleMs
    this.#windowChars = windowChars
  }

  get status(): SessionStatus { return this.#status }

  onInput(data: string): SessionStatus | null {
    if (this.#status === 'needs_you' || data.includes('\r')) {
      this.#window = '' // drop the answered prompt so it cannot re-trigger needs_you
      return this.#set('working')
    }
    return null
  }

  onOutput(chunk: string, now: number): SessionStatus | null {
    this.#lastOutputAt = now
    const plain = stripAnsi(chunk)
    this.#window = (this.#window + plain).slice(-this.#windowChars)
    if (this.#p.needsYou.some((r) => r.test(this.#window))) return this.#set('needs_you')
    if (this.#status !== 'needs_you' && this.#p.working.some((r) => r.test(this.#window))) return this.#set('working')
    return null
  }

  tick(now: number): SessionStatus | null {
    if (this.#status !== 'working' || now - this.#lastOutputAt < this.#idleMs) return null
    if (this.#p.idlePrompt.length > 0 && !this.#p.idlePrompt.some((r) => r.test(this.#window))) return null
    return this.#set('done')
  }

  onExit(code: number): SessionStatus | null { return this.#set(code === 0 ? 'done' : 'error') }

  #set(s: SessionStatus): SessionStatus | null {
    if (s === this.#status) return null
    this.#status = s
    return s
  }
}

/** The OSC title/hyperlink sequences end in BEL too: they are not bells. */
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/**
 * IDX-275: passive status for a terminal that holds a CLI IDX must not read (Antigravity). Only what any terminal
 * knows: the process is alive (`idle`: nothing is claimed about its work), it rang the bell (`needs_you`, cleared by
 * any input, whose content is never looked at), or it exited (`done` / `error`). No screen text is matched.
 */
export class PassiveStatusTracker {
  #status: SessionStatus = 'idle'
  get status(): SessionStatus { return this.#status }
  onInput(_data: string): SessionStatus | null { return this.#status === 'needs_you' ? this.#set('idle') : null }
  onOutput(chunk: string, _now: number): SessionStatus | null { return chunk.replace(OSC, '').includes('\x07') ? this.#set('needs_you') : null }
  tick(_now: number): SessionStatus | null { return null }
  onExit(code: number): SessionStatus | null { return this.#set(code === 0 ? 'done' : 'error') }
  #set(s: SessionStatus): SessionStatus | null {
    if (s === this.#status) return null
    this.#status = s
    return s
  }
}
