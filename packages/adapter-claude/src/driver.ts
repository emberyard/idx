import { randomUUID, type UUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ModelInfo, SDKMessage, SDKResultMessage, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import { AsyncQueue } from './async-queue.js';
import type { ClaudeSessionDriver, CommandInfo, McpServerInfo, DriverEvents, DriverMessage, HandoffInfo, IdxPermissionMode, InitInfo, ModelOption, Part, PermissionAnswer, ResumeOptions, RewindOutcome, SendInput, SessionStatus, StartOptions, StatusEvent } from '@idx/protocol/driver';
import { buildUserMessage, type ReadFileFn } from './images.js';
import { AGENT_ACTIVITY } from '@idx/protocol/config';
import type { MapperEvent } from './mapper.js';
import { TranscriptMapper } from './mapper.js';
import { buildQueryOptions, toSdkMode } from './options.js';
import { PermissionBroker } from './permissions.js';
import { TurnTracker } from './turn.js';
import { realQuery, realSessionFns, type QueryFn, type QueryHandle, type SessionStoreFns } from './transport.js';

export interface ClaudeDriverConfig {
  sessionId: string;
  claudeExecutable: string;
  baseEnv: Record<string, string | undefined>;
  terminalOnlyCommands: readonly string[];
  pauseGraceMs: number;
  clientApp?: string | undefined;
  query?: QueryFn | undefined;
  sessions?: SessionStoreFns | undefined;
  newId?: (() => UUID) | undefined;
  now?: (() => number) | undefined;
  readFile?: ReadFileFn | undefined;
}

export class DriverStateError extends Error { name = 'DriverStateError'; }
export class DriverStartError extends Error { name = 'DriverStartError'; }

type State = 'new' | 'running' | 'paused' | 'stopped' | 'dead';
interface Live { q: QueryHandle; input: AsyncQueue<SDKUserMessage> }
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class ClaudeDriver implements ClaudeSessionDriver {
  readonly kind = 'claude' as const;
  readonly sessionId: string;
  readonly events = new EventEmitter<DriverEvents>();
  readonly #cfg: ClaudeDriverConfig;
  readonly #query: QueryFn;
  readonly #sessions: SessionStoreFns;
  readonly #newId: () => UUID;
  readonly #now: () => number;
  readonly #broker: PermissionBroker;
  #live: Live | undefined;
  #pump: Promise<void> = Promise.resolve();
  #state: State = 'new';
  #status: StatusEvent = { status: 'idle' };
  #providerSessionId: string | undefined;
  #cwd = '';
  #mapper: TranscriptMapper;
  #outstanding = 0;
  #turnStartedAt = 0;
  #pendingCheckpoints: string[] = [];
  #turn = new TurnTracker();
  #interrupted = false;
  #turnWaiters: Array<() => void> = [];
  /** IDX-62: Claude started a turn on its own (a background task finished); no send is outstanding for it. */
  #autoTurn = false;
  /** IDX-62: SessionStart hook notices of this process, shown with the next prompt (a restart adds no rows). */
  #deferredNotices: DriverMessage[] = [];
  #models: ModelInfo[] = [];
  #commands: SlashCommand[] = [];
  #mcp: McpServerInfo[] = [];
  #terminalFromInit: string[] = [];

  constructor(cfg: ClaudeDriverConfig) {
    this.#cfg = cfg;
    this.sessionId = cfg.sessionId;
    this.#query = cfg.query ?? realQuery;
    this.#sessions = cfg.sessions ?? realSessionFns;
    this.#newId = cfg.newId ?? randomUUID;
    this.#now = cfg.now ?? Date.now;
    this.#mapper = new TranscriptMapper(cfg.sessionId, this.#now);
    this.#broker = new PermissionBroker(cfg.sessionId, {
      onRequest: (p) => {
        this.events.emit('permission', p);
        this.#setStatus({ status: 'needs_you', attention: p.isQuestion ? 'question' : 'permission' });
      },
      onResolved: (id, resolvedAs) => {
        this.events.emit('permissionResolved', { id, resolvedAs });
        if (this.#broker.pendingCount === 0 && this.#outstanding > 0) this.#setStatus({ status: 'working' });
      },
    });
  }

  get status(): SessionStatus { return this.#status.status; }
  get providerSessionId(): string | undefined { return this.#providerSessionId; }

  async start(opts: StartOptions): Promise<void> {
    this.#assertState(['new'], 'start');
    const id = this.#newId();
    await this.#open(opts, { sessionId: id });
    if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(id);
  }

  /**
   * Allowed from `new`, `paused` and `dead`, so the host's "Resume failed · Retry" can retry on the same
   * driver after a failed resume/start. Failures emit `status: 'error'` + `attention: 'error'`.
   *
   * NOTE: `getSessionInfo()` returns undefined for a session that exists but was never prompted (no
   * summary yet). Such a session cannot be resumed here: the host must call `start()` for never-prompted
   * sessions (e.g. only resume ids that have produced at least one `checkpoint` event).
   */
  async resume(opts: ResumeOptions): Promise<void> {
    this.#assertState(['new', 'paused', 'dead'], 'resume');
    const info = await this.#sessions.getSessionInfo(opts.providerSessionId);
    if (info === undefined) {
      this.#state = 'dead';
      throw this.#startFailure(`Claude Code conversation ${opts.providerSessionId} was not found on this Mac`);
    }
    if (opts.fork === true) {
      const id = this.#newId();
      await this.#open(opts, { resume: opts.providerSessionId, fork: true, sessionId: id });
      if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(id);
      return;
    }
    await this.#open(opts, { resume: opts.providerSessionId });
    if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(opts.providerSessionId);
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.#requireLive('send');
    if (input.redirect === true && this.#outstanding > 0) await this.interrupt();
    const id = this.#newId();
    const imagePaths = input.imagePaths ?? [];
    const message = await buildUserMessage({ uuid: id, text: input.text, imagePaths, readFile: this.#cfg.readFile });
    const live = this.#requireLive('send');
    const parts: Part[] = [];
    if (input.text.length > 0) parts.push({ type: 'text', text: input.text });
    for (const path of imagePaths) parts.push({ type: 'image', path });
    for (const notice of this.#deferredNotices.splice(0)) this.events.emit('message', { ...notice, ts: this.#now() });
    this.events.emit('message', { id, sessionId: this.sessionId, role: 'user', parts, ts: this.#now() });
    this.#pendingCheckpoints.push(id);
    if (this.#outstanding === 0) this.#turnStartedAt = this.#now();
    this.#outstanding += 1;
    this.#setStatus({ status: 'working' });
    live.input.push(message);
    return { messageId: id };
  }

  async interrupt(): Promise<void> {
    const live = this.#requireLive('interrupt');
    if (this.#outstanding === 0) return;
    this.#interrupted = true;
    this.#broker.cancelAll('Interrupted by the user');
    await live.q.interrupt();
  }

  async stopTask(taskId: string): Promise<void> {
    await this.#requireLive('stop a task').q.stopTask(taskId);
  }

  async setModel(model: string | undefined): Promise<void> {
    await this.#requireLive('set model').q.setModel(model);
  }

  async setMode(mode: IdxPermissionMode): Promise<void> {
    await this.#requireLive('set mode').q.setPermissionMode(toSdkMode(mode));
  }

  async supportedModels(): Promise<ModelOption[]> {
    if (this.#live) this.#models = await this.#live.q.supportedModels();
    return this.#models.map((m) => ({
      value: m.value, displayName: m.displayName, description: m.description, supportsAutoMode: m.supportsAutoMode === true,
      ...(m.resolvedModel === undefined ? {} : { resolvedModel: m.resolvedModel }),
    }));
  }

  async supportedCommands(): Promise<CommandInfo[]> {
    if (this.#live) this.#commands = await this.#live.q.supportedCommands();
    return this.#commandInfos(this.#commands);
  }

  /** MCP servers from the live CLI (`mcpServerStatus()`); the last list seen while not running. */
  async mcpServers(): Promise<McpServerInfo[]> {
    if (this.#live) {
      this.#mcp = (await this.#live.q.mcpServerStatus()).map((s) => ({
        name: s.name, status: s.status, toolCount: s.tools?.length ?? 0,
        ...(s.scope ?? s.source ? { scope: s.scope ?? s.source } : {}),
        ...(s.error ? { error: s.error } : {}),
        ...(s.serverInfo?.version ? { serverVersion: s.serverInfo.version } : {}),
      }));
    }
    return this.#mcp;
  }

  #commandInfos(commands: SlashCommand[]): CommandInfo[] {
    const terminal = new Set([...this.#cfg.terminalOnlyCommands, ...this.#terminalFromInit].map((n) => n.replace(/^\//, '')));
    return commands.map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint, terminalOnly: terminal.has(c.name) }));
  }

  async rewindFiles(checkpointId: string, opts: { dryRun?: boolean | undefined } = {}): Promise<RewindOutcome> {
    const live = this.#requireLive('rewind files');
    const r = await live.q.rewindFiles(checkpointId, opts.dryRun === true ? { dryRun: true } : undefined);
    return { canRewind: r.canRewind, error: r.error, filesChanged: r.filesChanged ?? [], insertions: r.insertions ?? 0, deletions: r.deletions ?? 0 };
  }

  async pause(): Promise<HandoffInfo> {
    this.#requireLive('pause');
    const providerSessionId = this.#providerSessionId;
    if (providerSessionId === undefined) throw new DriverStateError('Cannot pause: the chat has not started yet');
    if (this.#outstanding > 0) {
      await this.interrupt();
      await this.#waitForTurnEnd(this.#cfg.pauseGraceMs);
    }
    const live = this.#live;
    this.#state = 'paused';
    this.#live = undefined;
    this.#broker.cancelAll('Session paused for terminal handoff');
    if (live) {
      live.input.close();
      live.q.close();
      await this.#pump;
    }
    this.#flushOpenMessage();
    this.#endTasks('The chat moved to a terminal');
    this.#outstanding = 0;
    this.#autoTurn = false;
    this.#setStatus({ status: 'idle' });
    const info: HandoffInfo = { providerSessionId, command: this.#cfg.claudeExecutable, args: ['--resume', providerSessionId], cwd: this.#cwd };
    this.events.emit('paused', info);
    return info;
  }

  #waitForTurnEnd(ms: number): Promise<void> {
    if (this.#outstanding === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.#turnWaiters.push(() => { clearTimeout(timer); resolve(); });
    });
  }

  /** Finalise a still-growing assistant message so the host can persist it (pause/stop/crash). */
  #flushOpenMessage(): void {
    for (const ev of this.#mapper.flush()) if (ev.kind === 'message') this.events.emit('message', ev.message);
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    this.#broker.answer(permissionId, answer);
  }

  async stop(): Promise<void> {
    const live = this.#live;
    this.#state = 'stopped';
    this.#live = undefined;
    this.#broker.cancelAll('Session stopped');
    this.#releaseTurnWaiters();
    if (live) {
      live.input.close();
      live.q.close();
      await this.#pump;
    }
    this.#flushOpenMessage();
    this.#endTasks('The chat was closed');
  }

  async #open(opts: StartOptions, ids: { sessionId?: string; resume?: string; fork?: boolean }): Promise<void> {
    this.#cwd = opts.cwd;
    this.#providerSessionId = undefined;
    this.#mapper = new TranscriptMapper(this.sessionId, this.#now);
    this.#outstanding = 0;
    this.#turn = new TurnTracker();
    this.#interrupted = false;
    this.#autoTurn = false;
    this.#deferredNotices = [];
    this.#pendingCheckpoints = [];
    const input = new AsyncQueue<SDKUserMessage>();
    const q = this.#query({ prompt: input, options: buildQueryOptions({
      cwd: opts.cwd, claudeExecutable: this.#cfg.claudeExecutable, baseEnv: this.#cfg.baseEnv,
      profileEnv: opts.profileEnv, clientApp: this.#cfg.clientApp, model: opts.model, mode: opts.mode,
      sessionId: ids.sessionId, resume: ids.resume, fork: ids.fork, canUseTool: this.#broker.canUseTool,
      onFileWillChange: (path, toolUseId) => { this.events.emit('fileWillChange', { path, toolUseId }); },
    }) });
    const live: Live = { q, input };
    this.#live = live;
    this.#state = 'running';
    this.#pump = this.#runPump(live);
    try {
      const init = await q.initializationResult();
      this.#models = init.models;
      this.#commands = init.commands;
    } catch (err) {
      this.#state = 'dead';
      this.#live = undefined;
      input.close();
      q.close();
      await this.#pump;
      throw this.#startFailure(`Claude failed to start: ${errorMessage(err)}`);
    }
    this.#setStatus({ status: 'idle' });
  }

  async #runPump(live: Live): Promise<void> {
    try {
      for await (const msg of live.q) this.#handle(msg);
    } catch (err) {
      this.#onExit(live, errorMessage(err));
      return;
    }
    this.#onExit(live, 'Claude process exited unexpectedly');
  }

  #handle(msg: SDKMessage): void {
    for (const ev of this.#mapper.handle(msg)) this.#apply(ev);
  }

  #apply(ev: MapperEvent): void {
    {
      this.#turn.observe(ev);
      switch (ev.kind) {
        case 'message': this.events.emit('message', ev.message); break;
        case 'output': this.#onOutput(); break;
        case 'task': this.events.emit('message', { id: `task:${ev.part.taskId}`, sessionId: this.sessionId, role: 'system', parts: [ev.part], ts: this.#now() }); break;
        case 'notice': this.#onNotice(ev.id, ev.part, ev.deferred === true); break;
        case 'activity': this.events.emit('activity', ev.activity); break;
        case 'compacted': break;
        case 'delta': this.events.emit('delta', { messageId: ev.messageId, kind: ev.part, text: ev.text }); break;
        case 'init': this.#onInit(ev.info); break;
        case 'assistantError': this.events.emit('failure', { message: `Claude reported ${ev.code}`, code: ev.code }); break;
        case 'result': this.#onResult(ev.result); break;
        case 'replay': this.#onReplay(ev.uuid); break;
        case 'commands': this.#commands = ev.commands; this.events.emit('commands', this.#commandInfos(ev.commands)); break;
        default: break;
      }
    }
  }

  /**
   * IDX-62: model output with no send outstanding = Claude continued on its own (a background task finished). The
   * turn timer starts now, not at the last prompt, so "Worked for" never counts the idle wait.
   */
  #onOutput(): void {
    if (this.#outstanding > 0 || this.#autoTurn || this.#state !== 'running') return;
    this.#autoTurn = true;
    // Counted like a sent turn, so Stop (interrupt), redirect and pause treat it as the running turn it is.
    this.#outstanding += 1;
    this.#turnStartedAt = this.#now();
    this.#setStatus({ status: 'working' });
  }

  #onNotice(id: string, part: Extract<Part, { type: 'notice' }>, deferred: boolean): void {
    const message: DriverMessage = { id, sessionId: this.sessionId, role: 'system', parts: [part], ts: this.#now() };
    if (deferred && this.#outstanding === 0 && !this.#autoTurn) this.#deferredNotices.push(message);
    else this.events.emit('message', message);
  }

  /** The CLI process is gone: its running tasks are marked stopped (persisted), activity cleared. */
  #endTasks(reason: string): void {
    for (const ev of this.#mapper.endRunningTasks(reason)) this.#apply(ev);
  }

  /** IDX-62: context-window use after a turn (summary detail: no extra API calls). Best effort. */
  #refreshContext(live: Live, key: string): void {
    live.q.getContextUsage({ detail: AGENT_ACTIVITY.contextDetail }).then((u) => {
      if (this.#live !== live) return;
      const used = Math.max(0, Math.round(u.totalTokens));
      const max = Math.max(0, Math.round(u.maxTokens));
      this.events.emit('message', {
        id: `context:${key}`, sessionId: this.sessionId, role: 'system', ts: this.#now(),
        parts: [{ type: 'context', usedTokens: used, maxTokens: max, percentage: Math.max(0, u.percentage) }],
      });
    }).catch(() => { /* older CLIs or a closing process: the meter keeps its last value */ });
  }

  #onResult(result: SDKResultMessage): void {
    const now = this.#now();
    this.#autoTurn = false;
    if (this.#live) this.#refreshContext(this.#live, result.uuid);
    const { summary, outcome } = this.#turn.finish(result, {
      interrupted: this.#interrupted, durationMs: now - this.#turnStartedAt,
      summaryId: `turn:${result.uuid}`, sessionId: this.sessionId, now,
    });
    if (summary) this.events.emit('message', summary);
    this.#outstanding = Math.max(0, this.#outstanding - 1);
    this.#interrupted = false;
    if (this.#outstanding > 0) {
      this.#turnStartedAt = now;
      this.#setStatus({ status: 'working' });
      return;
    }
    this.#releaseTurnWaiters();
    this.#setStatus(outcome);
  }

  #startFailure(message: string): DriverStartError {
    this.#setStatus({ status: 'error', attention: 'error', detail: message });
    return new DriverStartError(message);
  }

  #releaseTurnWaiters(): void {
    for (const waiter of this.#turnWaiters.splice(0)) waiter();
  }

  #onReplay(uuid: string): void {
    const exact = this.#pendingCheckpoints.indexOf(uuid);
    const messageId = exact >= 0 ? this.#pendingCheckpoints.splice(exact, 1)[0] : this.#pendingCheckpoints.shift();
    if (messageId !== undefined) this.events.emit('checkpoint', { messageId, checkpointId: uuid });
  }

  #onInit(info: InitInfo): void {
    this.#terminalFromInit = info.terminalSlashCommands;
    this.#adoptProviderSessionId(info.providerSessionId);
    this.events.emit('init', info);
  }

  #onExit(live: Live, message: string): void {
    if (this.#live !== live || this.#state !== 'running') return;
    this.#state = 'dead';
    this.#live = undefined;
    live.input.close();
    this.#broker.cancelAll('Claude session ended');
    this.#releaseTurnWaiters();
    this.#flushOpenMessage();
    this.#endTasks('Claude Code exited');
    this.#autoTurn = false;
    this.events.emit('failure', { message });
    this.#setStatus({ status: 'error', attention: 'error', detail: message });
  }

  #adoptProviderSessionId(id: string): void {
    if (this.#providerSessionId === id) return;
    this.#providerSessionId = id;
    this.events.emit('providerSession', { providerSessionId: id });
  }

  #setStatus(next: StatusEvent): void {
    if (next.status === this.#status.status && next.attention === this.#status.attention) return;
    this.#status = next;
    this.events.emit('status', next);
  }

  #assertState(allowed: State[], action: string): void {
    if (!allowed.includes(this.#state)) throw new DriverStateError(`Cannot ${action}: the chat is ${this.#state}`);
  }

  #requireLive(action: string): Live {
    if (this.#state === 'paused') throw new DriverStateError(`Cannot ${action}: the chat is paused while a terminal owns it`);
    if (this.#state !== 'running' || this.#live === undefined) throw new DriverStateError(`Cannot ${action}: the chat is ${this.#state}`);
    return this.#live;
  }
}
