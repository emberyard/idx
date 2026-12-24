import { randomUUID } from 'node:crypto'
import { editPathsOf, editsAutoAllowed } from '@idx/protocol/safe-path'
import { EventEmitter } from 'node:events'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, extname, isAbsolute, join } from 'node:path'
import { ACP_TURN, resolvedChangePath, takeFileMentions, unreadablePictures } from '@idx/protocol'
import { buildBundle } from '@idx/protocol/send-bundle'
import { ACP_TURN, CHAT_SYNC, GEMINI_CLI, GEMINI_ERRORS, GEMINI_TERMINAL, INTERRUPT, MODELS, refusalMessage, safeModelId } from '@idx/protocol/config'
import { agentPathInside } from '@idx/protocol/safe-path'
import { AlwaysAllowMemory } from '@idx/protocol/command-steps'
import { diagnoseStart, startNoOutputMs } from '@idx/protocol/config-start-failure'
import type {
  CommandInfo, DriverEvents, DriverMessage, DriverPermission, FileChange, IdxPermissionMode, ModelOption, Part,
  PermissionAnswer, ResumeOptions, SendInput, SessionDriver, SessionStatus, StartOptions,
} from '@idx/protocol/driver'
import { acpMcpServers } from '@idx/protocol/driver'
import type { DriverStop } from '@idx/protocol/driver'
import { AcpClosedError, AcpConnection, AcpRequestError, realAcpSpawn, type AcpSpawn } from './acp-connection.js'
import { AcpTerminals, type AcpTerminal, type TerminalSpawn } from './acp-terminals.js'
import { ACP_MODE, aggregateChanges, fileChanges, geminiFailureText, geminiToolName, isUntrustedFolderError, permissionOutcome, planAsTodos, planFileText, presentTool, toolOutput } from './acp-map.js'
import type {
  AcpContentBlock, AcpInitializeResult, AcpModelInfo, AcpPermissionOutcome, AcpPromptResult, AcpRequestPermission,
  AcpSessionSetup, AcpSessionUpdate, AcpToolCall,
} from './acp-types.js'
import { thoughtSeparator } from './thought-join.js'
import { decodeProviderId, encodeProviderId } from './backends.js'
import { isAutoModel } from '@idx/protocol/model-names'

export interface GeminiAcpDeps {
  /** The `gemini` executable to spawn (host: the resolved path, Settings override first). */
  geminiPath: () => string | Promise<string>
  spawn?: AcpSpawn | undefined
  /** Env the CLI inherits under the profile env (host: process.env). */
  baseEnv?: Record<string, string | undefined> | undefined
  clientVersion?: string | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  profileModelFor?: ((sessionId: string) => string | undefined) | undefined
  /**
   * IDX-97: model ids the user typed for this chat's account (not in the CLI's list yet). They are passed exactly like
   * a listed model (ACP session/set_model, which gemini 0.63 and 0.64 accept as any string); nothing else unlisted ever is.
   */
  customModelsFor?: ((sessionId: string) => readonly string[]) | undefined
  handshakeTimeoutMs?: number | undefined
  replayQuietMs?: number | undefined
  quietHintMs?: number | undefined
  /** Overrides `ACP_TURN.cancelGraceMs` in tests. */
  cancelGraceMs?: number | undefined
  /** Overrides `ACP_TURN.settleWaitMs` in tests. */
  settleWaitMs?: number | undefined
  /** File writes the agent routes through the client (ACP fs/write_text_file); injectable for tests. */
  writeTextFile?: ((path: string, content: string) => Promise<void>) | undefined
  readImage?: ((path: string) => Promise<{ data: string; mimeType: string }>) | undefined
  isFile?: ((path: string) => Promise<boolean>) | undefined
  /**
   * IDX-238: Labs ▸ "Gemini runs commands through IDX". Asked when a CLI starts (the `terminal` capability it is told) and again when the
   * CLI asks for a command, so the switch works without a restart. Absent = off.
   */
  terminalsAllowed?: (() => boolean) | undefined
  /** IDX-238: test seam for the commands the CLI asks IDX to run. */
  terminalSpawn?: TerminalSpawn | undefined
  /** IDX-238: how long a reply the CLI began on its own may stay silent before it counts as finished (ms). */
  ambientQuietMs?: number | undefined
}

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const defaultReadImage = async (path: string) => ({ data: (await readFile(path)).toString('base64'), mimeType: IMAGE_MIME[extname(path).toLowerCase()] ?? 'image/png' })
const defaultWrite = async (path: string, content: string) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content, 'utf8') }
const defaultIsFile = async (path: string) => { try { return (await stat(path)).isFile() } catch { return false } }
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const MODE_ECHO = new RegExp(GEMINI_CLI.modeEchoPattern)
/** A run of the CLI's verbose part markers (`[Thought: true][Function Call: glob]`): never reply text. */
const PART_MARKERS = new RegExp(`(?:${GEMINI_CLI.partMarkerPattern})+`, 'g')
/** `text` without the CLI's part markers ('' when that is all it was). */
export const withoutPartMarkers = (text: string): string => (text.includes('[') ? text.replace(PART_MARKERS, '') : text)

interface Turn {
  startedAt: number
  open: DriverMessage | undefined
  tools: Map<string, AcpToolCall>
  toolCount: number
  /** ticket 243: the turn's checklist step (stable id and time). */
  planId?: string | undefined
  planTs?: number | undefined
  changes: FileChange[]
  /** ticket 269: files written this turn (path to new text): the plan Gemini wrote before exit_plan_mode comes from here. */
  written: Map<string, string>
  interrupted: boolean
  /** The person's own Stop ended it (a redirect also interrupts, and writes no "Stopped" row). */
  stopped?: boolean
  quiet: ReturnType<typeof setTimeout> | undefined
  endTimer: ReturnType<typeof setTimeout> | undefined
  done: Promise<void>
  /**
   * IDX-238: set for a reply the CLI began on its own (no `session/prompt` is running): it has no prompt result, so it ends after a quiet
   * moment. `silent` = nothing visible happened yet (a late update for a tool of the last turn), so the chat does not turn Working for it.
   */
  ambient?: { silent: boolean; timer: ReturnType<typeof setTimeout> | undefined; resolve: () => void } | undefined
}
interface PendingPermission { options: AcpRequestPermission['options']; tool: string; command: string | null; resolve(o: AcpPermissionOutcome): void }

/**
 * IDX-38: Gemini CLI over the Agent Client Protocol (`gemini --acp`). Implements the shared SessionDriver contract,
 * so the chat view renders Gemini exactly like Claude: streamed text/thinking, tool steps with results,
 * approve/deny cards, plan mode, stop, resume (session/load), usage, model and mode switching.
 */
export class GeminiAcpDriver implements SessionDriver {
  readonly kind = 'gemini' as const
  readonly sessionId: string
  readonly events = new EventEmitter<DriverEvents>()
  readonly #d: GeminiAcpDeps
  #status: SessionStatus = 'idle'
  #conn: AcpConnection | null = null
  /** IDX-551: the connection of the start in progress (kept after an exit tears `#conn` down), read to say why the start failed. */
  #openConn: AcpConnection | null = null
  #acpSessionId: string | undefined
  #providerSessionId: string | undefined
  #cwd = ''
  /** IDX-1366: the folders Gemini's file writes may land in (the chat's folder, Gemini's own scratch folder). */
  #writeRoots: string[] = []
  #model: string | undefined
  #mode: IdxPermissionMode = 'ask'
  #models: AcpModelInfo[] = []
  /** IDX-98: the session mode ids gemini reported (`session/new|load` → modes.availableModes). */
  #modes: string[] = []
  #currentModel: string | undefined
  #commands: CommandInfo[] = []
  #version = ''
  #turn: Turn | null = null
  /** Settles when the last `session/prompt` is answered, also after the turn was ended here; null once it has. */
  #inflight: Promise<void> | null = null
  #permissions = new Map<string, PendingPermission>()
  #replaying = false
  #replayTimer: ReturnType<typeof setTimeout> | undefined
  /** Resolves when the session/load replay is over (a send waits for it, so no replayed row can land in its turn). */
  #replayDone: Promise<void> = Promise.resolve()
  #replayEnded: () => void = () => undefined
  #stopping = false
  #lastEditTool = ''
  #totalTokens = 0
  /** IDX-238: commands the CLI asked IDX to run (Labs switch); undefined when the CLI was told it cannot. */
  #terminals: AcpTerminals | undefined
  /** IDX-238: the tools of the turn that just ended, so a late `tool_call_update` still finds its call. */
  #prevTools = new Map<string, AcpToolCall>()
  /** gemini tools the user chose "always" for in this chat (IDX answers their later requests). */
  /** IDX-660: "Always allow" remembers a shell command's patterns (aws ec2 describe-*), any other tool by name; `alwaysScope` labels it. */
  #alwaysAllowed = new AlwaysAllowMemory()
  #shipHold: ((tool: string, input: unknown) => string | null) | undefined
  /** IDX-1411: the host's ship-hold check; a held request is never answered from the Always memory or an auto-approve rule. */
  setShipHold(check: (tool: string, input: unknown) => string | null): void { this.#shipHold = check }
  #shipHeld(tool: string, input: unknown): boolean {
    if (!this.#shipHold) return false
    try { return this.#shipHold(tool, input) !== null } catch { return true }
  }
  /** Auto-approval IDX does itself when gemini refuses autoEdit/yolo (untrusted folder). */
  #emulate: 'none' | 'edits' | 'all' = 'none'

  constructor(sessionId: string, deps: GeminiAcpDeps) {
    this.sessionId = sessionId
    this.#d = deps
  }

  /** IDX-357: takes `SendInput.context` (sent as its own text block before the prompt). */
  readonly acceptsContext = true
  get status(): SessionStatus { return this.#status }
  get providerSessionId(): string | undefined { return this.#providerSessionId }
  get running(): boolean { return this.#conn !== null && !this.#conn.closed }

  async start(opts: StartOptions): Promise<void> { await this.#launch(opts, undefined) }

  async resume(opts: ResumeOptions): Promise<void> {
    if (opts.fork === true) {
      const message = 'Gemini sessions cannot be forked from IDX (gemini --acp has no session/fork).'
      this.events.emit('failure', { message, code: 'unsupported' })
      throw new Error(message)
    }
    const id = /^(agy|gemini):/.test(opts.providerSessionId) ? decodeProviderId(opts.providerSessionId) : { backend: 'gemini' as const, id: opts.providerSessionId }
    if (id.backend !== 'gemini') throw new Error('This chat was started in Antigravity (agy); open it in the terminal instead.')
    await this.#launch(opts, id.id)
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.#require()
    // Live chat, 4 Nov 2026: a message sent while session/load was still replaying got the old history as its reply.
    await this.#replayDone
    const conn = this.#require()
    if (this.#turn?.ambient) this.#endAmbient(this.#turn) // IDX-238: the CLI's own reply gives way to the person's message
    if (this.#turn) {
      if (input.redirect === true) await this.interrupt({ redirect: true })
      await this.#turn?.done
    }
    // A turn ended on this side (Stop, then the cancel grace ran out) may still be open on the CLI: wait for its answer first, or its
    // late text lands in this reply.
    if (this.#inflight) {
      conn.notify('session/cancel', { sessionId: this.#acpSessionId })
      let t: ReturnType<typeof setTimeout> | undefined
      await Promise.race([this.#inflight, new Promise<void>((r) => { t = setTimeout(r, this.#d.settleWaitMs ?? ACP_TURN.settleWaitMs); t.unref?.() })])
      if (t) clearTimeout(t)
      this.#inflight = null
      if (this.#turn?.ambient) this.#endAmbient(this.#turn)
    }
    const now = this.#d.now ?? Date.now
    const messageId = (this.#d.newId ?? randomUUID)()
    // IDX-1626: messages sent together keep their own row and pictures; one prompt reads them in order.
    const prompt = await buildBundle(input, (text, imgs) => this.#promptBlocks(text, imgs))
    const rowIds = prompt.items.map((_, i) => (i === 0 ? messageId : (this.#d.newId ?? randomUUID)()))
    prompt.items.forEach((item, i) => {
      const parts: Part[] = [{ type: 'text', text: item.text }, ...item.imagePaths.map((path) => ({ type: 'image' as const, path }))]
      if (prompt.unread[i]!.length > 0) parts.push({ type: 'notice', kind: 'info', title: unreadablePictures(prompt.unread[i]!), tone: 'warning' })
      this.events.emit('message', { id: rowIds[i]!, sessionId: this.sessionId, role: 'user', ts: now(), parts })
    })
    // IDX-357: the commands the user ran with `!` go ahead of the text as their own block; the chat shows only the text.
    if (input.context) prompt.blocks.unshift({ type: 'text', text: input.context })
    let finish: () => void = () => undefined
    const turn: Turn = {
      startedAt: now(), open: undefined, tools: new Map(), toolCount: 0, changes: [], written: new Map(), interrupted: false, quiet: undefined, endTimer: undefined,
      done: new Promise<void>((r) => { finish = r }),
    }
    this.#turn = turn
    this.#setStatus('working')
    this.#armQuiet(turn)
    const open: Promise<void> = conn.request<AcpPromptResult>('session/prompt', { sessionId: this.#acpSessionId, prompt: prompt.blocks }).then(
      (result) => this.#endTurn(turn, result, undefined),
      (err: unknown) => this.#endTurn(turn, undefined, err),
    ).finally(() => { if (this.#inflight === open) this.#inflight = null; finish() })
    this.#inflight = open
    return { messageId }
  }

  async interrupt(opts?: { redirect?: boolean }): Promise<void> {
    const turn = this.#turn
    if (!turn || !this.#conn) return
    turn.interrupted = true
    if (opts?.redirect !== true) turn.stopped = true
    this.#cancelPermissions()
    this.#conn.notify('session/cancel', { sessionId: this.#acpSessionId })
    this.#armEnd(turn, this.#d.cancelGraceMs ?? ACP_TURN.cancelGraceMs)
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    const p = this.#permissions.get(permissionId)
    if (!p) return
    this.#permissions.delete(permissionId)
    if (answer.decision === 'always') this.#alwaysAllowed.remember(p.tool, p.command)
    p.resolve(permissionOutcome(p.options, answer))
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? 'cancelled' : answer.decision })
    if (this.#turn && this.#permissions.size === 0) this.#setStatus('working')
  }

  /**
   * ticket 166: a model the chat is asked to switch to is either applied or refused out loud (a throw), so the host never
   * records a chip value the CLI did not take. Before the CLI runs it is only remembered (applied at launch).
   */
  async setModel(model: string | undefined): Promise<void> {
    this.#model = model
    if (!this.running || model === undefined) return
    if (!(await this.#applyModel(model))) {
      this.#model = this.#currentModel
      throw new Error(`Gemini kept ${this.#currentModel ?? 'its current model'}; it did not accept "${model}".`)
    }
  }

  /** session/set_model; false (with a status detail) when this CLI lists no such model or refuses it. */
  async #applyModel(model: string): Promise<boolean> {
    if (model === this.#currentModel) return true
    if (this.#models.length > 0 && !this.#allowed(model)) {
      this.events.emit('status', { status: this.#status, detail: `Gemini has no model "${model}"; kept ${this.#currentModel ?? 'its default'}.` })
      return false
    }
    try {
      await this.#conn!.request('session/set_model', { sessionId: this.#acpSessionId, modelId: model }, this.#handshakeMs())
      this.#currentModel = model
      return true
    } catch (e) {
      this.events.emit('status', { status: this.#status, detail: `Gemini kept its current model: ${errMsg(e)}` })
      return false
    }
  }

  async setMode(mode: IdxPermissionMode): Promise<void> {
    this.#mode = mode
    if (this.running) await this.#applyMode()
  }

  /** Gemini models offered by the running CLI (`session/new` → models); [] before it has started. */
  async supportedModels(): Promise<ModelOption[]> {
    return this.#models.map((m) => ({ value: m.modelId, displayName: m.name, description: m.description ?? '', supportsAutoMode: false }))
  }

  /** IDX-98: gemini's own session mode ids (`availableModes`); [] before it has started. */
  async supportedModes(): Promise<string[]> { return [...this.#modes] }

  /** Slash commands the CLI advertised (`available_commands_update`). */
  async supportedCommands(): Promise<CommandInfo[]> { return this.#commands }

  async stop(): Promise<void> {
    const conn = this.#conn
    if (!conn) return
    this.#stopping = true
    this.#cancelPermissions()
    if (this.#turn) this.#closeOpen(this.#turn) // the reply so far is kept: after this only the stored rows remain
    this.#teardown()
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), GEMINI_CLI.killGraceMs)
    t.unref?.()
    this.#setStatus('idle')
    // IDX-157: stop means gone: wait for the exit (SIGKILL after the grace), bounded so a stuck fake never hangs a stop.
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, GEMINI_CLI.killGraceMs + GEMINI_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }

  // ---- launch ----

  async #launch(opts: StartOptions, loadId: string | undefined): Promise<void> {
    this.#mode = opts.mode
    if (opts.model !== undefined) this.#model = opts.model
    if (this.running && (loadId === undefined || loadId === this.#acpSessionId)) {
      // Same live process (e.g. the host relaunching after a failed turn): nothing to restart.
      this.#setStatus('idle')
      return
    }
    if (this.#conn) await this.stop()
    this.#stopping = false
    try {
      this.#openConn = null
      await this.#open(opts, loadId)
    } catch (err) {
      const raw = errMsg(err)
      const open = this.#openConn
      const diag = open ? diagnoseStart({ cli: 'Gemini', frames: open.framesSeen, junk: open.junkLines, stderr: open.stderrTail, timedOut: err instanceof AcpClosedError && err.timedOut, exited: err instanceof AcpClosedError && !err.timedOut, noOutputMs: startNoOutputMs(process.env) }) : null
      const { text, cause } = diag ? { text: diag, cause: undefined } : geminiFailureText(raw, err instanceof AcpRequestError ? err.code : undefined)
      this.events.emit('failure', { message: text, code: cause ?? (err instanceof AcpClosedError ? 'exited' : undefined) })
      const conn = this.#conn
      this.#teardown()
      conn?.kill('SIGKILL')
      this.#setStatus('error')
      throw new Error(text)
    }
  }

  async #open(opts: StartOptions, loadId: string | undefined): Promise<void> {
    const file = await this.#d.geminiPath()
    const model = this.#model ?? this.#d.profileModelFor?.(this.sessionId)
    const env: Record<string, string> = {}
    const base: Record<string, string | undefined> = { ...(this.#d.baseEnv ?? {}) }
    for (const k of opts.envUnset ?? []) delete base[k] // IDX-68: inherited vars that would outrank the account
    for (const [k, v] of Object.entries({ ...base, ...opts.profileEnv })) if (typeof v === 'string') env[k] = v
    // gemini is a `#!/usr/bin/env node` script: its own bin dir (nvm/Homebrew keep node beside it) leads PATH, so a
    // Finder-launched app with launchd's thin PATH still finds the right node.
    env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
    // The model is applied after session/new, and only if this CLI lists it: an alias from another CLI (e.g. Claude's
    // "opus" kept on a draft) must never reach Google as `--model opus`.
    const args = [...GEMINI_CLI.acpArgs]
    const proc = (this.#d.spawn ?? realAcpSpawn)(file, args, { cwd: opts.cwd, env })
    this.#cwd = opts.cwd
    // IDX-1366: the same folders Gemini itself lets its file tools use: the chat's folder (the project or its own working copy) and
    // its project scratch folder `<GEMINI_CLI_HOME or HOME>/.gemini/tmp/<slug>`, where plan mode writes the plan (IDX-269).
    const geminiHome = env.GEMINI_CLI_HOME?.trim() || env.HOME?.trim() || homedir()
    this.#writeRoots = [opts.cwd, join(geminiHome, CHAT_SYNC.gemini.dir, CHAT_SYNC.gemini.tmpDir)]
    const conn = new AcpConnection(proc, {
      request: (m, p) => this.#onRequest(m, p),
      notification: (m, p) => this.#onNotification(m, p),
      exit: (x) => this.#onExit(conn, x),
    })
    this.#conn = conn
    this.#openConn = conn
    const ms = this.#handshakeMs()
    const first = Math.min(ms, startNoOutputMs(process.env)) // IDX-551: silence on the first answer is a hang
    // IDX-238: the commands Gemini asks for run through IDX only while the Labs switch is on (read here, and again per request).
    const terminals = this.#d.terminalsAllowed?.() === true
    this.#terminals = terminals ? new AcpTerminals({
      cwd: () => this.#cwd, env: () => Object.fromEntries(Object.entries(base).filter((e): e is [string, string] => typeof e[1] === 'string')),
      spawn: this.#d.terminalSpawn, now: this.#d.now, onExit: (t) => this.#terminalEnded(t),
    }) : undefined
    const init = await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: GEMINI_CLI.acpProtocolVersion,
      // Writes inside the project come to IDX (fs/write_text_file) so turn snapshots see the old content first.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: true }, terminal: terminals },
      clientInfo: { name: 'idx', title: 'IDX', version: this.#d.clientVersion ?? '0' },
    }, first)
    this.#version = init.agentInfo?.version ?? ''
    let setup: AcpSessionSetup
    if (loadId !== undefined) {
      if (init.agentCapabilities?.loadSession !== true) throw new Error('This Gemini CLI cannot reopen chats (no session/load); update it with `npm i -g @google/gemini-cli`.')
      this.#replaying = true
      this.#replayDone = new Promise<void>((r) => { this.#replayEnded = r })
      // IDX-77: known before the request, so updates that arrive with (or before) the response match this session.
      this.#acpSessionId = loadId
      setup = await conn.request<AcpSessionSetup>('session/load', { sessionId: loadId, cwd: opts.cwd, mcpServers: acpMcpServers(opts.idxServer) }, ms)
      // The transcript replay streams around the response; IDX already has it, so it is dropped until the CLI is quiet.
      this.#armReplay()
    } else {
      setup = await conn.request<AcpSessionSetup>('session/new', { cwd: opts.cwd, mcpServers: acpMcpServers(opts.idxServer) }, ms)
      if (typeof setup.sessionId !== 'string') throw new Error('gemini --acp returned no session id')
      this.#acpSessionId = setup.sessionId
    }
    this.#models = setup.models?.availableModels ?? []
    this.#modes = (setup.modes?.availableModes ?? []).map((m) => m.id)
    this.#currentModel = setup.models?.currentModelId
    this.#providerSessionId = encodeProviderId('gemini', this.#acpSessionId)
    this.events.emit('providerSession', { providerSessionId: this.#providerSessionId })
    await this.#applyMode(setup.modes?.currentModeId)
    if (model !== undefined && this.#currentModel !== model) {
      // The init event below carries the model the CLI really runs: the host shows that, never a refused pick.
      if (!(await this.#applyModel(model))) this.#model = undefined
    }
    this.events.emit('init', {
      providerSessionId: this.#providerSessionId, model: this.#currentModel ?? model ?? '', permissionMode: this.#mode,
      claudeCodeVersion: this.#version, slashCommands: this.#commands.map((c) => c.name), terminalSlashCommands: [], capabilities: [],
    })
    this.#setStatus('idle')
  }

  async #applyMode(current?: string): Promise<void> {
    const want = ACP_MODE[this.#mode]
    this.#emulate = 'none'
    if (want.modeId !== current) {
      try {
        await this.#conn!.request('session/set_mode', { sessionId: this.#acpSessionId, modeId: want.modeId }, this.#handshakeMs())
      } catch (e) {
        if (isUntrustedFolderError(errMsg(e)) && (want.modeId === 'autoEdit' || want.modeId === 'yolo')) {
          // gemini keeps `default` (asks) in an untrusted folder; IDX answers those asks itself, so the chosen mode holds.
          await this.#conn!.request('session/set_mode', { sessionId: this.#acpSessionId, modeId: 'default' }, this.#handshakeMs()).catch(() => undefined)
          this.#emulate = want.modeId === 'yolo' ? 'all' : 'edits'
        } else {
          this.events.emit('status', { status: this.#status, detail: `Gemini kept its current mode: ${errMsg(e)}` })
          return
        }
      }
    }
    if (want.detail !== undefined) this.events.emit('status', { status: this.#status, detail: want.detail })
  }

  async #promptBlocks(text: string, images: string[]): Promise<{ blocks: AcpContentBlock[]; unread: string[] }> {
    const isFile = this.#d.isFile ?? defaultIsFile
    // The composer appends file attachments as `@/abs/path`; send existing ones as ACP resource links.
    const { body, mentions } = await takeFileMentions(text, isFile)
    const links: AcpContentBlock[] = mentions.map((h) => ({ type: 'resource_link', uri: h.uri, name: h.name }))
    const blocks: AcpContentBlock[] = [{ type: 'text', text: links.length > 0 ? body.trimEnd() : text }, ...links]
    const read = this.#d.readImage ?? defaultReadImage
    const unread: string[] = []
    for (const p of images) {
      try { blocks.push({ type: 'image', ...(await read(p)) }) } catch { unread.push(p) }
    }
    return { blocks, unread }
  }

  // ---- agent → client ----

  async #onRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
    // RequestPermissionResponse = { outcome: { outcome: 'selected', optionId } | { outcome: 'cancelled' } }
    if (method === 'session/request_permission') return { outcome: await this.#askPermission(params as unknown as AcpRequestPermission) }
    if (method === 'fs/write_text_file') {
      const path = String(params.path ?? '')
      if (!isAbsolute(path)) throw new AcpRequestError(-32602, `Not an absolute path: ${path}`)
      // IDX-1366: the real location (symlinks resolved, a dangling link refused) must be inside this chat's folders.
      if (agentPathInside(this.#writeRoots, path) === null) throw new AcpRequestError(-32602, `Path is outside this chat's folder: ${path}`)
      // Contract: listeners snapshot the old content synchronously before the write.
      this.events.emit('fileWillChange', { path, toolUseId: this.#lastEditTool })
      await (this.#d.writeTextFile ?? defaultWrite)(path, String(params.content ?? ''))
      return null
    }
    if (method.startsWith('terminal/')) return this.#terminalRequest(method, params)
    throw new AcpRequestError(-32601, `Method not supported by IDX: ${method}`)
  }

  /** IDX-238: terminal/create, output, wait_for_exit, kill, release. Only for this chat's own session and only while the switch is on. */
  #terminalRequest(method: string, params: Record<string, unknown>): unknown {
    const terms = this.#terminals
    if (!terms) throw new AcpRequestError(-32601, `Method not supported by IDX: ${method}`)
    if (params.sessionId !== this.#acpSessionId) throw new AcpRequestError(-32602, `Unknown session: ${String(params.sessionId)}`)
    const id = params.terminalId
    switch (method) {
      case 'terminal/create': {
        // Checked at the moment it acts: turning the switch Off stops new commands at once (running ones can still be read and ended).
        if (this.#d.terminalsAllowed?.() !== true) throw new AcpRequestError(-32000, GEMINI_TERMINAL.copy.refusedOff)
        const made = terms.create(params)
        return made
      }
      case 'terminal/output': return terms.output(String(id))
      case 'terminal/wait_for_exit': return terms.waitForExit(String(id))
      case 'terminal/kill': return terms.kill(String(id))
      case 'terminal/release': return terms.release(String(id))
      default: throw new AcpRequestError(-32601, `Method not supported by IDX: ${method}`)
    }
  }

  /** A command ended. One that was already in the Background work list gets its end there (a foreground one is the tool step's result). */
  #terminalEnded(t: AcpTerminal): void {
    if (t.background) this.#emitTask(t) // also when the chat stops: the row must not stay Running
  }

  #emitTask(t: AcpTerminal): void {
    const now = this.#d.now ?? Date.now
    const x = t.exit
    const status = x === undefined ? 'running' as const : t.killed ? 'stopped' as const : x.exitCode === 0 ? 'completed' as const : 'failed' as const
    const last = x === undefined || !this.#terminals ? '' : this.#terminals.text(t).trimEnd().split('\n').filter((l) => l.trim() !== '').at(-1)?.trim().slice(0, GEMINI_TERMINAL.summaryChars) ?? ''
    this.events.emit('message', {
      id: `${GEMINI_TERMINAL.messagePrefix}${t.id}`, sessionId: this.sessionId, role: 'system', ts: now(),
      parts: [{
        type: 'task', taskId: `${GEMINI_TERMINAL.messagePrefix}${t.id}`, ...(t.toolCallId ? { toolUseId: t.toolCallId } : {}), taskType: GEMINI_TERMINAL.taskType,
        description: t.command, status, background: true, startedAt: t.startedAt,
        ...(t.endedAt !== undefined ? { endedAt: t.endedAt, durationMs: Math.max(0, t.endedAt - t.startedAt) } : {}),
        ...(last ? { summary: last } : {}),
        ...(status === 'failed' && x ? { error: x.signal ? `Ended by ${x.signal}` : `Exited with code ${x.exitCode ?? 'unknown'}` } : {}),
      }],
    })
  }

  /** A command still running moves to the Background work list (the turn ended, or its tool step finished while it kept going). */
  #backgroundTerminal(t: AcpTerminal): void {
    if (t.background || t.exit) return
    t.background = true
    this.#emitTask(t)
  }

  #askPermission(req: AcpRequestPermission): Promise<AcpPermissionOutcome> {
    // IDX-238: a request the CLI makes with no prompt running (its own follow-up) is asked like any other, never silently cancelled.
    const turn = this.#turn ?? this.#ambientTurn(false)
    if (turn.interrupted) return Promise.resolve({ outcome: 'cancelled' })
    const before = turn.tools.get(req.toolCall.toolCallId)
    const known = this.#trackTool(turn, req.toolCall)
    const tool = geminiToolName(req.toolCall.toolCallId)
    const kind = req.toolCall.kind
    const isEdit = kind === 'edit' || kind === 'delete' || kind === 'move'
    const { name, input } = presentTool(req.toolCall)
    const command = name === 'Bash' && typeof input.command === 'string' ? input.command : null
    if (!this.#shipHeld(name, input) && (this.#alwaysAllowed.allows(tool, command) || this.#emulate === 'all' || (this.#emulate === 'edits' && isEdit && editsAutoAllowed(this.#cwd, editPathsOf(before, known, req.toolCall))))) {
      // IDX-1417: emulated Accept edits (untrusted folder) covers edits inside the chat folder only, like the other ACP drivers.
      return Promise.resolve(permissionOutcome(req.options, { decision: 'allow' }))
    }
    const id = (this.#d.newId ?? randomUUID)()
    const permission: DriverPermission = {
      id, sessionId: this.sessionId, tool: name, input, suggestions: [], toolUseId: req.toolCall.toolCallId,
      title: req.toolCall.title, displayName: name,
      allowAlways: req.options.some((o) => o.kind === 'allow_always'), defaultToNo: false, isQuestion: false,
    }
    return new Promise((resolve) => {
      this.#permissions.set(id, { options: req.options, tool, command, resolve })
      this.events.emit('permission', permission)
      // ticket 838: Bypass may answer inside the emit above; a late needs_you would then outlive the request
      if (this.#permissions.has(id)) this.#setStatus('needs_you')
    })
  }

  #onNotification(method: string, params: Record<string, unknown>): void {
    if (method !== 'session/update') return
    const u = params.update as AcpSessionUpdate | undefined
    if (!u || params.sessionId !== this.#acpSessionId) return
    if (u.sessionUpdate === 'available_commands_update') {
      const list = (u as Extract<AcpSessionUpdate, { sessionUpdate: 'available_commands_update' }>).availableCommands
      this.#commands = list.map((c) => ({ name: c.name, description: c.description ?? '', argumentHint: c.input?.hint ?? '', terminalOnly: false }))
      this.events.emit('commands', this.#commands)
      // Not the end of the replay: gemini 0.65.0 sends this from a setTimeout(0) while a long history still streams.
      if (this.#replaying) this.#armReplay()
      return
    }
    if (this.#replaying) { this.#armReplay(); return }
    // IDX-238: the context meter follows `usage_update` (gemini 0.65: { used, size }) in a turn, after it, or with none running.
    if (u.sessionUpdate === 'usage_update') { this.#contextReading(u as Extract<AcpSessionUpdate, { sessionUpdate: 'usage_update' }>); return }
    let turn = this.#turn
    if (!turn) {
      // IDX-238: an update with no prompt running. A known tool's late update or a reply the CLI began itself is shown; anything
      // else (`[MODE_UPDATE] plan` echoed outside a turn, mode changes) is still dropped.
      const known = (u.sessionUpdate === 'tool_call_update' || u.sessionUpdate === 'tool_call') && this.#prevTools.has((u as AcpToolCall).toolCallId)
      const visible = u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk' || u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update' || u.sessionUpdate === 'plan'
      if (!visible) return
      if (u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk') {
        const text = (u as { content: { text?: string } }).content.text ?? ''
        if (MODE_ECHO.test(text) || withoutPartMarkers(text).trim() === '') return
      }
      turn = this.#ambientTurn(known)
    } else if (turn.ambient?.silent && !((u.sessionUpdate === 'tool_call_update' || u.sessionUpdate === 'tool_call') && this.#prevTools.has((u as AcpToolCall).toolCallId))) {
      turn.ambient.silent = false
      this.#setStatus('working')
    }
    if (turn.ambient) this.#armAmbient(turn)
    this.#armQuiet(turn)
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const raw = (u as { content: { text?: string } }).content.text
        if (typeof raw !== 'string' || raw === '' || MODE_ECHO.test(raw)) return
        const text = withoutPartMarkers(raw)
        if (text === '') return
        this.#appendText(turn, u.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thinking', text)
        return
      }
      case 'tool_call':
      case 'tool_call_update':
        this.#toolUpdate(turn, u as AcpToolCall & { sessionUpdate: string })
        return
      case 'plan': {
        const entries = (u as { entries?: Array<{ content: string; status: string }> }).entries ?? []
        if (entries.length > 0) {
          // ticket 243: one checklist step per turn, replaced by each update (a live checklist, not a list pasted into the reply).
          const now = this.#d.now ?? Date.now
          turn.planId ??= `gemini-plan:${(this.#d.newId ?? randomUUID)()}`
          turn.planTs ??= now()
          const { use, result } = planAsTodos(turn.planId, entries, this.sessionId, turn.planTs)
          this.events.emit('message', { ...use, partial: false })
          this.events.emit('message', result)
        }
        return
      }
      default:
        return
    }
  }

  /** IDX-238: the context meter reading (the whole window, as the CLI counts it). A malformed reading is skipped; the meter keeps the last one. */
  #contextReading(u: { used?: unknown; size?: unknown }): void {
    const used = Number(u.used)
    const size = Number(u.size)
    if (!Number.isFinite(used) || !Number.isFinite(size) || used < 0 || size <= 0) return
    const now = this.#d.now ?? Date.now
    this.events.emit('message', {
      // One row per chat: message ids are unique across chats, so a shared id was refused for every Gemini chat but the first (no meter).
      id: `${GEMINI_TERMINAL.contextMessageId}:${this.sessionId}`, sessionId: this.sessionId, role: 'system', ts: now(),
      parts: [{ type: 'context', usedTokens: Math.round(used), maxTokens: Math.round(size), percentage: (used / size) * 100 }],
    })
  }

  /** IDX-238: a reply the CLI began with no `session/prompt` running. It ends after a quiet moment (there is no prompt result to wait for). */
  #ambientTurn(silent: boolean): Turn {
    const now = this.#d.now ?? Date.now
    let resolve: () => void = () => undefined
    const turn: Turn = {
      startedAt: now(), open: undefined, tools: new Map(this.#prevTools), toolCount: 0, changes: [], written: new Map(), interrupted: false, quiet: undefined, endTimer: undefined,
      done: new Promise<void>((r) => { resolve = r }), ambient: { silent, timer: undefined, resolve },
    }
    this.#turn = turn
    if (!silent) this.#setStatus('working')
    this.#armAmbient(turn)
    return turn
  }

  #armAmbient(turn: Turn): void {
    const a = turn.ambient
    if (!a) return
    if (a.timer) clearTimeout(a.timer)
    a.timer = setTimeout(() => this.#endAmbient(turn), this.#d.ambientQuietMs ?? GEMINI_TERMINAL.afterTurnQuietMs)
    a.timer.unref?.()
  }

  #endAmbient(turn: Turn): void {
    const a = turn.ambient
    if (!a || this.#turn !== turn) return
    if (a.timer) clearTimeout(a.timer)
    this.#endTurn(turn, undefined, undefined)
  }

  #appendText(turn: Turn, kind: 'text' | 'thinking', text: string): void {
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `gemini-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    const parts = open.parts.slice()
    const last = parts.at(-1)
    if (kind === 'thinking' && last?.type === 'thinking') text = thoughtSeparator(last.text, text) + text
    if (last && last.type === kind) parts[parts.length - 1] = { type: kind, text: last.text + text }
    else parts.push({ type: kind, text })
    turn.open = { ...open, parts, partial: true }
    this.events.emit('delta', { messageId: open.id, kind, text })
  }

  #closeOpen(turn: Turn): void {
    const open = turn.open
    if (!open) return
    turn.open = undefined
    this.events.emit('message', { ...open, partial: false })
  }

  #trackTool(turn: Turn, t: AcpToolCall): AcpToolCall {
    for (const c of t.content ?? []) if (c.type === 'terminal') this.#terminals?.link(c.terminalId, t.toolCallId)
    const prev = turn.tools.get(t.toolCallId)
    if (prev) {
      const merged: AcpToolCall = { ...prev, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) }
      turn.tools.set(t.toolCallId, merged)
      return merged
    }
    turn.tools.set(t.toolCallId, t)
    turn.toolCount += 1
    if (t.kind === 'edit' || t.kind === 'delete' || t.kind === 'move') this.#lastEditTool = t.toolCallId
    const { name, input } = presentTool(t, geminiToolName(t.toolCallId) === 'exit_plan_mode' ? planFileText(turn.written) : undefined)
    const now = this.#d.now ?? Date.now
    const open = turn.open ?? { id: `gemini-msg:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'assistant' as const, parts: [], ts: now() }
    turn.open = undefined
    this.events.emit('message', { ...open, parts: [...open.parts, { type: 'tool_use', id: t.toolCallId, name, input }], partial: false })
    return t
  }

  #toolUpdate(turn: Turn, u: AcpToolCall): void {
    const t = this.#trackTool(turn, u)
    if (u.status !== 'completed' && u.status !== 'failed') return
    const failed = u.status === 'failed'
    const now = this.#d.now ?? Date.now
    // IDX-238: a command run through IDX shows its output; one still running when its step finishes moves to Background work.
    const terms = (u.content ?? t.content ?? []).flatMap((c) => (c.type === 'terminal' ? [c.terminalId] : []))
    const termText = terms.map((id) => { const x = this.#terminals?.get(id); return x ? this.#terminals!.text(x).trimEnd() : '' }).filter((x) => x !== '').join('\n')
    this.events.emit('message', {
      id: `tool:${t.toolCallId}`, sessionId: this.sessionId, role: 'tool', ts: now(),
      parts: [{ type: 'tool_result', id: t.toolCallId, output: toolOutput(u.content ?? t.content) || termText || (failed ? 'Failed' : 'Done'), isError: failed }],
    })
    for (const id of terms) { const x = this.#terminals?.get(id); if (x) this.#backgroundTerminal(x) }
    if (!failed) {
      const content = u.content ?? t.content ?? []
      turn.changes.push(...fileChanges({ ...t, content }, this.#cwd))
      for (const c of content) if (c.type === 'diff') turn.written.set(resolvedChangePath(this.#cwd, c.path), c.newText)
    }
  }

  /** (Re)starts the "still waiting" hint for a turn that has gone quiet (e.g. gemini's silent 429 retries). */
  #armQuiet(turn: Turn): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    turn.quiet = setTimeout(() => {
      if (this.#turn === turn && this.#status === 'working') this.events.emit('status', { status: 'working', detail: GEMINI_CLI.quietHint })
    }, this.#d.quietHintMs ?? GEMINI_CLI.quietHintMs)
    turn.quiet.unref?.()
  }

  #armEnd(turn: Turn, ms: number): void {
    if (turn.endTimer) clearTimeout(turn.endTimer)
    turn.endTimer = setTimeout(() => {
      turn.endTimer = undefined
      if (this.#turn === turn) this.#endTurn(turn, { stopReason: 'cancelled' }, undefined)
    }, ms)
    turn.endTimer.unref?.()
  }

  #endTurn(turn: Turn, result: AcpPromptResult | undefined, err: unknown): void {
    if (turn.quiet) clearTimeout(turn.quiet)
    if (turn.endTimer) { clearTimeout(turn.endTimer); turn.endTimer = undefined }
    if (this.#turn !== turn) return
    this.#closeOpen(turn)
    this.#turn = null
    this.#prevTools = turn.tools
    turn.ambient?.resolve()
    if (turn.ambient?.timer) clearTimeout(turn.ambient.timer)
    // IDX-238: a command still running when the answer ends is a background shell.
    for (const t of this.#terminals?.running() ?? []) this.#backgroundTerminal(t)
    this.#cancelPermissions()
    const now = this.#d.now ?? Date.now
    const durationMs = Math.max(0, now() - turn.startedAt)
    const parts: Part[] = []
    // IDX-839: every turn that ended (a text-only or stopped one too, as Cursor does) gets its Worked time, so the chat clock never reads "Worked 0s" after minutes.
    if (turn.toolCount > 0 || err === undefined) parts.push({ type: 'worked', durationMs, toolCount: turn.toolCount })
    const files = aggregateChanges(turn.changes)
    if (files.length > 0) parts.push({ type: 'files_changed', files })
    // IDX-238: 0.65 reports the turn's tokens as `result.usage` too (with thought and cache counts); the older quota block still wins when both are there.
    const ru = result?.usage ?? undefined
    const tc = result?._meta?.quota?.token_count ?? (ru ? { input_tokens: ru.inputTokens, output_tokens: ru.outputTokens } : undefined)
    const nat = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined)
    // A local slash command (e.g. /about) reports 0/0: no usage line for it.
    if (tc && ((tc.input_tokens ?? 0) > 0 || (tc.output_tokens ?? 0) > 0)) {
      const inputTokens = tc.input_tokens ?? 0
      const outputTokens = tc.output_tokens ?? 0
      this.#totalTokens += inputTokens + outputTokens
      // The Gemini CLI reports no cost: null = not reported (IDX-1519: never 0, which would read as free).
      // IDX-155: the model that answered: the busiest of the turn's `model_usage`, else the chat's explicit model.
      const model = turnModel(result?._meta?.quota?.model_usage) ?? [this.#currentModel, this.#model].find((m) => m && !isAutoModel(m))
      const reasoning = nat(ru?.thoughtTokens)
      const cacheRead = nat(ru?.cachedReadTokens)
      const cacheWrite = nat(ru?.cachedWriteTokens)
      parts.push({
        type: 'usage', inputTokens, outputTokens, durationMs, costUsd: null, totalCostUsd: null, totalTokens: this.#totalTokens, ...(model ? { model } : {}),
        ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {}), ...(cacheRead !== undefined ? { cacheReadTokens: cacheRead } : {}), ...(cacheWrite !== undefined ? { cacheWriteTokens: cacheWrite } : {}),
      })
    }
    if (err === undefined && (turn.stopped === true || (!turn.interrupted && result?.stopReason === 'cancelled'))) parts.push({ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow })
    if (parts.length > 0) this.events.emit('message', { id: `turn:${(this.#d.newId ?? randomUUID)()}`, sessionId: this.sessionId, role: 'system', parts, ts: now() })
    if (this.#stopping) return
    if (turn.ambient?.silent) return // a late update for an old tool: the chat never turned Working for it, so nothing to settle
    if (err !== undefined) {
      if (err instanceof AcpClosedError) return // #onExit reports it
      const { text, cause } = geminiFailureText(errMsg(err), err instanceof AcpRequestError ? err.code : undefined)
      this.events.emit('failure', { message: text, ...(cause ? { code: cause } : {}) })
      this.#setStatus('error', text)
      return
    }
    if (turn.interrupted || result?.stopReason === 'cancelled') { this.#setStatus('idle'); return }
    if (result?.stopReason === 'refusal') {
      const model = safeModelId(this.#currentModel ?? this.#model, this.#models.map((m) => m.modelId));
      this.#setStatus('error', refusalMessage(model, 'Gemini'), undefined, { kind: 'refusal', ...(model ? { model } : {}) })
      return
    }
    if (result?.stopReason === 'max_tokens' || result?.stopReason === 'max_turn_requests') {
      this.#setStatus('done', result.stopReason === 'max_tokens' ? 'Stopped at the output token limit.' : 'Stopped at the turn limit.')
      return
    }
    // IDX-93: a finished reply is done, even one that ends with "?". "Waiting on you" is only a real ask (a permission
    // card); gemini sends those as session/request_permission, never as prose.
    this.#setStatus('done')
  }

  #onExit(conn: AcpConnection, x: { code: number | null; signal: string | null; stderr: string }): void {
    if (this.#conn !== conn) return
    const turn = this.#turn
    if (turn) this.#endTurn(turn, undefined, new AcpClosedError('exited'))
    this.#teardown()
    if (this.#stopping) return
    const tail = x.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300)
    const { text, cause } = tail ? geminiFailureText(tail) : { text: '', cause: undefined }
    const message = cause ? text : `${GEMINI_ERRORS.exited}${x.code !== null ? ` (exit ${x.code})` : x.signal ? ` (${x.signal})` : ''}${tail ? `: ${tail}` : ''}`
    this.events.emit('failure', { message, code: cause ?? 'exited' })
    this.#setStatus('error', message)
  }

  /** (Re)starts the quiet window that ends the session/load replay. */
  #armReplay(): void {
    if (this.#replayTimer) clearTimeout(this.#replayTimer)
    this.#replayTimer = setTimeout(() => this.#endReplay(), this.#d.replayQuietMs ?? GEMINI_CLI.replayQuietMs)
  }

  #endReplay(): void {
    this.#replaying = false
    if (this.#replayTimer) clearTimeout(this.#replayTimer)
    this.#replayTimer = undefined
    this.#replayEnded()
  }

  #cancelPermissions(): void {
    for (const [id, p] of this.#permissions) {
      p.resolve({ outcome: 'cancelled' })
      this.events.emit('permissionResolved', { id, resolvedAs: 'cancelled' })
    }
    this.#permissions.clear()
  }

  #teardown(): void {
    this.#terminals?.releaseAll() // IDX-238: nothing keeps running after the chat's CLI is gone
    this.#terminals = undefined
    const a = this.#turn?.ambient
    if (a?.timer) clearTimeout(a.timer)
    a?.resolve()
    this.#endReplay()
    this.#conn = null
    this.#turn = null
    this.#inflight = null
  }

  #require(): AcpConnection {
    if (!this.#conn || this.#conn.closed) throw new Error('gemini session is not running')
    return this.#conn
  }

  /**
   * A model gemini listed, one the user saved on this chat's account (IDX-97), or a built-in early model (ticket 153: the
   * picker offers it before the CLI lists it; set_model takes any id, so dropping it here made the chip lie, ticket 166).
   */
  #allowed(model: string): boolean {
    return this.#models.some((m) => m.modelId === model) || (this.#d.customModelsFor?.(this.sessionId) ?? []).includes(model)
      || MODELS.early.gemini.some((e) => e.id === model)
  }

  #handshakeMs(): number { return this.#d.handshakeTimeoutMs ?? GEMINI_CLI.handshakeTimeoutMs }

  #setStatus(s: SessionStatus, detail?: string, attention?: 'question', stop?: DriverStop): void {
    this.#status = s
    const att = attention ?? (s === 'needs_you' ? 'permission' : s === 'done' ? 'done' : s === 'error' ? 'error' : undefined)
    this.events.emit('status', { status: s, ...(att ? { attention: att } : {}), ...(detail ? { detail } : {}), ...(stop ? { stop } : {}) })
  }
}

/** IDX-155: the model that did most of a turn's work (most output tokens) from gemini's per-model usage; never `auto`. */
export function turnModel(usage: ReadonlyArray<{ model: string; token_count?: { output_tokens?: number } }> | undefined): string | undefined {
  let best: string | undefined
  let most = -1
  for (const u of usage ?? []) {
    const out = u.token_count?.output_tokens ?? 0
    if (u.model && !isAutoModel(u.model) && out > most) { most = out; best = u.model }
  }
  return best
}
