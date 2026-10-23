import { TERMINAL_ACTIVITY } from '@idx/protocol/config'
import { isTyping } from './claude-hooks.js'

export type ActivityKind = 'working' | 'done' | 'seen' | 'needs'

type Phase = 'quiet' | 'submitted' | 'working' | 'done'

/**
 * IDX-416: the attention signal for CLIs that have no hooks IDX can inject (Gemini CLI reads hooks only from the user's own settings
 * files; Antigravity `agy` documents none): DERIVED FROM THE TERMINAL ITSELF. Enter starts a turn once real output follows (a
 * spinner or a streamed answer, not just the echo); output that then stays silent for `idleMs` means the CLI is waiting at its prompt,
 * so the chat is `done`; typing marks it seen. It cannot tell a finished answer from a permission dialog (both are quiet screens),
 * and a silent long tool reads as done; both are listed gaps, the user is called to the chat either way.
 */
export class OutputIdle {
  readonly #emit: (terminalId: string, kind: ActivityKind) => void
  readonly #idleMs: number
  readonly #phase = new Map<string, Phase>()
  readonly #bytes = new Map<string, { n: number; since: number }>()
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>()
  readonly #now: () => number
  /** ticket 476: the end of each tab's output, to tell an approval prompt from a finished answer when it goes quiet. */
  readonly #tail = new Map<string, string>()

  constructor(emit: (terminalId: string, kind: ActivityKind) => void, idleMs: number = TERMINAL_ACTIVITY.idleMs, now: () => number = Date.now) {
    this.#emit = emit
    this.#idleMs = idleMs
    this.#now = now
  }

  /** What the terminal wrote to the PTY (its own replies are not typing). Enter submits a turn. */
  input(id: string, data: string): void {
    if (!isTyping(data)) return
    this.#tail.delete(id) // an answered screen is not a pending one
    const p = this.#phase.get(id) ?? 'quiet'
    if (p === 'done') { this.#phase.set(id, 'quiet'); this.#emit(id, 'seen') }
    if (/[\r\n]/.test(data)) { this.#phase.set(id, 'submitted'); this.#bytes.set(id, { n: 0, since: this.#now() }); this.#tail.delete(id); this.#cancel(id) }
  }

  /** `len` characters of output arrived. */
  output(id: string, len: number, text?: string): void {
    if (text !== undefined) this.#tail.set(id, `${this.#tail.get(id) ?? ''}${text}`.slice(-TERMINAL_ACTIVITY.approvalTailChars * 4))
    const p = this.#phase.get(id)
    if (p === 'submitted') {
      const b = this.#bytes.get(id) ?? { n: 0, since: this.#now() }
      if (this.#now() - b.since > TERMINAL_ACTIVITY.startWindowMs) { b.n = 0; b.since = this.#now() }
      b.n += len
      this.#bytes.set(id, b)
      if (b.n < TERMINAL_ACTIVITY.startBytes) return
      this.#phase.set(id, 'working')
      this.#emit(id, 'working')
    } else if (p !== 'working') {
      // ticket 476: a startup screen (the CLI's "trust this folder?") arrives before any turn: if the tab goes quiet on an approval-looking screen it needs you.
      if (text !== undefined && this.#looksLikeApproval(id)) {
        this.#phase.set(id, 'quiet')
        this.#cancel(id)
        this.#timers.set(id, setTimeout(() => {
          this.#timers.delete(id)
          if (!this.#looksLikeApproval(id)) return
          this.#phase.set(id, 'done')
          this.#emit(id, 'needs')
        }, this.#idleMs))
      }
      return
    }
    this.#arm(id)
  }

  forget(id: string): void {
    this.#cancel(id)
    this.#phase.delete(id)
    this.#bytes.delete(id)
    this.#tail.delete(id)
  }

  #arm(id: string): void {
    this.#cancel(id)
    this.#timers.set(id, setTimeout(() => {
      this.#timers.delete(id)
      this.#phase.set(id, 'done')
      this.#emit(id, this.#looksLikeApproval(id) ? 'needs' : 'done')
    }, this.#idleMs))
  }

  #looksLikeApproval(id: string): boolean {
    // eslint-disable-next-line no-control-regex
    const plain = (this.#tail.get(id) ?? '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '').slice(-TERMINAL_ACTIVITY.approvalTailChars)
    return TERMINAL_ACTIVITY.approvalPatterns.some((p) => new RegExp(p, 'i').test(plain))
  }

  #cancel(id: string): void {
    const t = this.#timers.get(id)
    if (t) { clearTimeout(t); this.#timers.delete(id) }
  }
}
