import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { GEMINI_TERMINAL } from '@idx/protocol/config'
import { spawnGroup } from '@idx/protocol/proc'
import { AcpRequestError } from './acp-connection.js'

/**
 * IDX-238: the ACP client-side terminal methods (`terminal/create`, `output`, `wait_for_exit`, `kill`, `release`). The CLI asks IDX to run a
 * command in the chat's folder; IDX owns the process, keeps the newest output in memory (never on disk), and ends it with the chat.
 * Shapes follow the ACP schema (CreateTerminalRequest / TerminalOutputResponse / WaitForTerminalExitResponse). The Gemini 0.65.0 capture
 * holds no terminal exchange (it declares `terminal: false`), so a real capture of these frames is still owed (see the PR).
 */

export interface TerminalExit { exitCode: number | null; signal: string | null }
export type TerminalSpawn = (file: string, args: readonly string[], o: { cwd: string; env: Record<string, string> }) => ChildProcess
const realSpawn: TerminalSpawn = (file, args, o) => spawnGroup(file, args, { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'], kind: 'other' })

export interface AcpTerminal {
  id: string
  /** What was asked for, as one line (the command and its arguments). */
  command: string
  startedAt: number
  /** The tool call that showed this terminal (`tool_call.content[].terminalId`), when the CLI said. */
  toolCallId?: string | undefined
  /** True once the turn ended or the tool call finished with the command still running: it shows under Background work. */
  background: boolean
  exit: TerminalExit | undefined
  endedAt: number | undefined
  /** Set when IDX killed it (kill / release / stop), so the row reads Stopped, not Failed. */
  killed: boolean
}

interface Entry extends AcpTerminal {
  proc: ChildProcess
  chunks: Buffer[]
  bytes: number
  limit: number
  truncated: boolean
  exited: Promise<TerminalExit>
  killTimer: ReturnType<typeof setTimeout> | undefined
  /** release() while the process is still running: drop the row only after onExit has read the output. */
  releaseAfterExit: boolean
  detach: () => void
}

export interface AcpTerminalsDeps {
  /** The chat's folder (default for `cwd`). */
  cwd: () => string
  /** The environment a command starts with (the host's, never the account's secrets); the request's own `env` is added. */
  env: () => Record<string, string>
  spawn?: TerminalSpawn | undefined
  now?: (() => number) | undefined
  newId?: (() => string) | undefined
  onExit: (t: AcpTerminal) => void
}

const META = /[\s|&;<>()$`\\"'*?[\]#~=%{}!]/

const bad = (msg: string): AcpRequestError => new AcpRequestError(-32602, msg)

export class AcpTerminals {
  readonly #d: AcpTerminalsDeps
  readonly #all = new Map<string, Entry>()
  constructor(deps: AcpTerminalsDeps) { this.#d = deps }

  get size(): number { return this.#all.size }
  list(): AcpTerminal[] { return [...this.#all.values()] }
  get(id: string): AcpTerminal | undefined { return this.#all.get(id) }
  running(): AcpTerminal[] { return this.list().filter((t) => t.exit === undefined) }

  create(p: Record<string, unknown>): { terminalId: string } {
    if (typeof p.command !== 'string' || p.command.trim() === '') throw bad('terminal/create needs a command')
    const args = p.args === undefined || p.args === null ? [] : p.args
    if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) throw bad('terminal/create args must be an array of strings')
    const extra: Record<string, string> = {}
    if (p.env !== undefined && p.env !== null) {
      if (!Array.isArray(p.env)) throw bad('terminal/create env must be an array of { name, value }')
      for (const e of p.env as unknown[]) {
        const v = e as { name?: unknown; value?: unknown }
        if (typeof v?.name !== 'string' || v.name === '' || v.name.includes('=') || typeof v.value !== 'string') throw bad('terminal/create env entries need a name and a value')
        extra[v.name] = v.value
      }
    }
    const cwd = p.cwd === undefined || p.cwd === null ? this.#d.cwd() : p.cwd
    if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw bad(GEMINI_TERMINAL.copy.notAbsolute(String(cwd)))
    let limit: number = GEMINI_TERMINAL.defaultOutputBytes
    if (p.outputByteLimit !== undefined && p.outputByteLimit !== null) {
      if (typeof p.outputByteLimit !== 'number' || !Number.isInteger(p.outputByteLimit) || p.outputByteLimit < 0) throw bad('terminal/create outputByteLimit must be a non-negative integer')
      limit = Math.min(p.outputByteLimit, GEMINI_TERMINAL.maxOutputBytes)
    }
    if (this.#all.size >= GEMINI_TERMINAL.maxPerChat) throw new AcpRequestError(-32000, GEMINI_TERMINAL.copy.tooMany(GEMINI_TERMINAL.maxPerChat))
    // One string with spaces or shell characters and no args is a shell line; a bare program name takes its args as given.
    const [file, argv] = args.length === 0 && META.test(p.command) ? [GEMINI_TERMINAL.shell, ['-c', p.command]] : [p.command, args as string[]]
    const proc = (this.#d.spawn ?? realSpawn)(file, argv, { cwd, env: { ...this.#d.env(), ...extra } })
    const id = (this.#d.newId ?? randomUUID)()
    let done!: (x: TerminalExit) => void
    const exited = new Promise<TerminalExit>((r) => { done = r })
    const now = this.#d.now ?? Date.now
    const t: Entry = {
      id, command: [p.command, ...args].join(' ').slice(0, 2000), startedAt: now(), background: false, exit: undefined, endedAt: undefined, killed: false,
      proc, chunks: [], bytes: 0, limit, truncated: false, exited, killTimer: undefined, releaseAfterExit: false, detach: () => undefined,
    }
    const take = (b: Buffer | string): void => this.#append(t, typeof b === 'string' ? Buffer.from(b) : b)
    const onStreamError = (): void => undefined
    const onProcError = (err: Error): void => { take(`${err.message}\n`); finish({ exitCode: null, signal: null }) }
    const onProcExit = (code: number | null, signal: NodeJS.Signals | null): void => finish({ exitCode: code, signal })
    const finish = (x: TerminalExit): void => {
      if (t.exit) return
      t.detach()
      t.exit = x
      t.endedAt = now()
      done(x)
      this.#d.onExit(t)
      if (t.releaseAfterExit) this.#all.delete(t.id)
    }
    t.detach = (): void => {
      proc.stdout?.off('data', take)
      proc.stdout?.off('error', onStreamError)
      proc.stderr?.off('data', take)
      proc.stderr?.off('error', onStreamError)
      proc.off('error', onProcError)
      proc.off('exit', onProcExit)
      if (t.killTimer) { clearTimeout(t.killTimer); t.killTimer = undefined }
    }
    proc.stdout?.on('data', take)
    proc.stdout?.on('error', onStreamError)
    proc.stderr?.on('data', take)
    proc.stderr?.on('error', onStreamError)
    proc.on('error', onProcError)
    proc.on('exit', onProcExit)
    this.#all.set(id, t)
    return { terminalId: id }
  }

  link(terminalId: string, toolCallId: string): void {
    const t = this.#all.get(terminalId)
    if (t) t.toolCallId ??= toolCallId
  }

  output(id: string): { output: string; truncated: boolean; exitStatus?: TerminalExit } {
    const t = this.#need(id)
    return { output: this.text(t), truncated: t.truncated, ...(t.exit ? { exitStatus: t.exit } : {}) }
  }

  /** The kept output as text (a cut in the middle of a character is dropped, not shown as a replacement mark). */
  text(t: AcpTerminal): string {
    const e = this.#need(t.id)
    const s = Buffer.concat(e.chunks).toString('utf8')
    return e.truncated ? s.replace(/^�+/, '') : s
  }

  waitForExit(id: string): Promise<TerminalExit> { return this.#need(id).exited }

  kill(id: string): Record<string, never> {
    this.#end(this.#need(id))
    return {}
  }

  release(id: string): Record<string, never> {
    const t = this.#need(id)
    this.#end(t)
    // Still running: onExit reads the kept output, then the row goes. Already exited: forget it now.
    if (t.exit) { t.detach(); this.#all.delete(id) } else t.releaseAfterExit = true
    return {}
  }

  /** The chat stops or the CLI goes away: nothing keeps running. */
  releaseAll(): void {
    for (const t of this.#all.values()) this.#end(t)
    this.#all.clear()
  }

  #need(id: unknown): Entry {
    const t = typeof id === 'string' ? this.#all.get(id) : undefined
    if (!t) throw new AcpRequestError(-32602, GEMINI_TERMINAL.copy.unknown(String(id)))
    return t
  }

  #end(t: Entry): void {
    if (t.exit || t.killTimer) return
    t.killed = true
    t.proc.kill('SIGTERM')
    t.killTimer = setTimeout(() => { if (!t.exit) t.proc.kill('SIGKILL') }, GEMINI_TERMINAL.killGraceMs)
    t.killTimer.unref?.()
  }

  #append(t: Entry, b: Buffer): void {
    if (t.limit === 0) { t.truncated = t.truncated || b.length > 0; return }
    t.chunks.push(b)
    t.bytes += b.length
    // Keep the newest `limit` bytes: drop whole chunks from the front, then cut the first one.
    while (t.bytes > t.limit && t.chunks.length > 0) {
      t.truncated = true
      const over = t.bytes - t.limit
      const first = t.chunks[0]!
      if (first.length <= over) { t.chunks.shift(); t.bytes -= first.length } else { t.chunks[0] = first.subarray(over); t.bytes -= over }
    }
  }
}
