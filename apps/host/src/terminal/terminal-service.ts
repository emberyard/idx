import { randomUUID } from 'node:crypto'
import { isTyping } from './claude-hooks.js'
import { emptyLine, lineOpen, trackInputLine, type InputLine } from './input-line.js'
import { loginEnvReady } from '../env/login-shell.js'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  ScrollbackBuffer, buildPtyEnv, shellQuote, loadEnvFile, looksLikePasswordPrompt, renderRestored, resolveCwd, restoreDivider, watchClaudeSessionId,
  type PtyExit, type PtyLike, type SavedTerminal, type SessionWatch, type SpawnFn, type TerminalHandle, type TerminalStore,
} from '@idx/salvage-pty'
import { ACCOUNTS, ANTIGRAVITY, CLAUDE_SESSION_POLL, TERMINAL, scrubClaudeSessionEnv, type EventPayload, type TerminalLaunch, type TerminalOpenParams, type TerminalOpenResult } from '@idx/protocol'
import { planLaunch, withAccountEnv, type HandoffTarget, type LaunchDeps, type LaunchPlan } from './launch-plan.js'

export interface TerminalTimings {
  launchDelayMs: number
  /** IDX-1669: see TERMINAL.launchSettleMs / launchReadyMaxMs / launchPollMs. */
  launchSettleMs: number
  launchReadyMaxMs: number
  launchPollMs: number
  flushMs: number
  quickDeathMs: number
  scrollbackLines: number
  persistDebounceMs: number
  claudePoll: { initialDelayMs: number; intervalMs: number; maxAttempts: number; startSkewMs: number }
}
export const DEFAULT_TIMINGS: TerminalTimings = {
  launchDelayMs: TERMINAL.launchDelayMs,
  launchSettleMs: TERMINAL.launchSettleMs,
  launchReadyMaxMs: TERMINAL.launchReadyMaxMs,
  launchPollMs: TERMINAL.launchPollMs,
  flushMs: TERMINAL.flushMs,
  quickDeathMs: TERMINAL.quickDeathMs,
  scrollbackLines: TERMINAL.scrollbackLines,
  persistDebounceMs: TERMINAL.persistDebounceMs,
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
  claudeMcpConfig?: LaunchDeps['claudeMcpConfig']
  /** IDX-1566: Claude in Chrome setting, read at each launch. */
  claudeChrome?: LaunchDeps['claudeChrome']
  /** IDX-1540: Labs switch for Claude Code's Code Mode (read at each launch). */
  codeMode?: LaunchDeps['codeMode']
  pauseChatForHandoff(sessionId: string, terminalId?: string): Promise<HandoffTarget>
  /** IDX-77: a tab closed or its process exited for good (a chat it held comes back). */
  onEnded?: ((terminalId: string) => void) | undefined
  onClaudeSession?: ((terminalId: string, providerSessionId: string) => void) | undefined
  /** IDX-1669: a Claude launch line was typed into this tab and IDX's hooks will report when it is up. */
  onAgentTyped?: ((terminalId: string) => void) | undefined
  /** IDX-1669: IDX's own folder for launch files (a long agent line goes there; the tab shows only `. '<file>'`). Absent = typed as is. */
  launchDir?: string | undefined
  onDimsChanged?: ((terminalId: string, cols: number, rows: number) => void) | undefined
  home?: string | undefined
  shell?: string | undefined
  baseEnv?: NodeJS.ProcessEnv | undefined
  exists?: ((p: string) => boolean) | undefined
  now?: (() => number) | undefined
  timings?: Partial<TerminalTimings> | undefined
  sessionsDir?: string | undefined
  /** IDX-69: where tabs opened over RPC are saved for a relaunch (absent = nothing persists, e.g. tests). */
  store?: Pick<TerminalStore, 'save' | 'load' | 'delete'> | undefined
  /** IDX-69: best-effort live probes of a shell (its cwd; whether its tty is reading a password). */
  probe?: TtyProbe | undefined
  /** IDX-116: Claude Code hooks for the `claude` a tab runs (absent = no hooks, e.g. tests). */
  hooks?: TerminalHooks | undefined
  /** IDX-416: output / typing of a tab, for CLIs without hooks (state derived from the terminal's own activity). */
  activity?: { input(terminalId: string, data: string): void; output(terminalId: string, length: number, text?: string): void; forget(terminalId: string): void } | undefined
}

/** IDX-116: the hook server as the terminal service sees it. */
export interface TerminalHooks {
  settingsPath(): string | null
  tokenFor(terminalId: string): string
  /** The tab ended: its token stops working, its state is dropped. */
  forget(terminalId: string): void
  /** The user typed in the tab. */
  input(terminalId: string, data: string): void
}

export interface TtyProbe {
  cwd(pid: number): Promise<string | null>
  secretInput(pid: number): Promise<boolean>
  /** IDX-53: the command in the shell's foreground (`npm`, `sleep`…), or null at the prompt. */
  foreground?(pid: number): Promise<string | null>
}

/** Extra open options for in-host callers (drivers). Not exposed over RPC. */
export interface OpenHandleOptions {
  /** Profile env supplied by the caller (SessionDriver StartOptions.profileEnv); skips the profile lookup. */
  env?: Record<string, string> | undefined
  /** IDX-68: inherited vars to remove (with `env`; StartOptions.envUnset). */
  envUnset?: readonly string[] | undefined
  /** IDX-69: a user's terminal tab (RPC open): saved and restored across relaunches. Driver PTYs are never saved. */
  persist?: boolean | undefined
}

interface Entry {
  id: string
  /** ticket 1862: new for every entry, kept when its shell is replaced (offsets continue). */
  streamId: string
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
  /** IDX-69 persistence: on for RPC tabs. `cwd` follows the shell; `launch` is what the tab ran (never re-run unasked). */
  persist: boolean
  cwd: string
  launch: TerminalLaunch | undefined
  restored: { savedAt: number; launch?: TerminalLaunch | undefined } | undefined
  saveTimer: ReturnType<typeof setTimeout> | null
  /** IDX-1446: when IDX last launched or resumed an agent CLI in this tab (open with a Claude launch, or Resume / Run again). */
  agentAt?: number | undefined
  /** Last probe said the tty is reading a secret (echo off, canonical): the quit flush skips scrollback too. */
  secret: boolean
  closed: boolean
  /** IDX-1662: the program asked for bracketed paste (ESC[?2004h) and has not turned it off, and when a person last typed in this tab. */
  bracketed?: boolean | undefined
  lastKeyAt?: number | undefined
  /** IDX-1675: the person's current input line, from the bytes their window wrote. */
  line?: InputLine | undefined
  /** IDX-1669: the current shell's readiness for a typed line (ESC[?2004h seen, last output time), and whether the plan's line went in. */
  shellReady?: boolean | undefined
  shellOutAt?: number | undefined
  launchTyped?: boolean | undefined
  typing?: ReturnType<typeof setTimeout> | undefined
  typingDone?: ((typed: boolean) => void) | undefined
  dataL: Set<(d: string) => void>
  inputL: Set<(d: string) => void>
  exitL: Set<(e: PtyExit) => void>
  offData?: (() => void) | undefined
  offExit?: (() => void) | undefined
}

/** Host-owned PTYs. Windows never own a PTY; reopening a live id replays scrollback (spec §4, §8). */
export class TerminalService {
  readonly #deps: TerminalServiceDeps
  readonly #t: TerminalTimings
  readonly #terms = new Map<string, Entry>()
  readonly #pending = new Map<string, { offset: number; chunks: string[] }>()
  readonly #claimed = new Set<string>()
  #flushTimer: ReturnType<typeof setTimeout> | null = null
  #lastFlushAt = 0

  constructor(deps: TerminalServiceDeps) {
    this.#deps = deps
    this.#t = { ...DEFAULT_TIMINGS, ...deps.timings }
  }

  has(id: string): boolean { return this.#terms.has(id) }

  /** Ticket 1977: the tab's shell process. */
  shellPid(id: string): number | undefined { return this.#terms.get(id)?.pty.pid }

  /** ticket 178: plain text of the tab, so Return to chat can read a mode or a prompt before the tab closes. */
  text(id: string): string { return this.#terms.get(id)?.scrollback.snapshot() ?? '' }

  /** IDX-1662: the program in the tab has turned on bracketed paste (the last `ESC[?2004h` / `ESC[?2004l` it printed). */
  acceptsPaste(id: string): boolean { return this.#terms.get(id)?.bracketed === true }

  /** IDX-1662: ms since a person last typed in this tab (a window's keystroke; IDX's own typing and terminal replies do not count); Infinity = never. */
  quietMs(id: string): number {
    const at = this.#terms.get(id)?.lastKeyAt
    return at === undefined ? Infinity : this.#now() - at
  }

  /** IDX-1675: a person's half-typed line is open in this tab (conservative: unsure counts as open). */
  lineOpen(id: string): boolean {
    const l = this.#terms.get(id)?.line
    return l !== undefined && lineOpen(l)
  }

  /** IDX-1662: write on behalf of IDX (a phone message). Same path as `write`, but it never counts as the person typing here. */
  writeAgent(id: string, data: string): void { this.#writeTo(id, data, false) }

  /** IDX-422: the tab came back from a relaunch as a plain shell and has not run its saved command yet (Resume would). */
  restoredPending(id: string): boolean { return this.#terms.get(id)?.restored?.launch !== undefined }

  /** IDX-422: any output of the tab (a chunk); returns the unsubscribe. Used to tell when a hook-less CLI went quiet. */
  listen(id: string, cb: () => void): () => void {
    const e = this.#terms.get(id)
    if (!e) return () => {}
    const l = (): void => cb()
    e.dataL.add(l)
    return () => { e.dataL.delete(l) }
  }

  async open(p: TerminalOpenParams, o: OpenHandleOptions = {}): Promise<TerminalOpenResult> {
    await loginEnvReady() // IDX-96: a shell opened during startup still gets the merged login env
    if (p.terminalId !== undefined) {
      const live = this.#terms.get(p.terminalId)
      if (live) { if (p.scrollbackLines !== undefined) live.scrollback.setMaxLines(p.scrollbackLines); return this.#result(live, true) }
    }
    // IDX-77: the id is fixed before planning, so a handoff knows which tab holds its chat.
    const newId = p.terminalId ?? randomUUID()
    const persist = o.persist === true && this.#deps.store !== undefined
    const saved = persist && p.terminalId !== undefined ? this.#deps.store!.load(p.terminalId, this.#now()) : null
    // IDX-69: a saved tab comes back as a fresh shell in its saved folder; its old command is never re-run here.
    // A tab from before a relaunch whose record is gone (expired, corrupt) is a plain shell too: never auto-run.
    const offerOnly = saved === null && p.restore === true && p.launch !== undefined && p.launch.type !== 'shell'
    const plan: LaunchPlan = saved
      ? { cwd: saved.cwd, profileId: p.profileId, launchLine: undefined, captureClaude: false }
      : offerOnly ? { cwd: p.cwd, profileId: p.profileId, launchLine: undefined, captureClaude: false }
        : await planLaunch(p, this.#launchDeps(), newId)
    const id = newId
    let launch = saved ? saved.launch as TerminalLaunch | undefined : p.launch?.type === 'shell' ? undefined : p.launch
    // IDX-1540: a new Claude tab started in Code Mode keeps that in its launch, so Run again / Resume sets it too.
    if (launch?.type === 'claude' && plan.codeMode === true && launch.codeMode !== true) launch = { ...launch, codeMode: true }
    let e: Entry
    try {
      if (o.env === undefined) this.#deps.checkConsent?.(plan.profileId, p.projectId)
      const { env, unset } = o.env !== undefined ? { env: o.env, unset: o.envUnset ?? [] } : await this.#profileLaunchEnv(plan.profileId)
      const raced = this.#terms.get(id)
      if (raced) return this.#result(raced, true)
      e = this.#spawn(id, p.projectId, plan, env, unset, p.cols, p.rows, undefined, { persist, launch, saved })
      if (p.scrollbackLines !== undefined) e.scrollback.setMaxLines(p.scrollbackLines)
    } catch (err) {
      // IDX-77: a handoff already locked its chat to this tab; a tab that never started must not hold it.
      if (!this.#terms.has(id)) this.#ended(id)
      throw err
    }
    if (offerOnly) e.restored = { savedAt: this.#now(), launch }
    if (persist) this.#write(e) // a tab that never prints still comes back
    return this.#result(e, false)
  }

  /** IDX-69: Run again / Resume on a restored tab: its saved launch, planned now (a handoff pauses the chat first). */
  /** Returns true when it typed a launch line (IDX-1446: only then did an agent start). */
  async rerun(id: string, again = false, replaceShell = false): Promise<boolean> {
    const e = this.#terms.get(id)
    // IDX-375: `again`: a live chat tab can be launched again too (Start this chat over: the CLI refused the chat and the shell is back at its prompt).
    const launch = e?.restored?.launch ?? (again && e?.launch?.type === 'claude-handoff' ? e.launch : undefined)
    if (!e || !launch) return false
    e.restored = undefined
    const plan = await planLaunch({ terminalId: id, projectId: e.projectId, cwd: e.cwd, cols: e.cols, rows: e.rows, launch }, this.#launchDeps(), id)
    if (plan.launchLine === undefined || this.#terms.get(id) !== e) return false
    e.agentAt = this.#now()
    // IDX-1665 / IDX-1667: a restored tab's shell was spawned before the chat was known, or the chat moved to another account since. The shell
    // that types the launch line always has the chat profile's env; one that does not is replaced first.
    if (!(await this.#ensureProfileShell(e, plan.profileId, replaceShell))) return false
    // IDX-68: the restored tab's account env goes on the line, as for a fresh launch.
    const line = withAccountEnv(plan.launchLine, e.unset, Object.fromEntries(Object.entries(e.env).filter(([k]) => ACCOUNTS.nonSecretEnv.includes(k))))
    e.launchTyped = true
    return this.#typeWhenReady(e, e.pty, line)
  }

  /** IDX-1667: THE one place a tab's shell env for a chat's profile is resolved (the profile's env, and the inherited vars it removes). */
  async #profileLaunchEnv(profileId: string | undefined): Promise<{ env: Record<string, string>; unset: readonly string[] }> {
    const env = await this.#deps.profileEnv(profileId)
    const unset = await this.#deps.profileEnvUnset?.(profileId) ?? []
    return { env, unset }
  }

  /**
   * IDX-1667: before an agent CLI line is typed into a live tab, the tab's shell must have the profile's env. If its env (or removed vars)
   * differ, the shell is replaced by one started with them (same tab id, same scrollback). False = the tab went away meanwhile.
   * IDX-1652 `force`: the shell is always replaced, which ends the CLI that runs in it (an account switch of a live terminal chat).
   */
  async #ensureProfileShell(e: Entry, profileId: string | undefined, force = false): Promise<boolean> {
    const want = await this.#profileLaunchEnv(profileId)
    if (this.#terms.get(e.id) !== e) return false
    const key = (r: Record<string, string>): string => JSON.stringify(Object.entries(r).sort())
    const same = key(want.env) === key(e.env) && JSON.stringify([...want.unset].sort()) === JSON.stringify([...e.unset].sort())
    if (same && !force) { e.plan = { ...e.plan, profileId }; return true }
    e.env = want.env
    e.unset = want.unset
    e.plan = { ...e.plan, profileId }
    const old = e.pty
    this.#spawn(e.id, e.projectId, e.plan, e.env, e.unset, e.cols, e.rows, e)
    old.kill()
    return true
  }

  /** Quit: every saved tab is written now (sync) and its shell stopped; records stay for the next launch. */
  shutdown(): void {
    for (const e of [...this.#terms.values()]) {
      this.#terms.delete(e.id)
      this.#saveFinal(e)
      e.closed = true
      this.#dispose(e)
      e.pty.kill()
    }
    this.#pending.clear()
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

  write(id: string, data: string): void { this.#writeTo(id, data, true) }

  #writeTo(id: string, data: string, person: boolean): void {
    const e = this.#terms.get(id)
    if (!e) return
    if (person && isTyping(data)) { e.lastKeyAt = this.#now(); e.line = trackInputLine(e.line ?? emptyLine(), data) }
    writeChunked(e.pty, data)
    for (const l of e.inputL) l(data)
    this.#deps.hooks?.input(id, data)
    this.#deps.activity?.input(id, data)
  }

  /** IDX-116: Claude Code in this tab started (or `/clear`ed into) a conversation: a restored tab resumes that one. */
  claudeSession(id: string, providerSessionId: string): void {
    const e = this.#terms.get(id)
    if (!e || e.launch?.type !== 'claude' || e.launch.resumeId === providerSessionId) return
    e.launch = { ...e.launch, resumeId: providerSessionId }
    this.#scheduleSave(e)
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

  /** IDX-321: Clear terminal. The replay a later window gets and the copy saved for a relaunch start empty; the shell and its program are untouched. */
  clearScrollback(id: string): void {
    const e = this.#terms.get(id)
    if (!e) return
    e.scrollback.clear()
    this.#scheduleSave(e)
  }

  close(id: string): void {
    const e = this.#terms.get(id)
    // A tab the user closed is gone for good, saved output included — also when its shell had already exited.
    if (!e) { this.#deps.store?.delete(id); return }
    this.#terms.delete(id)
    this.#pending.delete(id)
    e.closed = true
    this.#dispose(e)
    if (e.persist) this.#deps.store?.delete(id)
    e.pty.kill()
    // Other windows attached to this terminal must drop it; the PTY's own late exit is ignored (#onExit guard).
    this.#deps.emit('terminal.exit', { terminalId: id, exitCode: null, closed: true })
    this.#ended(id)
  }

  /**
   * IDX-53: what runs in the tab's foreground, so closing it can warn first ("npm is still running"). Null at the prompt,
   * for an exited or unknown tab, or when the probe cannot tell (closing never waits on a failed probe).
   */
  async foreground(id: string): Promise<string | null> {
    const e = this.#terms.get(id)
    const probe = this.#deps.probe
    if (!e || !probe?.foreground) return null
    return probe.foreground(e.pty.pid).catch(() => null)
  }

  /** ticket 1932: true = the tab's shell is at its own prompt (no program runs), false = one runs, null = cannot tell. */
  async atShellPrompt(id: string): Promise<boolean | null> {
    const e = this.#terms.get(id)
    const probe = this.#deps.probe
    if (!e || !probe?.foreground) return null
    return probe.foreground(e.pty.pid).then((name) => name === null, () => null)
  }

  /**
   * ticket 1926: the tabs with a command running now, so a restart can name what it ends. A tab running a chat's own CLI is that chat,
   * not a command (`held` = the tabs chats were handed to).
   */
  async runningCommands(held: ReadonlySet<string> = new Set()): Promise<Array<{ id: string; command: string; projectId: string }>> {
    const agents = new Set(this.agentTabs().map((t) => t.id))
    const tabs = [...this.#terms.values()].filter((e) => !e.closed && !held.has(e.id) && !agents.has(e.id))
    const found = await Promise.all(tabs.map(async (e) => ({ id: e.id, command: await this.foreground(e.id), projectId: e.projectId })))
    return found.flatMap((f) => (f.command === null ? [] : [{ ...f, command: f.command }]))
  }

  /** IDX-67: open PTYs (Settings ▸ Diagnostics). */
  get count(): number { return this.#terms.size }

  /**
   * IDX-1446: the tabs that run an agent CLI (a Claude terminal chat, or a chat handed to its terminal), with their shell's
   * process group. They count in the live-agent memory budget; IDX never stops one. A tab restored as a plain shell that has
   * not run its saved command yet does not count.
   */
  agentTabs(): Array<{ id: string; pid: number }> {
    return this.tabs().filter((t) => t.agentLaunch).map(({ id, pid }) => ({ id, pid }))
  }

  /** IDX-1446: every open tab with its shell pid, whether IDX runs an agent CLI in it, and when it launched one (for the budget). */
  tabs(): Array<{ id: string; pid: number; agentLaunch: boolean; agentAt: number }> {
    const out: Array<{ id: string; pid: number; agentLaunch: boolean; agentAt: number }> = []
    for (const e of this.#terms.values()) {
      if (e.closed) continue
      const agentLaunch = e.restored?.launch === undefined && (e.launch?.type === 'claude' || e.launch?.type === 'claude-handoff')
      out.push({ id: e.id, pid: e.pty.pid, agentLaunch, agentAt: e.agentAt ?? e.createdAt })
    }
    return out
  }
  closeAll(): void { for (const id of [...this.#terms.keys()]) this.close(id) }

  #now(): number { return (this.#deps.now ?? Date.now)() }

  #launchDeps(): LaunchDeps {
    const hooks = this.#deps.hooks
    return hooks ? { ...this.#deps, claudeSettings: () => hooks.settingsPath() } : this.#deps
  }

  #result(e: Entry, reattached: boolean): TerminalOpenResult {
    return {
      terminalId: e.id, replay: e.scrollback.snapshot(), replayEnd: e.total, cols: e.cols, rows: e.rows, reattached, streamId: e.streamId,
      ...(e.restored ? { restored: { savedAt: e.restored.savedAt, ...(e.restored.launch ? { launch: e.restored.launch } : {}) } } : {}),
    }
  }

  #spawn(id: string, projectId: string, plan: LaunchPlan, env: Record<string, string>, unset: readonly string[], cols: number, rows: number, prior: Entry | undefined,
    extra: { persist: boolean; launch: TerminalLaunch | undefined; saved: SavedTerminal | null } = { persist: false, launch: undefined, saved: null }): Entry {
    const home = this.#deps.home ?? homedir()
    const { cwd, missing } = resolveCwd(plan.cwd, home, this.#deps.exists ?? existsSync)
    // IDX-275: an account's HOME (Antigravity) goes only on the launched command's line (env(1)), never on the login shell:
    // a shell started with a foreign HOME would miss the user's rc files and PATH, so `agy` itself would not be found.
    const { HOME: _accountHome, ...withoutHome } = env
    const shellProfileEnv = env[ANTIGRAVITY.agentEnv] === ANTIGRAVITY.agentValue ? withoutHome : env
    const ptyEnv = buildPtyEnv({ base: this.#deps.baseEnv ?? process.env, projectEnv: loadEnvFile(cwd), profileEnv: shellProfileEnv, unset, projectPath: plan.cwd, terminalId: id })
    // `claude` typed here is never a child of another Claude Code session, and keeps its transcript (13 Oct).
    scrubClaudeSessionEnv(ptyEnv)
    // IDX-116: the tab's hook token (headers of IDX's HTTP hooks read it from the env; never on a command line).
    if (this.#deps.hooks?.settingsPath()) ptyEnv.IDX_HOOK_TOKEN = this.#deps.hooks.tokenFor(id)
    // Spawned at the caller's (or last-known) size: never 80x24 by default (Yantra Bug #7).
    const pty = this.#deps.spawn({ file: this.#deps.shell ?? TERMINAL.defaultShell, args: ['--login'], cwd, cols, rows, env: ptyEnv })
    const now = this.#now()
    const e: Entry = prior ?? {
      id, streamId: randomUUID(), projectId, plan, env, unset, cols, rows, pty,
      scrollback: new ScrollbackBuffer(this.#t.scrollbackLines, TERMINAL.maxPartialLineChars),
      total: 0, createdAt: now, retried: false, watch: undefined, timers: [],
      persist: extra.persist, cwd, launch: extra.launch, saveTimer: null, secret: false, closed: false,
      restored: extra.saved ? { savedAt: extra.saved.savedAt, ...(extra.saved.launch ? { launch: extra.saved.launch as TerminalLaunch } : {}) } : undefined,
      dataL: new Set(), inputL: new Set(), exitL: new Set(),
    }
    e.pty = pty
    e.createdAt = now
    e.shellReady = false
    e.shellOutAt = undefined
    this.#terms.set(id, e)
    if (extra.saved && !prior) {
      // Old output first (dimmed, cursor/mode sequences stripped), then the divider; the new shell prints below.
      this.#push(e, renderRestored(extra.saved.scrollback) + restoreDivider(extra.saved.savedAt, now))
    }
    if (missing && !prior) {
      this.#push(e, `\r\n\x1b[31mDirectory not found:\x1b[0m ${plan.cwd}\r\nOpened in your home folder instead.\r\n\r\n`)
    }
    e.offData?.()
    e.offExit?.()
    const dataSub = pty.onData((d) => {
      // A replaced or closed pty must not write into the tab that took its place, or into one that is already gone.
      if (e.pty !== pty || this.#terms.get(id) !== e) return
      e.shellOutAt = Date.now()
      if (d.includes('\x1b[?2004h')) e.shellReady = true
      this.#push(e, d); this.#deps.activity?.output(e.id, d.length, d)
    })
    const exitSub = pty.onExit((x) => this.#onExit(e, pty, x))
    e.offData = () => { dataSub.dispose() }
    e.offExit = () => { exitSub.dispose() }
    // IDX-1669: the plan's line is typed ONCE per tab. A replaced shell (quick-death retry, a shell swapped for the chat's account) never
    // types it again: a second copy was what the person saw, cut off, with Claude never started. Run again / Resume types through rerun().
    if (plan.launchLine !== undefined && e.launchTyped !== true) {
      const line = withAccountEnv(plan.launchLine, unset, Object.fromEntries(Object.entries(env).filter(([k]) => ACCOUNTS.nonSecretEnv.includes(k))))
      e.launchTyped = true
      this.#typeWhenReady(e, pty, line)
    }
    if (plan.captureClaude && e.watch === undefined) {
      const w = watchClaudeSessionId({
        sessionsDir: this.#deps.sessionsDir ?? join(home, CLAUDE_SESSION_POLL.sessionsSubdir),
        cwd: plan.cwd, startedAt: now, claimed: this.#claimed, ...this.#t.claudePoll,
      })
      e.watch = w
      void w.result.then((sid) => {
        if (sid === null || this.#terms.get(id) !== e) return
        // A restored `claude` tab offers Resume of this very conversation, not a new one.
        if (e.launch?.type === 'claude') { e.launch = { ...e.launch, resumeId: sid }; this.#scheduleSave(e) }
        this.#deps.onClaudeSession?.(id, sid)
        this.#deps.emit('terminal.claudeSession', { terminalId: id, providerSessionId: sid })
      })
    }
    return e
  }

  /**
   * IDX-1669: types an agent line into this shell once it is ready for it: it turned on bracketed paste (zsh's line editor is up), or it
   * printed and then went quiet for `launchSettleMs`; never before `launchDelayMs`, at the latest `launchReadyMaxMs` after the shell
   * started. One pending line per tab (a newer one replaces it); nothing is typed into a shell that was replaced or closed meanwhile.
   */
  #typeWhenReady(e: Entry, pty: PtyLike, line: string): Promise<boolean> {
    if (e.typing) { clearTimeout(e.typing); e.timers = e.timers.filter((t) => t !== e.typing); e.typing = undefined; e.typingDone?.(false) }
    const started = Date.now()
    let done: (typed: boolean) => void = () => undefined
    const result = new Promise<boolean>((r) => { done = r })
    e.typingDone = done
    const tick = (): void => {
      e.typing = undefined
      if (e.pty !== pty || this.#terms.get(e.id) !== e || e.closed) { done(false); return }
      const now = Date.now()
      const waited = now - started
      const settled = e.shellOutAt !== undefined && now - e.shellOutAt >= this.#t.launchSettleMs
      if (waited < this.#t.launchReadyMaxMs && !(waited >= this.#t.launchDelayMs && (e.shellReady === true || settled))) {
        e.typing = setTimeout(tick, this.#t.launchPollMs)
        e.timers.push(e.typing)
        return
      }
      e.typingDone = undefined
      const typed = this.#shortLine(e.id, line)
      pty.write(`${typed}\r`)
      if (/(?:^|[ ;])command claude(?: |$)/.test(line) && this.#deps.hooks?.settingsPath()) {
        try { this.#deps.onAgentTyped?.(e.id) } catch { /* a listener never breaks the terminal */ }
      }
      done(true)
    }
    e.typing = setTimeout(tick, Math.min(this.#t.launchDelayMs, this.#t.launchPollMs))
    e.timers.push(e.typing)
    return result
  }

  /** IDX-1669: a long line goes into `<launchDir>/<tab id>.sh` (owner-only) and the tab is given `. '<file>'`; a short one, or no folder, as is. */
  #shortLine(id: string, line: string): string {
    const dir = this.#deps.launchDir
    if (dir === undefined || line.length <= TERMINAL.launchScriptOverChars) return line
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const file = join(dir, `${id.replace(/[^A-Za-z0-9-]/g, '')}.sh`)
      writeFileSync(file, `${line}\n`, { mode: 0o600 })
      return `. ${shellQuote(file)}`
    } catch {
      return line // a folder that cannot be written: the long line still works, it is only longer on screen
    }
  }

  #dropLaunchFile(id: string): void {
    const dir = this.#deps.launchDir
    if (dir === undefined) return
    try { rmSync(join(dir, `${id.replace(/[^A-Za-z0-9-]/g, '')}.sh`), { force: true }) } catch { /* already gone */ }
  }

  #push(e: Entry, d: string): void {
    const offset = e.total
    e.total += d.length
    for (const m of d.matchAll(/\x1b\[\?2004([hl])/g)) e.bracketed = m[1] === 'h'
    e.scrollback.append(d)
    for (const l of e.dataL) l(d)
    const p = this.#pending.get(e.id)
    if (p) p.chunks.push(d)
    else this.#pending.set(e.id, { offset, chunks: [d] })
    if (!this.#flushTimer) {
      // IDX-254: output after a quiet spell (a keystroke's echo, a prompt) leaves on the next tick instead of waiting a whole
      // flush window (+16 ms on every key); a burst still leaves as one event per window, so event rate is unchanged.
      const wait = Math.max(0, this.#t.flushMs - (Date.now() - this.#lastFlushAt))
      this.#flushTimer = setTimeout(() => { this.#flushTimer = null; this.#flush() }, wait)
    }
    this.#scheduleSave(e)
  }

  /** At most one save per `persistDebounceMs` while output flows (never starved by a chatty `tail -f`). */
  #scheduleSave(e: Entry): void {
    if (!e.persist || e.saveTimer !== null || e.closed) return
    e.saveTimer = setTimeout(() => { e.saveTimer = null; void this.#saveProbed(e) }, this.#t.persistDebounceMs)
  }

  /** Debounced save: asks the tty first (cwd after `cd`; a password being typed keeps the last safe copy). */
  async #saveProbed(e: Entry): Promise<void> {
    const probe = this.#deps.probe
    if (probe) {
      const pid = e.pty.pid
      const [cwd, secret] = await Promise.all([probe.cwd(pid).catch(() => null), probe.secretInput(pid).catch(() => false)])
      if (e.closed) return // closed (and its record deleted) while probing: never resurrect it
      if (cwd) e.cwd = cwd
      e.secret = secret
    }
    this.#write(e)
  }

  #saveFinal(e: Entry): void {
    if (!e.persist) return
    if (e.saveTimer !== null) { clearTimeout(e.saveTimer); e.saveTimer = null }
    this.#write(e)
  }

  #write(e: Entry): void {
    const store = this.#deps.store
    if (!store || !e.persist || e.closed) return
    const scrollback = e.scrollback.snapshot()
    // Secrets: while the shell is at a password prompt nothing new is written; the previous (pre-prompt) copy stays.
    if (e.secret || looksLikePasswordPrompt(scrollback.slice(-TERMINAL.persistPromptTailChars))) return
    try {
      store.save({ id: e.id, projectId: e.projectId, cwd: e.cwd, ...(e.launch ? { launch: e.launch } : {}), savedAt: this.#now(), scrollback })
    } catch {
      // Disk full / permissions: the live terminal is unaffected; the next save tries again.
    }
  }

  #flush(): void {
    this.#lastFlushAt = Date.now()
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
    this.#saveFinal(e) // an exited tab stays a tab: its output comes back with a fresh shell next launch
    this.#terms.delete(e.id)
    this.#dispose(e)
    this.#deps.emit('terminal.exit', { terminalId: e.id, exitCode: x.exitCode, ...(x.signal === undefined ? {} : { signal: x.signal }) })
    for (const l of e.exitL) l(x)
    this.#ended(e.id)
  }

  #ended(id: string): void {
    this.#dropLaunchFile(id)
    this.#deps.hooks?.forget(id)
    this.#deps.activity?.forget(id)
    try { this.#deps.onEnded?.(id) } catch { /* a listener never breaks the terminal */ }
  }

  #dispose(e: Entry): void {
    try { e.offData?.() } catch { /* the pty is already gone */ }
    try { e.offExit?.() } catch { /* the pty is already gone */ }
    e.offData = undefined
    e.offExit = undefined
    e.watch?.cancel()
    for (const t of e.timers) clearTimeout(t)
    e.timers = []
    e.typing = undefined
    e.typingDone?.(false)
    e.typingDone = undefined
    if (e.saveTimer !== null) { clearTimeout(e.saveTimer); e.saveTimer = null }
  }
}

/**
 * IDX-115: a large paste goes to the PTY in slices, so the shell's line discipline (and a TUI reading it) is never handed
 * megabytes in one write; node-pty queues the slices in order.
 */
export function writeChunked(pty: Pick<PtyLike, 'write'>, data: string, max: number = TERMINAL.writeChunkChars): void {
  if (data.length <= max) { pty.write(data); return }
  for (let i = 0; i < data.length; i += max) {
    let end = Math.min(i + max, data.length)
    // Never split a surrogate pair across two writes.
    const c = data.charCodeAt(end - 1)
    if (end < data.length && isHighSurrogate(c)) end--
    pty.write(data.slice(i, end))
    i = end - max
  }
}

/** A UTF-16 lead surrogate (its pair follows): the slice would end mid-character. */
function isHighSurrogate(code: number): boolean {
  return code >= HIGH_SURROGATE_START && code < LOW_SURROGATE_START
}
const HIGH_SURROGATE_START = '\uD800'.charCodeAt(0)
const LOW_SURROGATE_START = '\uDC00'.charCodeAt(0)
