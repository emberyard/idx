import { isSlashCommand } from '@idx/protocol/driver';
import { randomUUID, type UUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ModelInfo, Options, SDKMessage, SDKResultMessage, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import { AsyncQueue } from './async-queue.js';
import type { CliLoaded, ContextMap } from '@idx/protocol/schemas';
import type { ChatOptionsInfo, EffortId, ClaudeSessionDriver, CommandInfo, McpServerInfo, DriverEvents, DriverMessage, HandoffInfo, IdxPermissionMode, InitInfo, ModelOption, Part, PermissionAnswer, RemoteControlInfo, ToolImage, ResumeOptions, RewindOutcome, SendInput, SessionStatus, SideAnswer, SideExchange, StartOptions, StatusEvent } from '@idx/protocol/driver';
import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import { askSide, askSideOnFork, sideForkOptions } from './side-question.js';
import { CLAUDE_PARITY, CLAUDE_REPORTED, MID_RUN } from '@idx/protocol/config';
import type { HeldCategory } from '@idx/protocol/config-bypass';
import { buildUserMessage, type ReadFileFn } from './images.js';
import { unreadablePictures } from '@idx/protocol';
import { AGENT_ACTIVITY, MCP } from '@idx/protocol/config';
import { claudeContextMap } from '@idx/protocol/context-map';
import { redactCliOutput } from '@idx/protocol/observability';
import { claudeCliLoaded } from '@idx/protocol/cli-loaded';
import { modelExtras } from './model-probe.js';
import type { MapperEvent } from './mapper.js';
import { TranscriptMapper } from './mapper.js';
import { buildQueryOptions, toSdkMode } from './options.js';
import { MidRunTracker } from './midrun.js';
import { apiUsageOf } from './api-usage.js';
import { GoalWatch } from './goal.js';
import { PermissionBroker } from './permissions.js';
import { TurnTracker, turnDurationMs } from './turn.js';
import type { SaveImage } from './sessions.js';
import { diagnoseStart, startNoOutputMs } from '@idx/protocol/config-start-failure';
import { compareVersions } from '@idx/protocol/config-compat';
import { groupSpawner, newStdoutTap, realQuery, realSessionFns, scopedSessionFns, type QueryFn, type QueryHandle, type SessionStoreFns } from './transport.js';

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
  /** IDX-209 Automation guard: read at every Bash call. Absent = no guard. */
  macAutomationAllowed?: (() => boolean) | undefined;
  /** IDX-342: read when a chat's CLI starts; true = running sub-agents get a model-written progress line. */
  agentProgressSummaries?: (() => boolean) | undefined;
  /** IDX-1566: read when a chat's CLI starts or resumes; true = `--chrome` (Claude in Chrome). */
  chrome?: (() => boolean) | undefined;
  /** IDX-401: read when a chat's CLI starts; true = the CLI predicts a next message after each turn (one extra, cached model call). */
  promptSuggestions?: (() => boolean) | undefined;
  /** IDX-739: the host's Bypass settings, read at every tool call (secret switch, "Always ask for this kind"). Absent = defaults. */
  bypassPolicy?: (() => { askSecrets: boolean; alwaysAsk: readonly string[]; heldCategories?: readonly HeldCategory[] | undefined; shipHold?: ((tool: string, input: unknown) => string | null) | undefined; shipHoldOnly?: ((tool: string, input: unknown) => string | null) | undefined; selfKillWarn?: ((tool: string, input: unknown) => { kind: string; reason: string } | null) | undefined }) | undefined;
  /** IDX-1736: the version of the `claude` this driver spawns (`claude --version`, read at each launch); undefined = not known. */
  claudeVersion?: (() => string | undefined) | undefined;
  /** ticket 271: saves a picture a tool returned (a Read of a PNG, a screenshot) as a file and returns its path; null = not kept. Absent = pictures stay the text "[image]". */
  saveImage?: SaveImage | undefined;
}

/** ticket 2009: what the reading says about summarising. `autocompactSource` is sent by the CLI but not in the SDK's types, so it is read as unknown. */
export function compactFacts(u: unknown): { compactAt?: number; compactBlock?: 'env' | 'off' } {
  const r = (u ?? {}) as { autoCompactThreshold?: unknown; isAutoCompactEnabled?: unknown; autocompactSource?: unknown };
  if (r.isAutoCompactEnabled === false) return { compactBlock: 'off' };
  const at = Number(r.autoCompactThreshold);
  return { ...(Number.isFinite(at) && at > 0 ? { compactAt: Math.round(at) } : {}), ...(r.autocompactSource === 'env' ? { compactBlock: 'env' as const } : {}) };
}

export class DriverStateError extends Error { name = 'DriverStateError'; }
export class DriverStartError extends Error { name = 'DriverStartError'; }

type State = 'new' | 'running' | 'paused' | 'stopped' | 'dead';
interface Live { q: QueryHandle; input: AsyncQueue<SDKUserMessage> }
/** Sent but not yet replayed. ticket 340: a queued message keeps what was pushed to the CLI, so it can be pushed again in a new order. */
/** ticket 1868: `afterStop` = sent while a stopped turn was still ending, so that turn's `result` is not the answer to it. */
interface Undelivered { message: DriverMessage; queued: boolean; afterStop?: boolean; sdk?: SDKUserMessage; priority?: SDKUserMessage['priority'] }
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** IDX-158: stderr kept per CLI, and how much of it a failure shows. */
const STDERR_TAIL_CHARS = 4000;
const STDERR_TAIL_SHOWN = 600;

/** IDX-1736: true when this `claude` knows `--allow-account-switch` (an older one refuses an unknown flag at startup; unknown = no). */
export const cliHasAccountSwitch = (version: string | undefined): boolean =>
  version !== undefined && /^\d+\.\d+\.\d+/.test(version) && compareVersions(version, CLAUDE_PARITY.accountSwitch.minCli) >= 0;

/** IDX-551: nothing came from the CLI within the start wait. */
class NoOutputError extends Error { name = 'NoOutputError'; }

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
  /** IDX-739: messages the CLI read mid-run that no reply text has followed. */
  readonly #midRun = new MidRunTracker();
  #live: Live | undefined;
  #pump: Promise<void> = Promise.resolve();
  #state: State = 'new';
  #status: StatusEvent = { status: 'idle' };
  #providerSessionId: string | undefined;
  #cwd = '';
  #mapper: TranscriptMapper;
  readonly #goal: GoalWatch;
  /**
   * IDX-63 turn accounting. A turn is counted by what the CLI reports, never by sends: it opens when a sent message
   * is replayed (consumed) and closes on `result`. Messages sent while a turn runs are folded into it by the CLI
   * (priority 'next') and produce no result of their own; counting sends left the chat "Working" after Claude had
   * finished (parity audit gap 1: 165 s).
   */
  #turnActive = false;
  /** Sent but not yet replayed by the CLI, by uuid. `queued` = sent mid-turn (shown as a queued bubble). */
  #undelivered = new Map<string, Undelivered>();
  #lastOutcome: StatusEvent = { status: 'idle' };
  /** ticket 1868: the CLI says it is compacting. No turn is open then, but a message sent now waits all the same. */
  #compacting = false;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** IDX-158: the CLI's last stderr (the group spawner hands it here); appended to exit failures that lack it. */
  #stderrTail = '';
  /** undefined = this turn's start was never seen (ticket 1547: it used to be 0, so a reply measured from it read as the whole Unix time). */
  #turnStartedAt: number | undefined;
  #pendingCheckpoints: string[] = [];
  #turn = new TurnTracker();
  #interrupted = false;
  #turnWaiters: Array<() => void> = [];
  /** IDX-62: Claude started a turn on its own (a background task finished); no send is outstanding for it. */
  #autoTurn = false;
  /** IDX-62: SessionStart hook notices of this process, shown with the next prompt (a restart adds no rows). */
  #deferredNotices: DriverMessage[] = [];
  /** ticket 271: pictures being saved (settleImages waits for them in tests). */
  readonly #imageJobs = new Set<Promise<void>>();
  #models: ModelInfo[] = [];
  #commands: SlashCommand[] = [];
  #mcp: McpServerInfo[] = [];
  #availableStyles: string[] = [];
  #chatInfo: { outputStyle?: string | undefined; fastModeState?: 'off' | 'cooldown' | 'on' | undefined; fastModeDisabledReason?: string | undefined } = {};
  #terminalFromInit: string[] = [];

  constructor(cfg: ClaudeDriverConfig) {
    this.#cfg = cfg;
    this.sessionId = cfg.sessionId;
    this.#query = cfg.query ?? realQuery;
    this.#sessions = cfg.sessions ?? realSessionFns;
    this.#newId = cfg.newId ?? randomUUID;
    this.#now = cfg.now ?? Date.now;
    this.#mapper = new TranscriptMapper(cfg.sessionId, this.#now);
    this.#goal = new GoalWatch(this.sessionId, this.#now(), (id, part, ts) => { this.events.emit('message', { id, sessionId: this.sessionId, role: 'system', parts: [part], ts }); });
    this.#broker = new PermissionBroker(cfg.sessionId, {
      workerName: (agentId) => this.#mapper.taskName(agentId),
      onRequest: (p) => {
        this.events.emit('permission', p);
        // ticket 838: Bypass may answer inside the emit above; a late needs_you would then outlive the request
        if (this.#broker.pendingCount > 0) this.#setStatus({ status: 'needs_you', attention: p.isQuestion ? 'question' : 'permission' });
      },
      onResolved: (id, resolvedAs) => {
        this.events.emit('permissionResolved', { id, resolvedAs });
        if (this.#broker.pendingCount === 0 && this.#busy) this.#setStatus({ status: 'working' });
      },
    });
  }

  get status(): SessionStatus { return this.#status.status; }
  get running(): boolean { return this.#state === 'running' && this.#live !== undefined; }
  /** A turn runs, or a sent message still waits for the CLI to take it. */
  get #busy(): boolean { return this.#turnActive || this.#undelivered.size > 0; }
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
    // Ticket 1649: a turn that ended in an error (a refused subscription, "Prompt is too long") leaves the status `error` while the CLI is
    // still running. The host reads `error` as "needs a launch" and calls this on every send; throwing "Cannot resume: the chat is running"
    // lost the person's messages. The process is fine: clear the error, keep the process.
    if (this.#state === 'running' && this.#live !== undefined && opts.fork !== true) {
      if (this.#status.status === 'error') this.#setStatus({ status: 'idle' });
      return;
    }
    this.#assertState(['new', 'paused', 'dead'], 'resume');
    // Looked up in the launch's own account folder: an account on an existing Claude folder keeps its chats there, not in ~/.claude.
    const folder = opts.profileEnv.CLAUDE_CONFIG_DIR;
    const sessions = folder ? scopedSessionFns(this.#sessions, folder) : this.#sessions;
    const info = await sessions.getSessionInfo(opts.providerSessionId);
    if (info === undefined) {
      this.#state = 'dead';
      throw this.#startFailure(`Claude Code conversation ${opts.providerSessionId} was not found on this Mac`);
    }
    if (opts.fork === true) {
      const id = this.#newId();
      await this.#open(opts, { resume: opts.providerSessionId, fork: true, sessionId: id, ...(opts.resumeAt ? { resumeAt: opts.resumeAt } : {}) });
      if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(id);
      return;
    }
    await this.#open(opts, { resume: opts.providerSessionId });
    if (this.#providerSessionId === undefined) this.#adoptProviderSessionId(opts.providerSessionId);
  }

  /** IDX-199: the CLI folds a message sent mid-turn into the running turn. */
  readonly midTurnInput = true;
  /** IDX-357: takes `SendInput.context`. */
  readonly acceptsContext = true;

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.#requireLive('send');
    if (input.redirect === true && this.#busy) await this.interrupt();
    const id = this.#newId();
    const imagePaths = input.imagePaths ?? [];
    // IDX-357: the commands the user ran with `!` are read before the text; the chat shows only the text.
    const unread: string[] = [];
    // IDX-662: a slash command (/compact, /cost, /clear…) runs only when the message starts with '/'. Hidden context in front of it
    // turned /compact into plain text the model answered. A command goes alone; the next ordinary message carries the context.
    const isCommand = isSlashCommand(input.text);
    const message = await buildUserMessage({ uuid: id, text: input.context && !isCommand ? `${input.context}\n\n${input.text}` : input.text, imagePaths, readFile: this.#cfg.readFile, unread });
    // Nothing left to send (no text, every picture gone): say which picture, never push an empty message.
    if (unread.length > 0 && unread.length === imagePaths.length && input.text.trim() === '') throw new Error(unreadablePictures(unread));
    const live = this.#requireLive('send');
    const parts: Part[] = [];
    if (input.text.length > 0) parts.push({ type: 'text', text: input.text });
    for (const path of imagePaths) parts.push({ type: 'image', path });
    // A picture that is gone is left out; the text goes and the message says so (the same words as the other drivers).
    if (unread.length > 0) parts.push({ type: 'notice', kind: 'info', title: unreadablePictures(unread), tone: 'warning' });
    // Mid-turn (terminal: Enter while Claude works): fold into the running turn at the next tool boundary. A redirect
    // interrupted that turn, so its message starts the next one instead and is not shown as queued.
    // After a Stop/redirect the interrupted turn is ending: this message starts the next turn, it is not folded in.
    // ticket 1868: it also waits behind a compaction and behind an earlier message the CLI has not taken yet.
    const queued = input.redirect !== true && !this.#interrupted && (this.#turnActive || this.#compacting || this.#undelivered.size > 0);
    // IDX-199/689 Send now ('now' + human origin, CLI 2.1.286+): a running shell command or sub-agent moves to the background (it keeps
    // running) and Claude reads this in the same turn; while Claude is only writing, the reply is cut and this runs next. An open approval
    // is dismissed, never approved. 'next' (Send) waits until the running tool calls finish and is read in the same turn.
    const sendNow = queued && input.now === true;
    for (const notice of this.#deferredNotices.splice(0)) this.events.emit('message', { ...notice, ts: this.#now() });
    const msg: DriverMessage = { id, sessionId: this.sessionId, role: 'user', parts, ts: this.#now(), ...(queued ? { queued: true, queuedAs: sendNow ? 'now' as const : 'next' as const } : {}) };
    this.events.emit('message', msg);
    this.#pendingCheckpoints.push(id);
    if (!this.#busy) this.#turnStartedAt = this.#now();
    const priority = sendNow ? CLAUDE_PARITY.sendNowPriority : CLAUDE_PARITY.queuedPriority;
    this.#undelivered.set(id, { message: msg, queued, ...(this.#interrupted ? { afterStop: true } : {}), ...(queued ? { sdk: message, priority } : {}) });
    // A permission prompt that is still open keeps the chat on "needs you" (a queued note doesn't answer it).
    if (this.#broker.pendingCount === 0) this.#setStatus({ status: 'working' });
    live.input.push(queued ? { ...message, priority } : message);
    return { messageId: id };
  }

  /** IDX-63: withdraw a queued message before the CLI folds it in (SDK runtime `cancelAsyncMessage`). */
  async cancelQueued(messageId: string): Promise<boolean> {
    const live = this.#requireLive('cancel a queued message');
    const entry = this.#undelivered.get(messageId);
    if (entry === undefined || !entry.queued || live.q.cancelAsyncMessage === undefined) return false;
    const cancelled = await live.q.cancelAsyncMessage(messageId);
    // A replay may have landed while the request was in flight: then it was delivered after all.
    if (!cancelled || !this.#undelivered.has(messageId)) return false;
    this.#undelivered.delete(messageId);
    this.#pendingCheckpoints = this.#pendingCheckpoints.filter((p) => p !== messageId);
    this.#midRun.noteRemoved(messageId);
    this.events.emit('messageRemoved', { id: messageId });
    this.#settleIfQuiet();
    return true;
  }

  /**
   * ticket 340: put the queued (not yet read) messages in a new order. The CLI reads its queue in the order it was pushed, so the order
   * changes by withdrawing every message from the first one that moves and pushing them again in the wanted order (new ids; the old ones
   * go with `messageRemoved`, the new ones arrive as queued messages). A message the CLI read in the meantime is not touched: it is
   * reported in `read`, and the rest keep your order. Nothing is ever dropped.
   */
  async reorderQueued(order: readonly string[]): Promise<{ order: string[]; read: string[] }> {
    const live = this.#requireLive('reorder queued messages');
    const now = [...this.#undelivered].filter(([, e]) => e.queued).map(([id]) => id);
    const wanted = [...new Set([...order.filter((id) => now.includes(id)), ...now])];
    let first = 0;
    while (first < wanted.length && wanted[first] === now[first]) first++;
    if (first >= wanted.length) return { order: now, read: [] };
    if (live.q.cancelAsyncMessage === undefined) throw new DriverStateError('This Claude Code version cannot reorder queued messages');
    const held = new Map<string, Undelivered>();
    const read: string[] = [];
    for (const id of now.slice(first)) {
      const entry = this.#undelivered.get(id);
      const cancelled = entry !== undefined && entry.sdk !== undefined && await live.q.cancelAsyncMessage(id);
      if (!cancelled || entry === undefined || !this.#undelivered.has(id)) { read.push(id); continue; }
      held.set(id, entry);
      this.#undelivered.delete(id);
      this.#pendingCheckpoints = this.#pendingCheckpoints.filter((p) => p !== id);
      this.events.emit('messageRemoved', { id });
    }
    for (const oldId of wanted.slice(first)) {
      const entry = held.get(oldId);
      if (entry?.sdk === undefined) continue;
      const id = this.#newId();
      const message: DriverMessage = { ...entry.message, id, ts: this.#now() };
      this.events.emit('message', message);
      this.#pendingCheckpoints.push(id);
      this.#undelivered.set(id, { message, queued: true, sdk: { ...entry.sdk, uuid: id }, ...(entry.priority !== undefined ? { priority: entry.priority } : {}) });
      live.input.push({ ...entry.sdk, uuid: id, ...(entry.priority !== undefined ? { priority: entry.priority } : {}) });
    }
    this.#settleIfQuiet();
    return { order: [...this.#undelivered].filter(([, e]) => e.queued).map(([id]) => id), read };
  }

  /**
   * IDX-689: Send now on a message already queued with Send. A 'next' message is read only when the running tool calls finish, so one long
   * shell command keeps it waiting for minutes. It is withdrawn and pushed again as 'now' (same words and payload, new id, like a reorder):
   * the CLI moves the running shell command / sub-agent to the background and reads it in the same turn (it is not stopped). Returns the new
   * id, `read` when the CLI took the message meanwhile (nothing changes), or null when it is not a queued message of this chat.
   */
  async promoteQueued(messageId: string): Promise<{ id: string } | 'read' | null> {
    const live = this.#requireLive('send a queued message now');
    const entry = this.#undelivered.get(messageId);
    if (entry === undefined || !entry.queued || entry.sdk === undefined) return null;
    if (entry.priority === CLAUDE_PARITY.sendNowPriority) return { id: messageId };
    if (live.q.cancelAsyncMessage === undefined) throw new DriverStateError('This Claude Code version cannot send a queued message now');
    const cancelled = await live.q.cancelAsyncMessage(messageId);
    if (!cancelled || !this.#undelivered.has(messageId)) return 'read';
    this.#undelivered.delete(messageId);
    this.#pendingCheckpoints = this.#pendingCheckpoints.filter((p) => p !== messageId);
    this.events.emit('messageRemoved', { id: messageId });
    const id = this.#newId();
    const priority = CLAUDE_PARITY.sendNowPriority;
    const message: DriverMessage = { ...entry.message, id, ts: this.#now(), queued: true, queuedAs: 'now' };
    this.events.emit('message', message);
    this.#pendingCheckpoints.push(id);
    this.#undelivered.set(id, { message, queued: true, sdk: { ...entry.sdk, uuid: id }, priority });
    live.input.push({ ...entry.sdk, uuid: id, priority });
    return { id };
  }

  /** IDX-63: Remote Control for this chat (SDK runtime `enableRemoteControl`, the request the IDE extensions send). */
  async setRemoteControl(enabled: boolean, name?: string | undefined): Promise<RemoteControlInfo> {
    const live = this.#requireLive(enabled ? 'allow phone access' : 'turn off phone access');
    if (live.q.enableRemoteControl === undefined) throw new DriverStateError('This Claude Code version cannot share a chat with the phone');
    const r = await live.q.enableRemoteControl(enabled, name);
    const url = r !== undefined && r !== null && typeof r.session_url === 'string' ? r.session_url : undefined;
    return { enabled, ...(enabled && url !== undefined ? { sessionUrl: url } : {}) };
  }

  async interrupt(): Promise<void> {
    const live = this.#requireLive('interrupt');
    if (!this.#busy) return;
    this.#interrupted = true;
    this.#broker.cancelAll('Interrupted by the user');
    await live.q.interrupt();
  }

  async stopTask(taskId: string): Promise<void> {
    await this.#requireLive('stop a task').q.stopTask(taskId);
  }

  async moveToBackground(toolUseId?: string): Promise<boolean> {
    return this.#requireLive('move a task to the background').q.backgroundTasks(toolUseId);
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
      ...modelExtras(m),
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
      // A CLI that answers nothing (an older or a stand-in one) means no servers, never a crash in Settings.
      const listed = await this.#live.q.mcpServerStatus();
      this.#mcp = (Array.isArray(listed) ? listed : []).map((s) => ({
        name: s.name, status: s.status, toolCount: s.tools?.length ?? 0,
        ...(s.tools && s.tools.length > 0 ? { toolNames: s.tools.slice(0, MCP.toolNamesMax).map((t) => t.name) } : {}),
        ...(s.scope ?? s.source ? { scope: s.scope ?? s.source } : {}),
        ...(s.error ? { error: s.error } : {}),
        ...(s.serverInfo?.version ? { serverVersion: s.serverInfo.version } : {}),
      }));
    }
    return this.#mcp;
  }

  /**
   * IDX-537: the data behind `/context` (full detail), read when the map is opened. Null when no process runs or the answer has the wrong shape;
   * a rejected call (older CLI, closing process) is an error for the caller to show.
   */
  async contextMap(): Promise<ContextMap | null> {
    const live = this.#live;
    if (!live) return null;
    return claudeContextMap(await live.q.getContextUsage({ detail: 'full' }), this.sessionId, this.#now());
  }

  /**
   * IDX-239: what the running CLI loaded: commands and skills, agents, hooks and the memory files in its window. Null when no process runs. Each
   * source is asked on its own: one that fails (an older CLI without hooks listing, a closing process) makes only its group "not reported".
   */
  async cliLoaded(): Promise<CliLoaded | null> {
    const live = this.#live;
    if (!live) return null;
    const q = live.q;
    const ok = async <T>(ask: () => Promise<T>): Promise<T | undefined> => { try { return await ask(); } catch { return undefined; } };
    const [commands, agents, hooks, usage] = await Promise.all([
      ok(() => q.supportedCommands()),
      ok(() => q.supportedAgents()),
      q.getHooksListing ? ok(() => q.getHooksListing!()) : Promise.resolve(undefined),
      ok(() => q.getContextUsage({ detail: 'full' })),
    ]);
    const memoryFiles = usage && typeof usage === 'object' ? (usage as { memoryFiles?: unknown }).memoryFiles : undefined;
    return claudeCliLoaded({ commands, agents, hooks, memoryFiles }, this.sessionId, this.#now());
  }

  async planUsage(): Promise<unknown> {
    const q = this.#live?.q;
    return q?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true });
  }

  /** ticket 202: effort / fast mode / output style of the running CLI. SDK applyFlagSettings: session-only, nothing is written to a file. */
  async setChatOptions(o: { effort?: EffortId | null | undefined; fastMode?: boolean | null | undefined; outputStyle?: string | null | undefined }): Promise<void> {
    const settings: Record<string, unknown> = {};
    if (o.effort !== undefined) settings.effortLevel = o.effort;
    if (o.fastMode !== undefined) settings.fastMode = o.fastMode;
    if (o.outputStyle !== undefined) settings.outputStyle = o.outputStyle;
    if (Object.keys(settings).length === 0) return;
    await this.#requireLive('change effort, fast mode or output style').q.applyFlagSettings(settings);
    if (o.outputStyle !== undefined) this.#chatInfo = { ...this.#chatInfo, outputStyle: o.outputStyle ?? undefined };
  }

  async chatOptionsInfo(): Promise<ChatOptionsInfo> {
    return { availableOutputStyles: this.#availableStyles, ...this.#chatInfo };
  }

  async reconnectMcpServer(name: string): Promise<void> {
    await this.#requireLive('reconnect an MCP server').q.reconnectMcpServer(name);
  }

  async toggleMcpServer(name: string, enabled: boolean): Promise<void> {
    await this.#requireLive('switch an MCP server').q.toggleMcpServer(name, enabled);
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
    if (this.#busy) {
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
    this.#dropUndelivered();
    this.#turnActive = false;
    this.#endTasks('The chat moved to a terminal');
    this.#autoTurn = false;
    this.#setStatus({ status: 'idle' });
    const info: HandoffInfo = { providerSessionId, command: this.#cfg.claudeExecutable, args: ['--resume', providerSessionId], cwd: this.#cwd };
    this.events.emit('paused', info);
    return info;
  }

  #waitForTurnEnd(ms: number): Promise<void> {
    if (!this.#busy) return Promise.resolve();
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
    this.#clearIdleTimer();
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

  /** The CLI options of one launch of this chat (also what a side question's throwaway fork copies). */
  #queryOptions(opts: StartOptions, ids: { sessionId?: string; resume?: string; fork?: boolean; resumeAt?: string }): Options {
    return buildQueryOptions({
      cwd: opts.cwd, claudeExecutable: this.#cfg.claudeExecutable, baseEnv: this.#cfg.baseEnv, thinkingDisplay: opts.thinkingDisplay, chatOptions: opts.chatOptions, rulesAppend: opts.rulesAppend, disallowedTools: opts.disallowedTools,
      profileEnv: opts.profileEnv, envUnset: opts.envUnset, mcpConfig: opts.mcpConfig, lean: opts.lean, pastChats: opts.pastChats, idxServer: opts.idxServer, clientApp: this.#cfg.clientApp, model: opts.model, mode: opts.mode,
      sessionId: ids.sessionId, resume: ids.resume, fork: ids.fork, resumeAt: ids.resumeAt, canUseTool: this.#broker.canUseTool, onElicitation: this.#broker.onElicitation,
      onFileWillChange: (path, toolUseId) => { this.events.emit('fileWillChange', { path, toolUseId }); },
      macAutomationAllowed: this.#cfg.macAutomationAllowed,
      bypassPolicy: this.#cfg.bypassPolicy,
      onBypassRan: (e) => { this.events.emit('bypassRan', e); },
      onSelfKillUnsure: (e) => { this.events.emit('selfKillUnsure', e); },
      ...(this.#cfg.agentProgressSummaries === undefined ? {} : { agentProgressSummaries: this.#cfg.agentProgressSummaries() }),
      ...(this.#cfg.chrome === undefined ? {} : { chrome: this.#cfg.chrome() }),
      ...(this.#cfg.promptSuggestions === undefined ? {} : { promptSuggestions: this.#cfg.promptSuggestions() }),
      ...(opts.allowAccountSwitch === true && ids.resume !== undefined && cliHasAccountSwitch(this.#cfg.claudeVersion?.()) ? { allowAccountSwitch: true } : {}),
      onTranscript: (path) => { this.#goal.saw(path); },
      onAutomationAttempt: (command, blocked) => { this.events.emit('automationAttempt', { command, blocked }); },
      midRun: { tracker: this.#midRun, onAsk: (quotes) => { this.#noteReask(quotes.length); } },
    });
  }

  async sideQuestion(input: { question: string; history: readonly SideExchange[]; signal: AbortSignal; stopped?: (() => Promise<ResumeOptions>) | undefined }): Promise<SideAnswer> {
    const live = this.#live;
    if (live) return askSide(live.q, input);
    const stopped = await input.stopped?.();
    // No look-up first: the CLI runs under the chat's own account folder and says itself when the conversation is not there.
    if (!stopped) throw new DriverStateError(SIDE_QUESTION.copy.notStarted);
    return askSideOnFork(this.#query, sideForkOptions(this.#queryOptions(stopped, { resume: stopped.providerSessionId }), stopped.providerSessionId), input);
  }

  async #open(opts: StartOptions, ids: { sessionId?: string; resume?: string; fork?: boolean; resumeAt?: string }): Promise<void> {
    this.#cwd = opts.cwd;
    this.#providerSessionId = undefined;
    this.#mapper = new TranscriptMapper(this.sessionId, this.#now);
    this.#turnActive = false;
    this.#compacting = false;
    this.#undelivered = new Map();
    this.#turn = new TurnTracker();
    this.#turn.seedTotalCost(opts.priorTotalCostUsd);
    this.#interrupted = false;
    this.#autoTurn = false;
    this.#deferredNotices = [];
    this.#pendingCheckpoints = [];
    this.#midRun.reset();
    this.#stderrTail = '';
    const input = new AsyncQueue<SDKUserMessage>();
    const onStderr = (d: string): void => { this.#stderrTail = (this.#stderrTail + d).slice(-STDERR_TAIL_CHARS); };
    const tap = newStdoutTap(); // IDX-551: what the CLI printed beside the SDK, to say why a start failed
    const q = this.#query({ prompt: input, options: { ...this.#queryOptions(opts, ids), stderr: onStderr, spawnClaudeCodeProcess: groupSpawner(onStderr, tap) } });
    const live: Live = { q, input };
    this.#live = live;
    this.#state = 'running';
    this.#pump = this.#runPump(live);
    try {
      const init = await this.#guardNoOutput(q.initializationResult(), tap);
      this.#models = init.models;
      this.#availableStyles = init.available_output_styles ?? [];
      if (init.output_style) this.#chatInfo = { ...this.#chatInfo, outputStyle: init.output_style };
      this.#commands = init.commands;
      this.#readAccount(q);
    } catch (err) {
      this.#state = 'dead';
      this.#live = undefined;
      input.close();
      q.close();
      await this.#pump;
      const tail = this.#stderrTail.trim();
      const why = errorMessage(err);
      // IDX-551: a CLI that never spoke (hung, silent exit, or printed lines the SDK could not use) gets a plain reason and its last lines.
      const diag = diagnoseStart({ cli: 'Claude', frames: tap.frames, junk: tap.junk, stderr: this.#stderrTail, timedOut: err instanceof NoOutputError, exited: !(err instanceof NoOutputError) && /closed|exited|ended/i.test(why), noOutputMs: startNoOutputMs(process.env) });
      if (diag) throw this.#startFailure(diag);
      throw this.#startFailure(redactCliOutput(`Claude failed to start: ${why}${tail && !why.includes('stderr:') ? `. stderr: ${tail.slice(-STDERR_TAIL_SHOWN)}` : ''}`));
    }
    this.#setStatus({ status: 'idle' });
  }

  /** IDX-551: the start's first answer, or a hung CLI: nothing at all on stdout within the wait stops it (the caller closes the query and kills the process). */
  #guardNoOutput<T>(p: Promise<T>, tap: { frames: number }): Promise<T> {
    const ms = startNoOutputMs(process.env);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settle: (err?: Error) => void = () => undefined;
    const guard = new Promise<never>((resolve, reject) => {
      settle = (err) => { if (err) reject(err); else resolve(undefined as never); };
      timer = setTimeout(() => { if (tap.frames === 0) settle(new NoOutputError()); else settle(); }, ms);
    });
    // The race handles one side. The other can still reject later (the CLI closes after the wait) and must not surface as unhandled.
    void guard.catch(() => undefined);
    void p.catch(() => undefined);
    return Promise.race([p, guard]).finally(() => { if (timer) clearTimeout(timer); settle(); });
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

  /** IDX-78: the account the CLI runs as (local control request, no API call); best effort, never blocks the start. */
  #readAccount(q: Live['q']): void {
    if (typeof q.accountInfo !== 'function') return;
    q.accountInfo().then((a) => { if (this.#live?.q === q) this.events.emit('account', { ...a }); }, () => undefined);
  }

  #handle(msg: SDKMessage): void {
    // IDX-78: usage per account, from the CLI's own rate limit reports (the mapper still turns them into notices).
    if (msg.type === 'rate_limit_event') this.events.emit('usage', (msg as { rate_limit_info?: unknown }).rate_limit_info);
    if (msg.type === 'system' && (msg as { subtype?: unknown }).subtype === 'session_state_changed') {
      const state = (msg as { state?: unknown }).state;
      if (state === 'idle') this.#onCliIdle();
      else this.#clearIdleTimer();
      return;
    }
    // IDX-155: the model that answers this turn (main thread only; a subagent may run another model).
    if (msg.type === 'assistant' && msg.parent_tool_use_id === null) { this.#turn.noteModel(msg.message.model); this.#turn.noteCall(msg.message.usage); }
    // IDX-1595: every reply's own usage (main thread and helpers), for the lasting per-message ledger. A message streams on several lines with the same id.
    if (msg.type === 'assistant') { const u = apiUsageOf(msg); if (u) this.events.emit('apiUsage', u); }
    if (msg.type === 'stream_event' && msg.parent_tool_use_id === null) {
      const live = this.#turn.noteStream(msg.event);
      if (live) this.events.emit('turnUsage', live);
    }
    for (const ev of this.#mapper.handle(msg)) this.#apply(ev);
    // IDX-1888: the goal's verdict is written around the turn's end and each "not met" note; nothing of it comes down this stream.
    if (msg.type === 'result' || (msg.type === 'user' && (msg as { goal_not_met?: unknown }).goal_not_met === true)) this.#goal.look();
  }

  #apply(ev: MapperEvent): void {
    {
      this.#turn.observe(ev);
      switch (ev.kind) {
        case 'message': this.#noteReplyText(ev.message); this.events.emit('message', ev.message); break;
        case 'output': this.#onOutput(); break;
        case 'task': this.events.emit('message', { id: `task:${ev.part.taskId}`, sessionId: this.sessionId, role: 'system', parts: [ev.part], ts: this.#now() }); break;
        case 'notice':
          this.#onNotice(ev.id, ev.part, ev.deferred === true);
          // A compaction (or a clear) changes the window at once: ask for the new figure now, not after the next reply.
          if ((ev.part.kind === 'compact' || ev.part.cleared) && this.#live) this.#refreshContext(this.#live, ev.id, ev.part.preTokens);
          break;
        case 'toolImages': this.#keepImages(ev); break;
        case 'activity': this.#compacting = ev.activity.kind === 'compacting'; this.events.emit('activity', ev.activity); break;
        case 'compacted': break;
        case 'alive': this.events.emit('alive'); break;
        case 'delta': this.events.emit('delta', { messageId: ev.messageId, kind: ev.part, text: ev.text }); break;
        case 'init': this.#onInit(ev.info); break;
        case 'assistantError': this.events.emit('failure', { message: CLAUDE_REPORTED.words(ev.code), code: ev.code }); break;
        case 'result': this.#onResult(ev.result); break;
        case 'replay': this.#onReplay(ev.uuid, ev.text); break;
        case 'suggestion': this.events.emit('suggestions', [ev.text]); break;
        case 'commands': this.#commands = ev.commands; this.events.emit('commands', this.#commandInfos(ev.commands)); break;
        default: break;
      }
    }
  }

  /** ticket 271: the message is already out as text; once its pictures are files, it goes out again (same id) with their paths. */
  #keepImages(ev: Extract<MapperEvent, { kind: 'toolImages' }>): void {
    const save = this.#cfg.saveImage;
    if (save === undefined) return;
    const done = (async () => {
      const images: ToolImage[] = [];
      for (const img of ev.images) {
        const path = await save(Buffer.from(img.data, 'base64'), img.mediaType).catch(() => null);
        if (path) images.push({ path, mime: img.mediaType });
      }
      const [part] = ev.message.parts;
      if (images.length === 0 || part?.type !== 'tool_result') return;
      this.events.emit('message', { ...ev.message, parts: [{ ...part, images }] });
    })();
    this.#imageJobs.add(done);
    void done.finally(() => this.#imageJobs.delete(done));
  }

  /** Tests: resolves when every picture of a tool result so far has been saved and re-emitted. */
  async settleImages(): Promise<void> { await Promise.all([...this.#imageJobs]); }

  /**
   * IDX-62: model output with no send outstanding = Claude continued on its own (a background task finished). The
   * turn timer starts now, not at the last prompt, so "Worked for" never counts the idle wait.
   */
  #onOutput(): void {
    if (this.#busy || this.#autoTurn || this.#state !== 'running') return;
    this.#autoTurn = true;
    // Counted like a turn the CLI opened (IDX-63 accounting), so Stop (interrupt), redirect, pause and a mid-turn
    // send (queued) treat it as the running turn it is; its `result` closes it.
    this.#turnActive = true;
    this.#turnStartedAt = this.#now();
    this.#setStatus({ status: 'working' });
  }

  #onNotice(id: string, part: Extract<Part, { type: 'notice' }>, deferred: boolean): void {
    const message: DriverMessage = { id, sessionId: this.sessionId, role: 'system', parts: [part], ts: this.#now() };
    if (deferred && !this.#busy && !this.#autoTurn) this.#deferredNotices.push(message);
    else this.events.emit('message', message);
  }

  /** The CLI process is gone: its running tasks are marked stopped (persisted), activity cleared. */
  #endTasks(reason: string): void {
    for (const ev of this.#mapper.endRunningTasks(reason)) this.#apply(ev);
  }

  /** IDX-62: context-window use after a turn (summary detail: no extra API calls). Best effort. */
  #refreshContext(live: Live, key: string, staleAt?: number): void {
    live.q.getContextUsage({ detail: AGENT_ACTIVITY.contextDetail }).then((u) => {
      if (this.#live !== live) return;
      // IDX-80: a partial answer (missing / NaN numbers) is skipped, never stored: the meter keeps its last value.
      const total = Number(u?.totalTokens);
      const limit = Number(u?.maxTokens);
      if (!Number.isFinite(total) || !Number.isFinite(limit)) return;
      const used = Math.max(0, Math.round(total));
      // Right after a compaction the summary can still answer from the last reply (the old size): that is not a reading, so nothing is stored and the figure stays "updating".
      if (staleAt !== undefined && used >= staleAt) return;
      const max = Math.max(0, Math.round(limit));
      const reported = Number(u?.percentage);
      const percentage = Number.isFinite(reported) ? Math.max(0, reported) : max > 0 ? (used / max) * 100 : 0;
      this.events.emit('message', {
        id: `context:${key}`, sessionId: this.sessionId, role: 'system', ts: this.#now(),
        parts: [{ type: 'context', usedTokens: used, maxTokens: max, percentage, ...compactFacts(u) }],
      });
    }).catch(() => { /* older CLIs or a closing process: the meter keeps its last value */ });
  }

  #onResult(result: SDKResultMessage): void {
    const now = this.#now();
    this.#autoTurn = false;
    if (this.#live) this.#refreshContext(this.#live, result.uuid);
    const { summary, outcome } = this.#turn.finish(result, {
      interrupted: this.#interrupted, durationMs: turnDurationMs(this.#turnStartedAt, now, result.duration_ms),
      summaryId: `turn:${result.uuid}`, sessionId: this.sessionId, now,
    });
    if (summary) this.events.emit('message', summary);
    this.#turnActive = false;
    this.#interrupted = false;
    this.#compacting = false;
    this.#midRun.reset();
    this.#lastOutcome = outcome;
    // A result means the CLI took the turn's opening message even if no replay was seen (older CLIs): only messages
    // sent mid-turn, or after a Stop of that turn, can still be waiting.
    for (const [id, entry] of this.#undelivered) {
      if (entry.afterStop) entry.afterStop = false;
      else if (!entry.queued) this.#undelivered.delete(id);
    }
    if (this.#undelivered.size > 0) {
      // Sent too late to fold into the turn that just ended: the CLI runs them as the next turn.
      this.#turnStartedAt = now;
      this.#setStatus({ status: 'working' });
      return;
    }
    this.#releaseTurnWaiters();
    this.#setStatus(outcome);
  }

  /** CLI says nothing runs and nothing is queued (`session_state_changed: idle`). A turn we still count is over. */
  #onCliIdle(): void {
    this.#turnActive = false;
    this.#settleIfQuiet();
    if (this.#undelivered.size === 0) return;
    // Idle with messages we still count as waiting: the CLI may be about to start their turn (then a replay or
    // `running` arrives and cancels this). If it stays idle they were dropped: never leave the chat on "Working".
    this.#clearIdleTimer();
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      if (this.#turnActive || this.#undelivered.size === 0) return;
      this.#dropUndelivered();
      this.#settleIfQuiet();
    }, CLAUDE_PARITY.idleGraceMs);
  }

  #clearIdleTimer(): void {
    if (this.#idleTimer !== undefined) clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
  }

  /** Nothing running or waiting any more: release waiters and show how the last turn ended. */
  #settleIfQuiet(): void {
    if (this.#busy || this.#status.status !== 'working') return;
    this.#releaseTurnWaiters();
    this.#setStatus(this.#lastOutcome.status === 'working' ? { status: 'idle' } : this.#lastOutcome);
  }

  /** Queued messages die with the process (pause/crash): the host drops their bubbles. */
  #dropUndelivered(): void {
    this.#clearIdleTimer();
    for (const [id, entry] of this.#undelivered) if (entry.queued) this.events.emit('messageRemoved', { id });
    this.#pendingCheckpoints = this.#pendingCheckpoints.filter((p) => !this.#undelivered.get(p)?.queued);
    this.#undelivered = new Map();
  }

  #startFailure(message: string): DriverStartError {
    this.#setStatus({ status: 'error', attention: 'error', detail: message });
    return new DriverStartError(message);
  }

  #releaseTurnWaiters(): void {
    for (const waiter of this.#turnWaiters.splice(0)) waiter();
  }

  #onReplay(uuid: string, text = ''): void {
    // The CLI took a message: a turn starts if none runs (first send, or a queued one that missed the last turn).
    let delivered = this.#undelivered.get(uuid);
    let deliveredId = uuid;
    if (delivered === undefined) {
      // IDX-1564: a replay under another uuid (seen around a compaction) still answers the queued message with the same text,
      // oldest first; otherwise that bubble stayed queued after the agent had answered it and Cancel said "Too late".
      const said = text.trim();
      if (said !== '') {
        for (const [id, entry] of this.#undelivered) {
          const mine = entry.message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
          if (entry.queued && mine !== '' && said.endsWith(mine)) { delivered = entry; deliveredId = id; break; }
        }
      }
    }
    if (delivered === undefined) {
      // Older fixtures/CLIs replay with their own uuid: match the oldest message not sent mid-turn.
      for (const [id, entry] of this.#undelivered) if (!entry.queued) { delivered = entry; deliveredId = id; break; }
    }
    if (delivered !== undefined) {
      this.#undelivered.delete(deliveredId);
      if (delivered.queued) {
        this.events.emit('message', { ...delivered.message, queued: undefined, queuedAs: undefined, ts: this.#now() });
        // IDX-739: read mid-run; a reply written from here on answers it.
        this.#midRun.noteRead(deliveredId, delivered.message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'));
      }
    }
    this.#clearIdleTimer();
    if (!this.#turnActive) {
      this.#turnActive = true;
      if (this.#status.status !== 'working') this.#setStatus({ status: 'working' });
    }
    const exact = this.#pendingCheckpoints.indexOf(deliveredId);
    const messageId = exact >= 0 ? this.#pendingCheckpoints.splice(exact, 1)[0] : this.#pendingCheckpoints.shift();
    if (messageId !== undefined) this.events.emit('checkpoint', { messageId, checkpointId: uuid });
  }

  /** IDX-739: reply text from the main thread answers every message the CLI read before it. */
  #noteReplyText(m: DriverMessage): void {
    if (m.role !== 'assistant' || m.parentToolUseId) return;
    const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
    if (text.trim() !== '') this.#midRun.noteReply(text);
  }

  /** IDX-739: the turn was about to end with a mid-run message unanswered; the agent was asked once. A quiet one-line note says so. */
  #noteReask(n: number): void {
    this.events.emit('message', {
      id: `midrun:${this.#newId()}`, sessionId: this.sessionId, role: 'system', ts: this.#now(),
      parts: [{ type: 'notice', kind: 'info', title: MID_RUN.note(n), tone: 'info' }],
    });
  }

  #onInit(info: InitInfo): void {
    this.#chatInfo = { ...this.#chatInfo, ...(info.outputStyle ? { outputStyle: info.outputStyle } : {}), ...(info.fastModeState ? { fastModeState: info.fastModeState } : {}), ...(info.fastModeDisabledReason ? { fastModeDisabledReason: info.fastModeDisabledReason } : {}) };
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
    this.#dropUndelivered();
    this.#turnActive = false;
    this.#releaseTurnWaiters();
    this.#flushOpenMessage();
    this.#endTasks('Claude Code exited');
    this.#autoTurn = false;
    const tail = this.#stderrTail.trim();
    if (tail && !message.includes('stderr:')) message = `${message}. stderr: ${tail.slice(-STDERR_TAIL_SHOWN)}`;
    message = redactCliOutput(message); // IDX-1434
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
