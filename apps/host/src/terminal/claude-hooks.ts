import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { CLAUDE_HOOKS, PHONE_ACCESS, DATA_PERMISSIONS } from '@idx/protocol/config'

/**
 * IDX-116: Claude Code's own hook events, posted by the `claude` IDX runs in a terminal tab. The tab's `claude` gets
 * `--settings <file>` (merged with the user's settings; their hooks still run) whose HTTP hooks post here with the
 * tab's id and a per-tab token from its env. This replaces bell/BEL sniffing (Yantra: 76,425 bell alerts in 11 days).
 */
export interface ClaudeHookEvent {
  terminalId: string
  event: string
  sessionId?: string | undefined
  source?: string | undefined
  notificationType?: string | undefined
  /** SessionEnd: why the session ended. */
  reason?: string | undefined
  message?: string | undefined
}

/**
 * The settings file `claude --settings` reads: HTTP hooks for the events IDX needs. SessionStart takes no HTTP hook (Claude Code skips it),
 * so it posts the same body with curl; the token goes through a config on fd 3, never on the command line, and nothing is printed
 * (SessionStart output would reach the model).
 */
export function hookSettings(url: string): Record<string, unknown> {
  const hook = {
    type: 'http', url, timeout: CLAUDE_HOOKS.timeoutSec,
    headers: { Authorization: 'Bearer $IDX_HOOK_TOKEN', 'X-IDX-Terminal': '$IDX_TERMINAL_ID' },
    allowedEnvVars: ['IDX_HOOK_TOKEN', 'IDX_TERMINAL_ID'],
  }
  const command = {
    type: 'command', timeout: CLAUDE_HOOKS.timeoutSec,
    command: `curl -s --noproxy '*' -m ${CLAUDE_HOOKS.timeoutSec} -o /dev/null -K /dev/fd/3 --data-binary @- '${url}' 3<<IDX_HOOK || true\nheader = "Authorization: Bearer $IDX_HOOK_TOKEN"\nheader = "X-IDX-Terminal: $IDX_TERMINAL_ID"\nheader = "Content-Type: application/json"\nIDX_HOOK`,
  }
  // Flag layer: a tab's `claude` must not register a phone session from the user's global setting; `--remote-control` still can.
  return { ...PHONE_ACCESS.startupOverride, ...CLAUDE_HOOKS.bypassSettings, hooks: Object.fromEntries(CLAUDE_HOOKS.events.map((e) => [e, [{ hooks: [CLAUDE_HOOKS.commandEvents.includes(e) ? command : hook] }]])) }
}

const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)

export function parseHookBody(terminalId: string, raw: string): ClaudeHookEvent | null {
  let j: unknown
  try { j = JSON.parse(raw) } catch { return null }
  if (typeof j !== 'object' || j === null) return null
  const o = j as Record<string, unknown>
  const event = str(o.hook_event_name, CLAUDE_HOOKS.fieldMax)
  if (!event) return null
  const sid = str(o.session_id, CLAUDE_HOOKS.fieldMax)
  return {
    terminalId, event,
    ...(sid && /^[A-Za-z0-9-]+$/.test(sid) ? { sessionId: sid } : {}),
    ...(str(o.source, CLAUDE_HOOKS.fieldMax) ? { source: str(o.source, CLAUDE_HOOKS.fieldMax) } : {}),
    ...(str(o.notification_type, CLAUDE_HOOKS.fieldMax) ? { notificationType: str(o.notification_type, CLAUDE_HOOKS.fieldMax) } : {}),
    ...(str(o.reason, CLAUDE_HOOKS.fieldMax) ? { reason: str(o.reason, CLAUDE_HOOKS.fieldMax) } : {}),
    ...(str(o.message, CLAUDE_HOOKS.messageMax) ? { message: str(o.message, CLAUDE_HOOKS.messageMax) } : {}),
  }
}

export class ClaudeHookServer {
  readonly #tokens = new Map<string, string>()
  readonly #onEvent: (e: ClaudeHookEvent) => void
  #server: Server | null = null
  #settingsPath: string | null = null

  constructor(onEvent: (e: ClaudeHookEvent) => void) { this.#onEvent = onEvent }

  /** Listens on 127.0.0.1 (ephemeral port) and writes the settings file (owner-only) that points at it. */
  async start(settingsPath: string): Promise<void> {
    const server = createServer((req, res) => {
      // Answer first: Claude Code waits on an HTTP hook; an empty 200 is "no decision".
      void this.#read(req).then((body) => {
        res.setHeader('content-type', 'application/json') // status stays the default 200
        res.end('{}')
        if (body !== null) this.#accept(req, body)
      })
    })
    server.on('clientError', (_e, socket) => socket.destroy())
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    server.unref()
    this.#server = server
    const port = (server.address() as AddressInfo).port
    writeFileSync(settingsPath, JSON.stringify(hookSettings(`http://127.0.0.1:${port}${CLAUDE_HOOKS.path}`), null, 2), { mode: DATA_PERMISSIONS.fileMode })
    chmodSync(settingsPath, DATA_PERMISSIONS.fileMode)
    this.#settingsPath = settingsPath
  }

  /** The file for `claude --settings`, or null while the server is not up (then claude runs without IDX hooks). */
  get settingsPath(): string | null { return this.#settingsPath }

  /** A per-tab secret for its env (IDX_HOOK_TOKEN): a post is accepted only for the tab it names. */
  tokenFor(terminalId: string): string {
    let t = this.#tokens.get(terminalId)
    if (!t) { t = randomBytes(CLAUDE_HOOKS.tokenBytes).toString('hex'); this.#tokens.set(terminalId, t) }
    return t
  }

  revoke(terminalId: string): void { this.#tokens.delete(terminalId) }

  close(): void { this.#server?.close(); this.#server = null; this.#tokens.clear() }

  #read(req: IncomingMessage): Promise<string | null> {
    return new Promise((resolve) => {
      if (req.method !== 'POST' || new URL(req.url ?? '/', 'http://x').pathname !== CLAUDE_HOOKS.path) { req.resume(); resolve(null); return }
      const chunks: Buffer[] = []
      let size = 0
      let over = false
      req.on('data', (c: Buffer) => {
        size += c.length
        // A Stop event carries the whole last answer: keep only the head (the fields IDX needs come first).
        if (size <= CLAUDE_HOOKS.bodyMax) chunks.push(c)
        else over = true
      })
      req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf8')))
      req.on('error', () => resolve(null))
    })
  }

  #accept(req: IncomingMessage, body: string): void {
    const terminalId = req.headers['x-idx-terminal']
    const auth = req.headers.authorization
    if (typeof terminalId !== 'string' || typeof auth !== 'string') return
    const expected = this.#tokens.get(terminalId)
    if (!expected) return
    const a = Buffer.from(`Bearer ${expected}`)
    const b = Buffer.from(auth)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return
    const e = parseHookBody(terminalId, body)
    if (!e) return
    try { this.#onEvent(e) } catch { /* a listener never breaks the hook server */ }
  }
}

/** IDX-116: hook events and keystrokes of one tab, reduced to chat signals (mirrors the session service's type). */
export type HookSignal =
  | { kind: 'session'; providerSessionId: string; source?: string | undefined }
  | { kind: 'working' | 'permission' | 'question' | 'done' | 'seen' | 'interrupted' | 'ended' }
  | { kind: 'error'; message?: string | undefined }

type Shown = 'working' | 'prompt' | 'done' | 'quiet'

/**
 * IDX-416: what an xterm writes BACK to the program on its own: focus in/out reports (`ESC[I` / `ESC[O`, sent when the window
 * gains or loses focus), cursor-position and device-attribute replies, OSC/DCS replies and mouse reports. None of it is the user
 * typing, so none of it may mark a prompt or a finished turn as seen (a window switch used to clear "needs you").
 */
// eslint-disable-next-line no-control-regex
const TERMINAL_REPLY = /\x1b\[[IO]|\x1b\[[?>=]?[\d;]*[cRn]|\x1b\[<[\d;]*[mM]|\x1b\[M[\s\S]{3}|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\/g

/** True when `data` (what the terminal wrote to the PTY) contains something the user typed. */
export function isTyping(data: string): boolean {
  return data.replace(TERMINAL_REPLY, '').length > 0
}

/** Keys that only move about a dialog (arrows, Home / End, page, Tab): none of them answers it. */
// eslint-disable-next-line no-control-regex
const NAVIGATION_KEYS = /^(?:\x1b(?:\[|O)[ABCDHF]|\x1b\[[1-6](?:;\d+)?[~ABCDHF]|\x1b\[Z|\t)+$/

/** Esc or Ctrl-C alone: Claude Code's interrupt keys. */
const isInterruptKey = (data: string): boolean => data === '\x1b' || data === '\x03'

/**
 * De-spam (Yantra fired 76k bell alerts in 11 days): a prompt counts only once it has stayed open `settleMs`; repeated
 * hooks in one state send nothing; a keystroke in the tab after a finished turn marks it seen, once. IDX-416: a keystroke
 * after a prompt means it was answered, so the turn is working again (it used to read "idle" while a tool ran); Esc / Ctrl-C
 * with no hook after `interruptMs` means the turn was interrupted (Claude Code fires no Stop for that).
 */
export class HookSignals {
  readonly #emit: (terminalId: string, s: HookSignal) => void
  readonly #settleMs: number
  readonly #interruptMs: number
  readonly #state = new Map<string, Shown>()
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>()
  readonly #interrupt = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(emit: (terminalId: string, s: HookSignal) => void, settleMs: number = CLAUDE_HOOKS.promptSettleMs, interruptMs: number = CLAUDE_HOOKS.interruptSettleMs) {
    this.#emit = emit
    this.#settleMs = settleMs
    this.#interruptMs = interruptMs
  }

  event(e: ClaudeHookEvent): void {
    const id = e.terminalId
    if (e.event !== 'SessionStart') this.#cancelInterrupt(id) // any real activity: the turn was not (or is no longer) interrupted
    switch (e.event) {
      case 'SessionStart':
        if (e.source === 'startup' || e.source === 'resume') this.forget(id) // a new process or conversation: nothing shown before still holds
        if (e.sessionId) this.#emit(id, { kind: 'session', providerSessionId: e.sessionId, source: e.source })
        return
      case 'SessionEnd':
        if ((CLAUDE_HOOKS.endStaysReasons as readonly string[]).includes(e.reason ?? '')) return
        this.forget(id)
        this.#emit(id, { kind: 'ended' })
        return
      case 'PreToolUse':
        // Fires BEFORE the permission dialog: it must not cancel the prompt that follows, nor flip a shown one back to working.
        if (this.#timers.has(id) || this.#state.get(id) === 'prompt') return
        this.#working(id)
        return
      case 'UserPromptSubmit': case 'PostToolUse': case 'PostToolUseFailure':
        this.#cancel(id)
        this.#working(id)
        return
      case 'PermissionRequest': this.#arm(id, 'permission'); return
      case 'Elicitation': this.#arm(id, 'question'); return
      case 'Notification': {
        const t = e.notificationType ?? ''
        const kind = (CLAUDE_HOOKS.permissionTypes as readonly string[]).includes(t) ? 'permission'
          : (CLAUDE_HOOKS.questionTypes as readonly string[]).includes(t) ? 'question' : null
        if (kind !== null) this.#arm(id, kind) // idle_prompt, auth… never need you
        return
      }
      case 'Stop':
        this.#cancel(id)
        if (this.#state.get(id) !== 'done') { this.#state.set(id, 'done'); this.#emit(id, { kind: 'done' }) }
        return
      case 'StopFailure':
        this.#cancel(id)
        this.#state.set(id, 'done')
        this.#emit(id, { kind: 'error', message: e.message })
        return
    }
  }

  /** The user typed in the tab (`data` = what the terminal wrote to the PTY; its own replies are ignored). */
  input(terminalId: string, data: string): void {
    if (!isTyping(data)) return
    const s = this.#state.get(terminalId)
    const interrupt = isInterruptKey(data)
    if (s === 'prompt' || this.#timers.has(terminalId)) {
      if (NAVIGATION_KEYS.test(data.replace(TERMINAL_REPLY, ''))) return
      // Answered (or declined) in the dialog: Claude carries on, so the chat is working again until a hook says otherwise.
      this.#cancel(terminalId)
      this.#working(terminalId)
      if (interrupt) this.#armInterrupt(terminalId)
      return
    }
    if (s === 'done') {
      this.#state.set(terminalId, 'quiet')
      this.#emit(terminalId, { kind: 'seen' })
      return
    }
    if (s === 'working' && interrupt) this.#armInterrupt(terminalId)
  }

  forget(terminalId: string): void {
    this.#cancel(terminalId)
    this.#cancelInterrupt(terminalId)
    this.#state.delete(terminalId)
  }

  #working(id: string): void {
    if (this.#state.get(id) !== 'working') { this.#state.set(id, 'working'); this.#emit(id, { kind: 'working' }) }
  }

  /** A prompt counts once it stays open `settleMs`; the second hook for the same dialog (Notification after PermissionRequest) adds nothing. */
  #arm(id: string, kind: 'permission' | 'question'): void {
    if (this.#timers.has(id) || this.#state.get(id) === 'prompt') return
    this.#timers.set(id, setTimeout(() => {
      this.#timers.delete(id)
      this.#state.set(id, 'prompt')
      this.#emit(id, { kind })
    }, this.#settleMs))
  }

  #armInterrupt(id: string): void {
    this.#cancelInterrupt(id)
    this.#interrupt.set(id, setTimeout(() => {
      this.#interrupt.delete(id)
      this.#cancel(id)
      this.#state.set(id, 'quiet')
      this.#emit(id, { kind: 'interrupted' })
    }, this.#interruptMs))
  }

  #cancelInterrupt(id: string): void {
    const t = this.#interrupt.get(id)
    if (t) { clearTimeout(t); this.#interrupt.delete(id) }
  }

  #cancel(id: string): void {
    const t = this.#timers.get(id)
    if (t) { clearTimeout(t); this.#timers.delete(id) }
  }
}
