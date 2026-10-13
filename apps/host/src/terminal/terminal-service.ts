import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  ScrollbackBuffer, buildPtyEnv, loadEnvFile, resolveCwd, watchClaudeSessionId,
  type PtyExit, type PtyLike, type SessionWatch, type SpawnFn, type TerminalHandle,
} from '@idx/salvage-pty'
import { ACCOUNTS, CLAUDE_SESSION_POLL, TERMINAL, scrubClaudeSessionEnv, type EventPayload, type TerminalOpenParams, type TerminalOpenResult } from '@idx/protocol'
import { planLaunch, withAccountEnv, type HandoffTarget, type LaunchDeps, type LaunchPlan } from './launch-plan.js'

export interface TerminalTimings {
  launchDelayMs: number
  flushMs: number
  quickDeathMs: number
  scrollbackLines: number
  claudePoll: { initialDelayMs: number; intervalMs: number; maxAttempts: number; startSkewMs: number }
}
export const DEFAULT_TIMINGS: TerminalTimings = {
  launchDelayMs: TERMINAL.launchDelayMs,
  flushMs: TERMINAL.flushMs,
  quickDeathMs: TERMINAL.quickDeathMs,
  scrollbackLines: TERMINAL.scrollbackLines,
  claudePoll: {
    initialDelayMs: CLAUDE_SESSION_POLL.initialDelayMs, intervalMs: CLAUDE_SESSION_POLL.intervalMs,
    maxAttempts: CLAUDE_SESSION_POLL.maxAttempts, startSkewMs: CLAUDE_SESSION_POLL.startSkewMs,
  },
}

export type TerminalEventName = 'terminal.data' | 'terminal.exit' | 'terminal.resized' | 'terminal.claudeSession'
/** The host's broadcast (A's `HostDeps.broadcast`) narrowed to the terminal events. */
export type TerminalEmit = <E extends TerminalEventName>(event: E, payload: EventPayload<E>) => void

export interface TerminalServiceDeps {
  spawn: SpawnFn
  emit: TerminalEmit
  profileEnv(profileId: string | undefined): Promise<Record<string, string>>
  /** IDX-68: inherited vars the account removes from the PTY env (absent = none). */
  profileEnvUnset?: ((profileId: string | undefined) => Promise<readonly string[]>) | undefined
  /** IDX-68: refuses a metered account's env in a project without its confirm (RPC opens; drivers were checked). */
  checkConsent?: ((profileId: string | undefined, projectId: string) => void) | undefined
  /** IDX-68: what an account's "Sign in" runs (`account-login` launches). */
  accountLogin?: LaunchDeps['accountLogin']
  pauseChatForHandoff(sessionId: string): Promise<HandoffTarget>
  onClaudeSession?: ((terminalId: string, providerSessionId: string) => void) | undefined
  onDimsChanged?: ((terminalId: string, cols: number, rows: number) => void) | undefined
  home?: string | undefined
  shell?: string | undefined
  baseEnv?: NodeJS.ProcessEnv | undefined
  exists?: ((p: string) => boolean) | undefined
  now?: (() => number) | undefined
  timings?: Partial<TerminalTimings> | undefined
  sessionsDir?: string | undefined
}

/** Extra open options for in-host callers (drivers). Not exposed over RPC. */
export interface OpenHandleOptions {
  /** Profile env supplied by the caller (SessionDriver StartOptions.profileEnv); skips the profile lookup. */
  env?: Record<string, string> | undefined
  /** IDX-68: inherited vars to remove (with `env`; StartOptions.envUnset). */
  envUnset?: readonly string[] | undefined
}

interface Entry {
  id: string
  projectId: string
  plan: LaunchPlan
  env: Record<string, string>
  unset: readonly string[]
  cols: number
  rows: number
  pty: PtyLike
  scrollback: ScrollbackBuffer
  total: number
  createdAt: number
  retried: boolean
  watch: SessionWatch | undefined
  timers: Array<ReturnType<typeof setTimeout>>
  dataL: Set<(d: string) => void>
  inputL: Set<(d: string) => void>
  exitL: Set<(e: PtyExit) => void>
}

/** Host-owned PTYs. Windows never own a PTY; reopening a live id replays scrollback (spec §4, §8). */
export class TerminalService {
  readonly #deps: TerminalServiceDeps
  readonly #t: TerminalTimings
  readonly #terms = new Map<string, Entry>()
  readonly #pending = new Map<string, { offset: number; chunks: string[] }>()
  readonly #claimed = new Set<string>()
  #flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(deps: TerminalServiceDeps) {
    this.#deps = deps
    this.#t = { ...DEFAULT_TIMINGS, ...deps.timings }
  }

  has(id: string): boolean { return this.#terms.has(id) }

  async open(p: TerminalOpenParams, o: OpenHandleOptions = {}): Promise<TerminalOpenResult> {
    if (p.terminalId !== undefined) {
      const live = this.#terms.get(p.terminalId)
      if (live) return this.#result(live, true)
    }
    const plan = await planLaunch(p, this.#deps)
    if (o.env === undefined) this.#deps.checkConsent?.(plan.profileId, p.projectId)
    const env = o.env ?? await this.#deps.profileEnv(plan.profileId)
    const unset = o.env !== undefined ? (o.envUnset ?? []) : (await this.#deps.profileEnvUnset?.(plan.profileId) ?? [])
    const id = p.terminalId ?? randomUUID()
    const raced = this.#terms.get(id)
    if (raced) return this.#result(raced, true)
    return this.#result(this.#spawn(id, p.projectId, plan, env, unset, p.cols, p.rows, undefined), false)
  }

  async openHandle(p: TerminalOpenParams, o: OpenHandleOptions = {}): Promise<TerminalHandle> {
    const r = await this.open(p, o)
    const e = this.#terms.get(r.terminalId)
    if (!e) throw new Error(`terminal ${r.terminalId} exited during open`)
    return {
      terminalId: e.id,
      write: (d) => this.write(e.id, d),
      kill: () => this.close(e.id),
      onData: (cb) => { e.dataL.add(cb); return () => { e.dataL.delete(cb) } },
      onInput: (cb) => { e.inputL.add(cb); return () => { e.inputL.delete(cb) } },
      onExit: (cb) => { e.exitL.add(cb); return () => { e.exitL.delete(cb) } },
    }
  }

  write(id: string, data: string): void {
    const e = this.#terms.get(id)
    if (!e) return
    e.pty.write(data)
    for (const l of e.inputL) l(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const e = this.#terms.get(id)
    if (!e) return
    if (e.cols !== cols || e.rows !== rows) {
      e.cols = cols
      e.rows = rows
      this.#deps.onDimsChanged?.(id, cols, rows)
    }
    e.pty.resize(cols, rows)
    // Every window caches the host-known size; tell all of them, including the one that asked.
    this.#deps.emit('terminal.resized', { terminalId: id, cols, rows })
  }

  close(id: string): void {
    const e = this.#terms.get(id)
    if (!e) return
    this.#terms.delete(id)
    this.#pending.delete(id)
    this.#dispose(e)
    e.pty.kill()
    // Other windows attached to this terminal must drop it; the PTY's own late exit is ignored (#onExit guard).
    this.#deps.emit('terminal.exit', { terminalId: id, exitCode: null, closed: true })
  }

  closeAll(): void { for (const id of [...this.#terms.keys()]) this.close(id) }

  #now(): number { return (this.#deps.now ?? Date.now)() }

  #result(e: Entry, reattached: boolean): TerminalOpenResult {
    return { terminalId: e.id, replay: e.scrollback.snapshot(), replayEnd: e.total, cols: e.cols, rows: e.rows, reattached }
  }

  #spawn(id: string, projectId: string, plan: LaunchPlan, env: Record<string, string>, unset: readonly string[], cols: number, rows: number, prior: Entry | undefined): Entry {
    const home = this.#deps.home ?? homedir()
    const { cwd, missing } = resolveCwd(plan.cwd, home, this.#deps.exists ?? existsSync)
    const ptyEnv = buildPtyEnv({ base: this.#deps.baseEnv ?? process.env, projectEnv: loadEnvFile(cwd), profileEnv: env, unset, projectPath: plan.cwd, terminalId: id })
    // `claude` typed here is never a child of another Claude Code session, and keeps its transcript (13 Oct).
    scrubClaudeSessionEnv(ptyEnv)
    // Spawned at the caller's (or last-known) size: never 80x24 by default (Yantra Bug #7).
    const pty = this.#deps.spawn({ file: this.#deps.shell ?? TERMINAL.defaultShell, args: ['--login'], cwd, cols, rows, env: ptyEnv })
    const now = this.#now()
    const e: Entry = prior ?? {
      id, projectId, plan, env, unset, cols, rows, pty,
      scrollback: new ScrollbackBuffer(this.#t.scrollbackLines, TERMINAL.maxPartialLineChars),
      total: 0, createdAt: now, retried: false, watch: undefined, timers: [],
      dataL: new Set(), inputL: new Set(), exitL: new Set(),
    }
    e.pty = pty
    e.createdAt = now
    this.#terms.set(id, e)
    if (missing && !prior) {
      this.#push(e, `\r\n\x1b[31mDirectory not found:\x1b[0m ${plan.cwd}\r\nOpened in your home folder instead.\r\n\r\n`)
    }
    pty.onData((d) => this.#push(e, d))
    pty.onExit((x) => this.#onExit(e, pty, x))
    if (plan.launchLine !== undefined) {
      const line = withAccountEnv(plan.launchLine, unset, Object.fromEntries(Object.entries(env).filter(([k]) => ACCOUNTS.nonSecretEnv.includes(k))))
      e.timers.push(setTimeout(() => { if (e.pty === pty && this.#terms.get(id) === e) pty.write(`${line}\r`) }, this.#t.launchDelayMs))
    }
    if (plan.captureClaude && e.watch === undefined) {
      const w = watchClaudeSessionId({
        sessionsDir: this.#deps.sessionsDir ?? join(home, CLAUDE_SESSION_POLL.sessionsSubdir),
        cwd: plan.cwd, startedAt: now, claimed: this.#claimed, ...this.#t.claudePoll,
      })
      e.watch = w
      void w.result.then((sid) => {
        if (sid === null || this.#terms.get(id) !== e) return
        this.#deps.onClaudeSession?.(id, sid)
        this.#deps.emit('terminal.claudeSession', { terminalId: id, providerSessionId: sid })
      })
    }
    return e
  }

  #push(e: Entry, d: string): void {
    const offset = e.total
    e.total += d.length
    e.scrollback.append(d)
    for (const l of e.dataL) l(d)
    const p = this.#pending.get(e.id)
    if (p) p.chunks.push(d)
    else this.#pending.set(e.id, { offset, chunks: [d] })
    if (!this.#flushTimer) {
      this.#flushTimer = setTimeout(() => { this.#flushTimer = null; this.#flush() }, this.#t.flushMs)
    }
  }

  #flush(): void {
    for (const [terminalId, p] of this.#pending) this.#deps.emit('terminal.data', { terminalId, offset: p.offset, data: p.chunks.join('') })
    this.#pending.clear()
  }

  /** Kill-vs-crash race: close() removes the entry before killing, so a late exit of a replaced/closed PTY is ignored. */
  #onExit(e: Entry, pty: PtyLike, x: PtyExit): void {
    if (this.#terms.get(e.id) !== e || e.pty !== pty) return
    // Retry only a quick NON-ZERO death: a clean quick exit (e.g. `stty size`) must never run twice.
    if (x.exitCode !== 0 && !e.retried && this.#now() - e.createdAt < this.#t.quickDeathMs) {
      e.retried = true
      this.#spawn(e.id, e.projectId, e.plan, e.env, e.unset, e.cols, e.rows, e)
      return
    }
    this.#flush()
    this.#terms.delete(e.id)
    this.#dispose(e)
    this.#deps.emit('terminal.exit', { terminalId: e.id, exitCode: x.exitCode, ...(x.signal === undefined ? {} : { signal: x.signal }) })
    for (const l of e.exitL) l(x)
  }

  #dispose(e: Entry): void {
    e.watch?.cancel()
    for (const t of e.timers) clearTimeout(t)
    e.timers = []
  }
}
