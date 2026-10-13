import { join } from 'node:path';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { listClaudeSessions, loadClaudeHistory, realSessionFns, transcriptMark, type SessionStoreFns } from '@idx/adapter-claude';
import { ACCOUNTS, CLAUDE_CLI, CLAUDE_PARITY, TRANSCRIPT_CHECK, DAY_MS, PRODUCT_NAME, TERMINAL_CHATS, DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES, COMPOSER, DIFFS, MESSAGE_PAGE_SIZE, MODELS, PERF, SEARCH, GEMINI_CLI } from '@idx/protocol/config';
import type {
  ClaudeSessionDriver, DriverEvents, DriverFactory, DriverMessage, DriverPermission, DriverRegistry, SendInput, SessionDriver, StartOptions,
} from '@idx/protocol/driver';
import type {
  AttentionKind, FileDiff, Message, ModelInfo, Permission, Project, PermissionDecision, PermissionMode, PermissionResolution, Session, SessionEvent, SessionKind,
  SessionStatus, UserInput,
  SessionSearchHit, McpServer, ClaudeDefaults, HostSettings, PhoneState, TerminalChat,
} from '@idx/protocol/schemas';
import type { AttentionService } from '../attention/attention-service.js';
import type { GeminiCliService } from '../gemini/gemini-cli-service.js';
import { claudeNotFoundError, isClaudeNotFound, type ClaudeCliService } from '../claude/cli-service.js';
import type { HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import type { ProfileService } from '../profiles/profile-service.js';
import type { ProjectService } from '../projects/project-service.js';
import { quickChatName, titleFromPrompt } from '../projects/sandbox.js';
import { newId } from '../util/ids.js';
import { DeltaBatcher } from './delta-batcher.js';
import { ModelCache, toModelInfo } from './model-cache.js';
import { CommandCache } from './command-cache.js';
import type { SlashCommand } from '@idx/protocol/schemas';
import type { CommandInfo, ModelOption } from '@idx/protocol/driver';

/** Driver `CommandInfo` → protocol `SlashCommand` (empty hints dropped; the terminal-only flag kept for the menu). */
const toSlashCommands = (list: readonly CommandInfo[]): SlashCommand[] => list.map((c) => ({
  name: c.name, description: c.description, ...(c.argumentHint ? { argumentHint: c.argumentHint } : {}), ...(c.terminalOnly ? { terminalOnly: true } : {}),
}));
import { TurnSnapshots } from './turn-snapshots.js';
import { SessionStore, type SessionPatch } from './session-store.js';
import type { MetricsService } from '../metrics/metrics-service.js';
import { OBSERVABILITY } from '@idx/protocol/config';

export interface SessionServiceDeps extends HostDeps {
  readonly drivers: DriverRegistry;
  readonly projects: ProjectService;
  readonly profiles: ProfileService;
  readonly attention: AttentionService;
  /** IDX-46: when set, every Claude launch first checks a `claude` CLI exists (absent in tests with fake drivers). */
  readonly claudeCli?: Pick<ClaudeCliService, 'ensure'> | undefined;
  /** IDX-38: when set, every Gemini session first checks a way to run it exists (gemini, or agy in the terminal). */
  readonly geminiCli?: Pick<GeminiCliService, 'ensure'> | undefined;
  /** Asks the CLI for its model list without a session (cold-start picker). Absent in tests that don't need it. */
  readonly modelProbe?: (() => Promise<ModelOption[]>) | undefined;
  /** IDX-63: the user's Claude settings (~/.claude/settings.json), read at each chat start. Absent = none set. */
  readonly claudeDefaults?: (() => ClaudeDefaults) | undefined;
  /** Warn in a chat whose transcript Claude Code is not writing (real CLI only; a fake driver writes none). */
  readonly checkTranscripts?: boolean | undefined;
  /** IDX-63: host settings (phone access default). */
  readonly settings?: { get(): HostSettings } | undefined;
  /** IDX-63: Claude transcript access (terminal chats, history, change marks); the real SDK functions when absent. */
  readonly claudeSessions?: SessionStoreFns | undefined;
  /** IDX-67: per-day aggregate usage counters (never content). Absent in tests that don't check them. */
  readonly metrics?: Pick<MetricsService, 'count' | 'timing'> | undefined;
  /**
   * IDX-78: per-account signals from a chat's CLI (usage from rate_limit_events, accountInfo(), the model list),
   * keyed by the chat's account. Absent in tests that don't check them.
   */
  readonly accountSignals?: {
    usage(profileId: string, info: unknown): void;
    account(profileId: string, info: Record<string, unknown>): void;
    models(profileId: string, list: ModelInfo[], source: 'cli' | 'acp'): void;
  } | undefined;
  /** IDX-67: a chat's CLI failed (an error record; ids only, the message is redacted by the store). */
  readonly recordError?: ((message: string, sessionId: string) => void) | undefined;
}

const NO_CLAUDE_DEFAULTS: ClaudeDefaults = { permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true };

/** IDX-63 optional Claude-driver extras (the fake driver may not have them). */
type QueueDriver = SessionDriver & { cancelQueued(messageId: string): Promise<boolean> };
type PhoneDriver = SessionDriver & { setRemoteControl(enabled: boolean, name?: string): Promise<{ enabled: boolean; sessionUrl?: string | undefined }> };
const canQueue = (d: SessionDriver): d is QueueDriver => typeof (d as Partial<QueueDriver>).cancelQueued === 'function';
const canPhone = (d: SessionDriver): d is PhoneDriver => typeof (d as Partial<PhoneDriver>).setRemoteControl === 'function';

export interface CreateSessionInput {
  projectId: string;
  kind: SessionKind;
  profileId?: string | undefined;
  title?: string | undefined;
  model?: string | undefined;
  permissionMode?: PermissionMode | undefined;
  /** IDX-68: the user just confirmed this metered account for the project. */
  meteredConsent?: boolean | undefined;
}

/** How to bring a driver up: fresh, or from a provider transcript (optionally forked). */
type LaunchFrom = { kind: 'start' } | { kind: 'resume'; providerSessionId: string; fork: boolean };

interface LiveDriver {
  driver: SessionDriver;
  detach: () => void;
  /** Coalesces this driver's streaming deltas (PERF.deltaBatchMs); flushed before any other event of the session. */
  deltas: DeltaBatcher;
  /** Set by the contract's `paused` event (terminal handoff); cleared by a successful resume. */
  paused: boolean;
  /** IDX-46: the `claude` this driver spawns; a driver built for another path is replaced on the next launch. */
  cliPath?: string | undefined;
}

interface StatusDetail {
  attention?: AttentionKind | undefined;
  error?: string | undefined;
}

/** Where a paused chat session continues in a terminal (`claude --resume <providerSessionId>` in `cwd`). */
export interface HandoffTarget {
  providerSessionId: string; cwd: string; profileId?: string | undefined;
  /** IDX-38: which CLI resumes it in the terminal (absent = claude). */
  kind?: 'claude' | 'gemini' | undefined;
}

const isClaudeDriver = (d: SessionDriver): d is ClaudeSessionDriver =>
  d.kind === 'claude' && typeof (d as Partial<ClaudeSessionDriver>).pause === 'function';

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** `lastError` for a failed launch. A missing CLI reads the same everywhere, with no misleading "Resume failed". */
/** The SDK's own "no such binary" failures, raised if the CLI vanishes between the check and the spawn. */
const SDK_MISSING_BINARY = /native binary not found|pathToClaudeCodeExecutable|spawn .*ENOENT|ENOENT.*claude/i;
/** Eager resume: Claude chats, and Gemini chats over ACP (an `agy:` chat is terminal-only, never spawned unasked). */
const eagerResumable = (s: Session): boolean => !!s.providerSessionId && (s.kind === 'claude' || (s.kind === 'gemini' && s.providerSessionId.startsWith('gemini:')));
const isGeminiNotFound = (err: unknown): boolean => err instanceof RpcError && err.code === RpcErrorCode.GeminiNotFound;
const launchError = (verb: string, err: unknown): string => (isClaudeNotFound(err) ? CLAUDE_CLI.notFoundMessage
  : isGeminiNotFound(err) ? GEMINI_CLI.notFoundMessage : `${verb} failed: ${errorMessage(err)}`);

/** Protocol `UserInput` → contract `SendInput`. */
const toSendInput = (input: UserInput): SendInput => ({
  text: input.text,
  ...(input.images === undefined || input.images.length === 0 ? {} : { imagePaths: input.images }),
  ...(input.delivery === 'redirect' ? { redirect: true } : {}),
});

/** Only Claude drivers expose the SDK's command/model catalogues. */
const isClaude = (d: SessionDriver): d is ClaudeSessionDriver =>
  d.kind === 'claude' && typeof (d as Partial<ClaudeSessionDriver>).supportedModels === 'function';
/** IDX-38: any driver that reports its own model and command lists (Claude, Gemini over ACP). */
type Catalog = Pick<ClaudeSessionDriver, 'supportedModels' | 'supportedCommands'>;
const hasCatalog = (d: SessionDriver): d is SessionDriver & Catalog =>
  typeof (d as Partial<Catalog>).supportedModels === 'function' && typeof (d as Partial<Catalog>).supportedCommands === 'function';

/** What a permission answer can carry besides the decision (IDX-64). */
export interface AnswerExtra {
  message?: string | undefined;
  answers?: Record<string, string | string[]> | undefined;
  mode?: PermissionMode | undefined;
}

export class SessionService {
  private readonly store: SessionStore;
  private readonly live = new Map<string, LiveDriver>();
  /** IDX-67: send time per session until its first streamed token (first-token latency). */
  private readonly sentAt = new Map<string, number>();
  /** IDX-67: completed message ids already counted (a re-delivered message is never counted twice). */
  private readonly counted = new Set<string>();
  /** IDX-46: why the last launch of a session failed, so `send` can rethrow a typed error (e.g. ClaudeNotFound). */
  private readonly launchErrors = new Map<string, unknown>();
  /**
   * Polish A: one launch per session at a time. Eager resume, a send and a pop-out can all ask for the same session
   * while its CLI is still spawning; without this each one passed `needsLaunch` and spawned its own driver, and the
   * map kept only the last (the earlier CLI processes ran on, orphaned). Later callers wait for the same promise.
   */
  private readonly resuming = new Map<string, Promise<Session>>();
  private readonly modelCache: ModelCache;
  private readonly commandCache: CommandCache;
  private probing: Promise<ModelInfo[]> | null = null;
  /** IDX-63: phone access (Remote Control) per running chat. */
  private readonly phone = new Map<string, PhoneState>();
  private readonly phoneApplying = new Map<string, Promise<PhoneState>>();
  readonly snapshots: TurnSnapshots;

  constructor(private readonly deps: SessionServiceDeps) {
    this.store = new SessionStore(deps.db);
    this.modelCache = new ModelCache(join(deps.paths.root, MODELS.cacheFile), deps.now);
    this.commandCache = new CommandCache(join(deps.paths.root, COMPOSER.commandCacheFile));
    this.snapshots = new TurnSnapshots(join(deps.paths.root, DIFFS.dirName), deps.log);
  }

  list(opts: { projectId?: string | undefined; includeArchived?: boolean | undefined } = {}): Session[] {
    return this.store.listSessions(opts);
  }

  get(id: string): Session {
    const s = this.store.getSession(id);
    if (!s) throw notFound('session', id);
    return s;
  }

  /** IDX-67: chats with a running CLI process. */
  liveCount(): number {
    return this.live.size;
  }

  isLive(id: string): boolean {
    return this.live.has(id);
  }

  async create(raw: CreateSessionInput): Promise<Session> {
    const input = { ...raw, kind: this.kindFor(raw.kind, raw.profileId) };
    this.factoryFor(input.kind);
    // IDX-46: no Claude Code → a typed error before anything is recorded, so the UI keeps the prompt and says how to fix it.
    await this.ensureCli(input.kind);
    const project = this.deps.projects.get(input.projectId);
    const profile = this.deps.profiles.get(input.profileId ?? DEFAULT_PROFILE_ID);
    // IDX-68: a metered account runs only where the user confirmed it (never picked by IDX on its own).
    this.deps.profiles.requireConsent(profile.id, project.id, input.meteredConsent);
    const now = this.deps.now();
    const session: Session = {
      id: newId(), projectId: project.id, profileId: profile.id, kind: input.kind,
      title: input.title?.trim() || DEFAULT_SESSION_TITLE, status: 'idle',
      ...(input.model === undefined ? {} : { model: input.model }),
      // IDX-63: like a terminal `claude`, a new chat starts in the user's `permissions.defaultMode`.
      permissionMode: input.permissionMode ?? (input.kind === 'claude' ? this.claudeDefaults().permissionMode : null) ?? 'ask',
      createdAt: now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    this.keepQuickChatSingle(project.id, session.kind);
    this.deps.metrics?.count(`chats.started.${session.kind}`);
    this.emit(session.id, { type: 'session', session: this.get(session.id) });
    try {
      await this.launch(session, { kind: 'start' });
    } catch (err) {
      return this.setStatus(session.id, 'error', { error: launchError('Start', err) });
    }
    return this.get(session.id);
  }

  /**
   * A project-less chat: a fresh sandbox (generated `chat-<id>` name, titled later by the first prompt)
   * plus a Claude session in it. Params are validated before anything is created; if the session cannot
   * be recorded, the sandbox is discarded so a failed call leaves nothing behind.
   */
  async quickStart(input: Omit<CreateSessionInput, 'projectId' | 'kind' | 'title'> & { firstPrompt?: string | undefined } = {}): Promise<{ project: Project; session: Session }> {
    const { firstPrompt, ...sessionInput } = input;
    const kind = this.kindFor('claude', sessionInput.profileId); // IDX-38: a Gemini profile starts a Gemini chat
    this.factoryFor(kind);
    // IDX-68: a new quick chat's folder has no confirms yet; a metered account needs this request's confirm.
    if (sessionInput.profileId && this.deps.profiles.isMetered(sessionInput.profileId) && sessionInput.meteredConsent !== true) throw conflict(ACCOUNTS.copy.meteredRequired);
    await this.ensureCli(kind); // before the sandbox exists: a missing CLI leaves nothing behind
    const project = await this.deps.projects.createSandbox({ name: quickChatName(), autoNamed: true, firstPrompt });
    try {
      const session = await this.create({ ...sessionInput, projectId: project.id, kind });
      return { project: this.deps.projects.get(project.id), session };
    } catch (err) {
      await this.deps.projects.discardSandbox(project.id).catch((e: unknown) => this.deps.log(`quick start rollback failed for ${project.id}`, e));
      throw err;
    }
  }

  rename(id: string, title: string): Session {
    this.get(id);
    return this.update(id, { title: title.trim() });
  }

  setPinned(id: string, pinned: boolean): Session {
    this.get(id);
    return this.update(id, { pinned });
  }

  async archive(id: string): Promise<Session> {
    this.get(id);
    await this.stop(id);
    this.setStatus(id, 'idle');
    return this.update(id, { archived: true });
  }

  /** Settings ▸ Archive ▸ Restore. Not resumed here: the next send resumes it. A hidden project comes back with it. */
  unarchive(id: string): Session {
    const session = this.get(id);
    if (this.deps.projects.get(session.projectId).archived) this.deps.projects.unarchive(session.projectId);
    if (!session.archived) return session;
    const restored = this.update(id, { archived: false });
    // IDX-66: a restored chat next to another one in a quick chat makes it a project (one quick chat = one conversation).
    this.keepQuickChatSingle(session.projectId, session.kind);
    return restored;
  }

  /** Settings ▸ Connections (audit Later): MCP servers of `id` when it runs, else of the most recent running Claude session. */
  async mcpStatus(id: string | undefined): Promise<{ sessionId: string | null; servers: McpServer[] }> {
    const candidates = [...(id ? [id] : []), ...this.store.listSessions({}).map((s) => s.id).filter((s) => s !== id)];
    for (const sid of candidates) {
      const driver = this.usableDriver(sid);
      if (driver && isClaude(driver)) return { sessionId: sid, servers: await driver.mcpServers() };
    }
    return { sessionId: null, servers: [] };
  }

  /** Full-text search over message text (⌘K, audit Later). */
  search(query: string, limit?: number): SessionSearchHit[] {
    return this.store.searchMessages(query, { limit: limit ?? SEARCH.defaultLimit, radius: SEARCH.snippetRadiusChars });
  }

  messages(id: string, opts: { beforeTs?: number | undefined; beforeId?: string | undefined; limit?: number | undefined } = {}): { messages: Message[]; pendingPermissions: Permission[] } {
    this.get(id);
    return {
      messages: this.store.listMessages(id, { beforeTs: opts.beforeTs, beforeId: opts.beforeId, limit: opts.limit ?? MESSAGE_PAGE_SIZE }),
      pendingPermissions: this.store.pendingPermissions(id),
    };
  }

  /**
   * Hands the turn to the driver. The driver emits the user message itself (contract id rule:
   * user message id = the returned `messageId`), so the host persists it from that event.
   * A session that is not live is resumed first.
   */
  async send(id: string, input: UserInput): Promise<{ messageId: string }> {
    const session = this.get(id);
    if (session.archived) throw conflict('Session is archived');
    // IDX-63: never write on top of turns a terminal added; reload them first (and restart a stale CLI).
    await this.syncFromTranscript(id);
    if (this.needsLaunch(id)) {
      const resumed = await this.resume(id);
      if (this.needsLaunch(id)) {
        const cause = this.launchErrors.get(id);
        if (isClaudeNotFound(cause)) throw cause;
        throw conflict(resumed.lastError ?? 'Session could not be resumed');
      }
    }
    const driver = this.requireLive(id);
    const first = !this.store.hasUserMessage(id);
    try {
      if (session.status !== 'working') this.sentAt.set(id, this.deps.now());
      const sent = await driver.send(toSendInput(input));
      this.deps.metrics?.count(`prompts.${session.kind}`);
      if (first) this.titleFromFirstPrompt(id, input.text);
      return sent;
    } catch (err) {
      this.setStatus(id, 'error', { error: `Send failed: ${errorMessage(err)}` });
      throw err;
    }
  }

  /** IDX-63: withdraw a queued message before Claude takes it. False = already delivered (or nothing to cancel). */
  async cancelQueued(id: string, messageId: string): Promise<{ cancelled: boolean }> {
    this.get(id);
    const driver = this.usableDriver(id);
    if (!driver || !canQueue(driver)) return { cancelled: false };
    return { cancelled: await driver.cancelQueued(messageId) };
  }

  /** IDX-63: phone access of a chat as the running CLI last reported it. */
  phoneState(id: string): PhoneState {
    this.get(id);
    return this.phone.get(id) ?? { status: 'off' };
  }

  /** IDX-63: remember the per-chat choice and apply it (a chat that isn't running is resumed: the phone needs its CLI). */
  async setPhoneAccess(id: string, enabled: boolean): Promise<PhoneState> {
    this.get(id);
    this.update(id, { phoneAccess: enabled });
    if (enabled && this.needsLaunch(id)) {
      await this.resume(id); // the launch turns phone access on itself (the chat now wants it): don't ask twice
      const inFlight = this.phoneApplying.get(id);
      if (inFlight) return inFlight;
      const now = this.phone.get(id);
      if (now && now.status !== 'error') return now;
    }
    return this.applyPhone(id, enabled);
  }

  /** IDX-63: what the user's Claude settings say (never throws). */
  claudeDefaults(): ClaudeDefaults {
    try {
      return this.deps.claudeDefaults?.() ?? NO_CLAUDE_DEFAULTS;
    } catch (err) {
      this.deps.log('reading Claude settings failed', err);
      return NO_CLAUDE_DEFAULTS;
    }
  }

  /**
   * IDX-63: Claude Code conversations in a project's folder (all IDX projects when none is given), newest first.
   * `recentOnly` = the automatic list (⌘K): touched in the last TERMINAL_CHATS.recentDays and not already in IDX.
   */
  async terminalChats(opts: { projectId?: string | undefined; limit?: number | undefined; recentOnly?: boolean | undefined } = {}): Promise<TerminalChat[]> {
    const projects = opts.projectId ? [this.deps.projects.get(opts.projectId)] : this.deps.projects.list();
    const limit = opts.limit ?? TERMINAL_CHATS.listLimit;
    const since = this.deps.now() - TERMINAL_CHATS.recentDays * DAY_MS;
    const out: TerminalChat[] = [];
    for (const project of projects) {
      let rows: Awaited<ReturnType<typeof listClaudeSessions>>;
      try {
        rows = await listClaudeSessions({ dir: project.path, limit: Math.max(limit, TERMINAL_CHATS.scanLimit) }, this.deps.claudeSessions);
      } catch (err) {
        this.deps.log(`listing terminal chats for ${project.path} failed`, err);
        continue;
      }
      for (const r of rows) {
        const held = this.store.findByProviderSession(r.providerSessionId);
        if (opts.recentOnly && (held !== undefined || r.lastModified < since)) continue;
        out.push({
          providerSessionId: r.providerSessionId, title: r.title || DEFAULT_SESSION_TITLE, lastModified: r.lastModified, projectId: project.id,
          ...(r.gitBranch ? { gitBranch: r.gitBranch } : {}), ...(r.firstPrompt ? { firstPrompt: r.firstPrompt } : {}),
          ...(held ? { sessionId: held.id } : {}),
        });
      }
    }
    return out.sort((a, b) => b.lastModified - a.lastModified).slice(0, limit);
  }

  /**
   * IDX-63: open a terminal chat in IDX. Its history is read from the transcript; nothing runs until the next send,
   * which resumes the same conversation (no fork). A conversation IDX already holds returns that chat.
   */
  async importTerminal(projectId: string, providerSessionId: string, permissionMode?: PermissionMode | undefined): Promise<Session> {
    const held = this.store.findByProviderSession(providerSessionId);
    if (held) return held.archived ? this.unarchive(held.id) : held;
    const project = this.deps.projects.get(projectId);
    const fns = this.deps.claudeSessions;
    const info = await (fns ?? realSessionFns).getSessionInfo(providerSessionId, { dir: project.path });
    if (info === undefined) throw notFound('terminal chat', providerSessionId);
    const now = this.deps.now();
    const id = newId();
    // Read everything before recording the chat: a failed read leaves nothing behind (a retry imports cleanly).
    const history = await loadClaudeHistory(providerSessionId, id, { dir: project.path, now: () => now, ...(fns ? { fns } : {}) });
    const mark = await transcriptMark(providerSessionId, { dir: project.path, fns });
    const session: Session = {
      id, projectId: project.id, profileId: DEFAULT_PROFILE_ID, kind: 'claude',
      title: (info.customTitle ?? info.summary).trim().slice(0, TERMINAL_CHATS.titleMax) || DEFAULT_SESSION_TITLE, status: 'idle',
      providerSessionId, permissionMode: permissionMode ?? this.claudeDefaults().permissionMode ?? 'ask',
      createdAt: info.createdAt ?? now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    for (const m of history.messages) this.store.upsertMessage({ id: m.id, sessionId: session.id, role: m.role, parts: m.parts, ts: m.ts });
    for (const c of history.checkpoints) this.store.setCheckpoint(c.messageId, c.checkpointId);
    // The mark also tells resume that this conversation exists even if it shows no user text (image-only, commands).
    this.store.setTranscriptMark(session.id, mark ?? { lastModified: info.lastModified, fileSize: info.fileSize ?? 0, leaf: null });
    this.keepQuickChatSingle(project.id, session.kind);
    const out = this.get(session.id);
    this.emit(session.id, { type: 'session', session: out });
    return out;
  }

  async interrupt(id: string): Promise<void> {
    this.get(id);
    await this.usableDriver(id)?.interrupt();
  }

  /** IDX-62: stop one task (subagent, background shell, monitor) of a running Claude chat. */
  async stopTask(id: string, taskId: string): Promise<void> {
    this.get(id);
    const driver = this.requireLive(id);
    if (!isClaude(driver)) throw conflict('Only Claude chats run tasks');
    await driver.stopTask(taskId);
  }

  /**
   * RPC `{ decision, message?, answers?, mode? }` → contract `PermissionAnswer`. `message` is a deny's reason,
   * `answers` an AskUserQuestion reply, `mode` a plan approval's switch (IDX-64): the driver sends it to the SDK
   * with the allow, and the chat's stored mode follows so the picker shows it.
   */
  async answerPermission(id: string, permissionId: string, decision: PermissionDecision, extra: AnswerExtra = {}): Promise<Permission> {
    const permission = this.store.getPermission(permissionId);
    if (!permission || permission.sessionId !== id) throw notFound('permission', permissionId);
    if (permission.resolvedAs !== undefined) throw conflict('Permission already answered');
    const driver = this.requireLive(id);
    driver.answerPermission(permissionId, decision === 'deny'
      ? { decision, ...(extra.message ? { message: extra.message } : {}) }
      : decision === 'allow'
        ? { decision, ...(extra.answers ? { answers: extra.answers } : {}), ...(extra.mode ? { mode: extra.mode } : {}) }
        : { decision });
    if (decision === 'allow' && extra.mode) this.update(id, { permissionMode: extra.mode });
    // The driver normally echoes `permissionResolved`; resolve here too in case it does not.
    const resolved = this.onPermissionResolved(id, permissionId, decision);
    if (!resolved) throw notFound('permission', permissionId);
    return resolved;
  }

  async setModel(id: string, model: string): Promise<Session> {
    this.get(id);
    await this.usableDriver(id)?.setModel(model);
    return this.update(id, { model });
  }

  /**
   * `/` menu (subsystem D, IDX-45): the live driver's `supportedCommands()`; while the session is not running (or
   * there is none yet) the last list this project's sessions reported, else the last list seen anywhere.
   */
  async commands(projectId: string | undefined, id: string | undefined): Promise<SlashCommand[]> {
    const session = id ? this.get(id) : undefined;
    const project = session?.projectId ?? projectId;
    const driver = id ? this.usableDriver(id) : undefined;
    if (driver && !isClaude(driver) && hasCatalog(driver)) return toSlashCommands(await driver.supportedCommands());
    if (session && session.kind !== 'claude') return []; // the cache holds Claude's commands
    if (driver && isClaude(driver) && project) {
      const live = toSlashCommands(await driver.supportedCommands());
      this.commandCache.write(project, live);
      if (live.length > 0) return live;
    }
    return this.commandCache.read(project);
  }

  /**
   * Model picker + sidebar names: the live driver's `supportedModels()` when the session runs (and the
   * cache is refreshed from it); otherwise the last list any Claude driver reported (IDX-10).
   */
  async models(id: string | undefined, profileId?: string | undefined): Promise<ModelInfo[]> {
    // IDX-38: a Gemini draft (no chat yet) has no model list until its CLI runs; never offer Claude's aliases.
    if (!id && profileId && this.deps.profiles.get(profileId).provider === 'gemini') return [];
    if (id) {
      const session = this.get(id);
      const driver = this.usableDriver(id);
      // IDX-38: Gemini's models come from its running CLI only; the cache holds Claude's.
      if (session.kind !== 'claude') {
        const list = driver && hasCatalog(driver) ? (await driver.supportedModels()).map(toModelInfo) : [];
        this.deps.accountSignals?.models(session.profileId, list, 'acp');
        return list;
      }
      if (driver && isClaude(driver)) {
        const live = (await driver.supportedModels()).map(toModelInfo);
        this.deps.accountSignals?.models(session.profileId, live, 'cli');
        // The shared cold-start cache is the default account's list; another account's would mislead it.
        if (session.profileId === this.deps.profiles.defaultFor('claude')) this.modelCache.write(live);
        if (live.length > 0) return live;
      }
    }
    const cached = this.modelCache.read();
    // Nothing ever seen (first launch): wait for the CLI's own list instead of showing only "default".
    return cached.length > 0 || !this.deps.modelProbe ? cached : this.probeModels();
  }

  /** Startup: probe the CLI's model list when the cache is missing or older than MODELS.probeMaxAgeMs. Never throws. */
  refreshModelsIfStale(): Promise<ModelInfo[]> {
    if (!this.deps.modelProbe || this.modelCache.ageMs() < MODELS.probeMaxAgeMs) return Promise.resolve(this.modelCache.read());
    return this.probeModels();
  }

  /** One probe at a time; a failure is logged and the cache (possibly empty) stands. */
  private probeModels(): Promise<ModelInfo[]> {
    const probe = this.deps.modelProbe;
    if (!probe) return Promise.resolve(this.modelCache.read());
    // Promise.resolve().then: a probe that throws synchronously, or a cache write that fails (EISDIR, ENOSPC),
    // lands in the catch like any other failure, so this never rejects.
    this.probing ??= Promise.resolve()
      .then(() => probe())
      .then((list) => { this.modelCache.write(list.map(toModelInfo)); })
      .catch((err: unknown) => { this.deps.log('model list probe failed', err); })
      .then(() => this.modelCache.read())
      .finally(() => { this.probing = null; });
    return this.probing;
  }

  /** Per-turn unified diffs; `messageId` is the turn summary carrying `files_changed`. */
  async diff(sessionId: string, messageId: string): Promise<FileDiff[]> {
    const session = this.get(sessionId);
    const diffs = await this.snapshots.diff(sessionId, messageId, this.deps.projects.get(session.projectId).path);
    if (diffs === null) throw notFound('diff', messageId);
    return diffs;
  }

  /** Revert a file (or one hunk) of a turn to its pre-turn content (audit Later). Never overwrites later edits. */
  async revert(sessionId: string, messageId: string, path: string, hunk?: number): Promise<{ path: string; reverted: 'file' | 'hunk' }> {
    const session = this.get(sessionId);
    const r = await this.snapshots.revert(sessionId, messageId, this.deps.projects.get(session.projectId).path, path, hunk);
    if (r.ok) return { path, reverted: r.reverted };
    if (r.reason === 'not_found') throw notFound(hunk === undefined ? 'file in this turn' : 'hunk in this turn', hunk === undefined ? path : `${path}#${hunk}`);
    if (r.reason === 'changed') throw conflict(`${path} changed after this turn; revert it by hand`);
    throw invalid(`${path} has no pre-turn copy to revert to`);
  }

  /** Fire-and-forget after a successful launch: remember the CLI's list for the next cold start. */
  private captureModels(driver: SessionDriver, projectId: string, profileId?: string): void {
    if (!isClaude(driver)) return;
    driver.supportedModels().then(
      (list) => {
        const infos = list.map(toModelInfo);
        if (profileId !== undefined) this.deps.accountSignals?.models(profileId, infos, 'cli');
        // IDX-78: the shared cold-start cache is the default account's; another account's list stays with it.
        if (profileId === undefined || profileId === this.deps.profiles.defaultFor('claude')) this.modelCache.write(infos);
      },
      (err: unknown) => this.deps.log('model list capture failed', err),
    );
    driver.supportedCommands().then(
      (list) => this.commandCache.write(projectId, toSlashCommands(list)),
      (err: unknown) => this.deps.log('command list capture failed', err),
    );
  }

  async setMode(id: string, mode: PermissionMode): Promise<Session> {
    this.get(id);
    await this.usableDriver(id)?.setMode(mode);
    return this.update(id, { permissionMode: mode });
  }

  /**
   * Brings a session's driver back. No-op when it is live and healthy. A dead (status `error`) or
   * paused driver is resumed on the same instance. A session that was never prompted has no
   * transcript yet, so it is started fresh. Failure never throws: the session shows
   * "Resume failed" (status `error`) instead of silently becoming something else.
   */
  /**
   * IDX-68 "Continue with another account…": the user moves this chat to another account of the same CLI (never
   * automatic, never a silent fallback). A metered target needs a confirm for the project. The running driver stops;
   * the chat resumes on the new account (its transcript is shared into IDX-made account folders).
   */
  async setAccount(id: string, profileId: string, meteredConsent?: boolean): Promise<Session> {
    const session = this.get(id);
    const target = this.deps.profiles.get(profileId);
    if (session.kind === 'shell' || target.provider !== session.kind) throw conflict(`${target.label} is not a ${session.kind === 'gemini' ? 'Gemini' : 'Claude'} account`);
    this.deps.profiles.requireConsent(profileId, session.projectId, meteredConsent);
    if (session.profileId === profileId) return session;
    await this.stop(id);
    this.update(id, { profileId });
    return this.resume(id);
  }

  resume(id: string, opts: { quietIfCliMissing?: boolean } = {}): Promise<Session> {
    const inFlight = this.resuming.get(id);
    if (inFlight) return inFlight;
    const p = this.resumeOnce(id, opts).finally(() => { if (this.resuming.get(id) === p) this.resuming.delete(id); });
    this.resuming.set(id, p);
    return p;
  }

  private async resumeOnce(id: string, opts: { quietIfCliMissing?: boolean }): Promise<Session> {
    const session = this.get(id);
    if (session.archived) throw conflict('Session is archived');
    if (!this.needsLaunch(id)) return session;
    const hadPending = this.expirePendingPermissions(id);
    await this.syncFromTranscript(id);
    const from: LaunchFrom = session.providerSessionId && (this.store.hasUserMessage(id) || this.store.getTranscriptMark(id) !== undefined)
      ? { kind: 'resume', providerSessionId: session.providerSessionId, fork: false }
      : { kind: 'start' };
    try {
      await this.launch(session, from);
    } catch (err) {
      // Host start with no Claude Code: the session never ran, so it is not an error to flag on every row (IDX-46).
      if (opts.quietIfCliMissing && isClaudeNotFound(err)) return session.status === 'working' ? this.setStatus(id, 'idle') : this.get(id);
      // IDX-38: eager resume of a Gemini chat that cannot start (no CLI, not signed in) stays quiet too; a send says why.
      if (opts.quietIfCliMissing && (isGeminiNotFound(err) || session.kind === 'gemini')) {
        this.deps.log(`eager resume of gemini chat ${id} skipped: ${errorMessage(err)}`);
        return this.setStatus(id, session.status === 'working' || session.status === 'error' ? 'idle' : session.status);
      }
      // A never-prompted session is started, not resumed: say so (IDX-46).
      return this.setStatus(id, 'error', { error: launchError(from.kind === 'start' ? 'Start' : 'Resume', err) });
    }
    const entry = this.live.get(id);
    if (entry) entry.paused = false;
    const stale = session.status === 'working' || session.status === 'error' || (session.status === 'needs_you' && hadPending);
    return stale ? this.setStatus(id, 'idle') : this.get(id);
  }

  /**
   * One-writer rule (spec §6): pauses the chat driver so a terminal can `claude --resume` the same
   * provider session. A session with no live driver is already safe to hand off. The driver's
   * `paused` event marks the entry paused; `resume()` later brings the chat back on the same instance.
   */
  async pauseForHandoff(id: string): Promise<HandoffTarget> {
    const session = this.get(id);
    if (session.kind === 'gemini') return this.stopForGeminiTerminal(id);
    if (session.kind !== 'claude') throw invalid(`Only Claude and Gemini sessions can be opened in a terminal (this one is ${session.kind})`);
    const project = this.deps.projects.get(session.projectId);
    const entry = this.live.get(id);
    if (entry && !entry.paused && isClaudeDriver(entry.driver)) {
      const info = await entry.driver.pause();
      entry.paused = true;
      return { providerSessionId: info.providerSessionId, cwd: info.cwd, profileId: session.profileId };
    }
    if (entry && !entry.paused) await this.stop(id);
    const latest = this.get(id);
    if (!latest.providerSessionId) throw conflict('Session has no provider session to open in a terminal yet');
    return { providerSessionId: latest.providerSessionId, cwd: project.path, profileId: latest.profileId };
  }

  /**
   * IDX-38 "Open Gemini in terminal": gemini --acp has no pause, so the chat driver stops (one writer) and the terminal
   * runs `gemini --resume <id>` on the same session file; sending from the chat later reloads it (session/load).
   */
  private async stopForGeminiTerminal(id: string): Promise<HandoffTarget> {
    if (this.live.has(id)) await this.stop(id);
    const latest = this.get(id);
    if (!latest.providerSessionId) throw conflict('Session has no provider session to open in a terminal yet');
    return { providerSessionId: latest.providerSessionId, cwd: this.deps.projects.get(latest.projectId).path, profileId: latest.profileId, kind: 'gemini' };
  }

  async fork(id: string): Promise<Session> {
    const source = this.get(id);
    if (!source.providerSessionId || !this.store.hasUserMessage(id)) throw conflict('Session has no provider history to fork yet');
    this.factoryFor(source.kind);
    const now = this.deps.now();
    const session: Session = {
      id: newId(), projectId: source.projectId, profileId: source.profileId, kind: source.kind,
      title: `${source.title} (fork)`, status: 'idle',
      ...(source.model === undefined ? {} : { model: source.model }),
      ...(source.permissionMode === undefined ? {} : { permissionMode: source.permissionMode }),
      createdAt: now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    this.store.copyMessages(source.id, session.id);
    this.keepQuickChatSingle(session.projectId, session.kind);
    // IDX-62: the fork's CLI never ran the source's tasks; copied "running" rows would never end.
    this.store.stopStaleTasks('Not part of this fork', this.deps.now(), session.id);
    this.emit(session.id, { type: 'session', session: this.get(session.id) });
    try {
      await this.launch(session, { kind: 'resume', providerSessionId: source.providerSessionId, fork: true });
    } catch (err) {
      return this.setStatus(session.id, 'error', { error: launchError('Fork', err) });
    }
    return this.get(session.id);
  }

  /**
   * Spec §8: on host start the N most recent Claude sessions resume eagerly, at most
   * `concurrency` at a time (each resume spawns a CLI process; all at once spikes startup CPU).
   */
  async resumeRecent(count: number, concurrency: number = PERF.eagerResumeConcurrency, first: readonly string[] = []): Promise<Session[]> {
    const candidates = this.resumeOrder(count, first);
    const out: Session[] = new Array<Session>(candidates.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < candidates.length) {
        const i = next++;
        out[i] = await this.resume(candidates[i]!.id, { quietIfCliMissing: true });
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, candidates.length)) }, worker));
    return out;
  }

  /**
   * Polish A: the eager set in launch order. Chats on screen in a restored window (`first`, in window order) go before
   * the most recent ones, whatever their age; then the N most recent fill the rest. Unknown, archived, non-Claude or
   * never-prompted ids in `first` are skipped (nothing to resume).
   */
  resumeOrder(count: number, first: readonly string[] = []): Session[] {
    const seen = new Set<string>();
    const out: Session[] = [];
    for (const id of first) {
      const s = this.store.getSession(id);
      if (!s || seen.has(id) || s.archived || !eagerResumable(s) || this.meteredQuiet(s)) continue;
      seen.add(id);
      out.push(s);
    }
    for (const s of this.store.recentResumable(['claude', 'gemini'], count).filter((x) => eagerResumable(x) && !this.meteredQuiet(x))) {
      if (out.length >= Math.max(count, seen.size)) break;
      if (!seen.has(s.id)) { seen.add(s.id); out.push(s); }
    }
    return out;
  }

  /**
   * A session stored as `working` with no live driver was cut off by a previous host exit; nothing is
   * running it, so it would pulse "Working…" forever. Settles those to idle (host start). Returns their ids.
   */
  settleOrphans(): string[] {
    const ids = this.store.listSessions({ includeArchived: true })
      .filter((s) => s.status === 'working' && !this.live.has(s.id)).map((s) => s.id).sort();
    for (const id of ids) this.setStatus(id, 'idle');
    // IDX-62: tasks (subagents, background shells) died with the previous host's CLIs.
    for (const m of this.store.stopStaleTasks('IDX restarted', this.deps.now())) {
      if (!this.live.has(m.sessionId)) this.emit(m.sessionId, { type: 'message', message: m });
    }
    return ids;
  }

  async stopProject(projectId: string): Promise<void> {
    const ids = [...this.live.keys()].filter((id) => this.store.getSession(id)?.projectId === projectId);
    await Promise.all(ids.map((id) => this.stop(id)));
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }

  // ---- internals ----

  /**
   * IDX-66: one quick chat = one conversation. A second chat landing in a quick chat anyway (an older client's ⌘T, Fork, a
   * terminal import) saves it as a project in place, so the sidebar never shows a quick chat holding several chats.
   */
  private keepQuickChatSingle(projectId: string, kind: SessionKind): void {
    if (kind === 'shell') return;
    const project = this.deps.projects.get(projectId);
    if (project.kind === 'sandbox' && this.deps.projects.chatCount(projectId) > 1) this.deps.projects.saveAsProject(projectId);
  }

  /** First prompt: names a default-named sandbox (every window sees it via project.changed) and an untitled session. */
  private titleFromFirstPrompt(id: string, text: string): void {
    this.guard(id, 'auto-title', () => {
      const session = this.get(id);
      this.store.setPreview(id, text);
      this.deps.projects.autoTitle(session.projectId, text);
      const title = titleFromPrompt(text);
      if (title && (session.title === DEFAULT_SESSION_TITLE || LEGACY_DEFAULT_SESSION_TITLES.includes(session.title))) this.update(id, { title });
    });
  }

  private async ensureCli(kind: SessionKind): Promise<string | undefined> {
    if (kind === 'gemini') { await this.deps.geminiCli?.ensure(); return undefined; }
    return kind === 'claude' && this.deps.claudeCli ? this.deps.claudeCli.ensure() : undefined;
  }

  /** IDX-68: a chat on a metered account is never woken by IDX on its own (no eager resume at startup). */
  private meteredQuiet(s: Session): boolean {
    try { return this.deps.profiles.isMetered(s.profileId); } catch { return false; }
  }

  /** IDX-38: a chat follows its profile's provider (a Gemini profile never runs Claude). */
  private kindFor(kind: SessionKind, profileId: string | undefined): SessionKind {
    if (kind !== 'claude') return kind;
    return this.deps.profiles.get(profileId ?? DEFAULT_PROFILE_ID).provider === 'gemini' ? 'gemini' : kind;
  }

  private factoryFor(kind: SessionKind): DriverFactory {
    const factory = this.deps.drivers[kind];
    if (!factory) throw invalid(`No driver registered for ${kind} sessions`);
    return factory;
  }

  /**
   * Starts or resumes the session's driver. An existing live entry (a dead or paused driver) is
   * reused: the contract allows `resume()` on the same instance. A freshly created driver that
   * fails is discarded; a reused one is kept so a later retry can try it again.
   */
  private async launch(session: Session, from: LaunchFrom): Promise<void> {
    try {
      await this.launchOnce(session, from);
      this.launchErrors.delete(session.id);
    } catch (err) {
      const cause = this.deps.claudeCli && session.kind === 'claude' && !isClaudeNotFound(err) && SDK_MISSING_BINARY.test(errorMessage(err))
        ? claudeNotFoundError({ found: false, signedIn: null, tried: [], error: errorMessage(err) })
        : err;
      this.launchErrors.set(session.id, cause);
      throw cause;
    }
  }

  private async launchOnce(session: Session, from: LaunchFrom): Promise<void> {
    const cliPath = await this.ensureCli(session.kind);
    let existing = this.live.get(session.id);
    if (existing && cliPath !== undefined && existing.cliPath !== cliPath) {
      // The CLI moved (Settings ▸ Claude Code path, or a fresh install): a new driver spawns the new one.
      await this.stop(session.id);
      existing = undefined;
    }
    const entry = existing ?? this.attach(session.id, this.factoryFor(session.kind)(session.id));
    entry.cliPath = cliPath;
    const project = this.deps.projects.get(session.projectId);
    const opts: StartOptions = {
      cwd: project.path,
      mode: session.permissionMode ?? 'ask',
      ...(session.model === undefined ? {} : { model: session.model }),
      profileEnv: {},
    };
    // IDX-63: thinking summaries like the terminal (`showThinkingSummaries`; summaries unless turned off).
    if (session.kind === 'claude' && this.claudeDefaults().showThinkingSummaries) opts.thinkingDisplay = CLAUDE_PARITY.defaultThinkingDisplay;
    try {
      // IDX-68 defence in depth: every launch (start, resume, fork, eager) re-checks a metered account's confirm.
      this.deps.profiles.requireConsent(session.profileId, session.projectId, false);
      // Decrypted only here, for the spawn (IDX-34); a locked or unavailable secret store fails the launch.
      const launchEnv = await this.deps.profiles.resolveLaunch(session.profileId);
      opts.profileEnv = launchEnv.env;
      opts.envUnset = launchEnv.unset;
      if (from.kind === 'resume') await entry.driver.resume({ ...opts, providerSessionId: from.providerSessionId, fork: from.fork });
      else await entry.driver.start(opts);
      this.captureModels(entry.driver, session.projectId, session.profileId);
      if (this.wantsPhone(this.get(session.id))) void this.applyPhone(session.id, true);
    } catch (err) {
      if (!existing) {
        entry.detach();
        this.live.delete(session.id);
      }
      throw err;
    }
  }

  /** Subscribes the host to every contract event of a driver; `detach` removes exactly these listeners. */
  private attach(sessionId: string, driver: SessionDriver): LiveDriver {
    const ev = driver.events;
    const deltas = new DeltaBatcher((d) => this.deps.broadcast('session.event', { sessionId, event: d }), PERF.deltaBatchMs);
    const entry: LiveDriver = { driver, detach: () => undefined, paused: false, deltas };
    const on = <K extends keyof DriverEvents>(name: K, apply: (...args: DriverEvents[K]) => void): (() => void) => {
      const listener = (...args: DriverEvents[K]): void => this.guard(sessionId, name, () => apply(...args));
      // EventEmitter<T>'s overloads cannot be satisfied through a generic K; the listener type is exact per K.
      ev.on(name, listener as never);
      return () => { ev.off(name, listener as never); };
    };
    const offs = [
      on('message', (m) => this.onMessage(sessionId, m)),
      on('delta', (d) => { this.firstToken(sessionId); deltas.push(d); }),
      on('permission', (p) => this.onPermission(sessionId, p)),
      on('permissionResolved', (r) => this.onPermissionResolved(sessionId, r.id, r.resolvedAs)),
      on('status', (st) => {
        const was = this.store.getSession(sessionId)?.status;
        this.setStatus(sessionId, st.status, { attention: st.attention, error: st.detail });
        // IDX-63: a turn IDX ran is over: remember where the transcript stands (outside changes show as a moved leaf).
        if (was === 'working' && st.status !== 'working') void this.recordMark(sessionId, st.status !== 'error');
      }),
      on('messageRemoved', (r) => { this.emit(sessionId, { type: 'message_removed', messageId: r.id }); }),
      on('providerSession', (e) => { this.update(sessionId, { providerSessionId: e.providerSessionId }); }),
      on('init', (info) => this.deps.log(`session ${sessionId}: claude ${info.claudeCodeVersion}, model ${info.model}`)),
      on('checkpoint', (c) => {
        const message = this.store.setCheckpoint(c.messageId, c.checkpointId);
        if (message?.sessionId === sessionId) this.emit(sessionId, { type: 'message', message });
      }),
      on('paused', () => {
        entry.paused = true;
        this.setStatus(sessionId, 'idle');
        this.setPhone(sessionId, { status: 'off' });
      }),
      on('failure', (f) => {
        this.deps.metrics?.count('errors.session');
        this.deps.recordError?.(f.message, sessionId);
        this.setStatus(sessionId, 'error', { attention: 'error', error: f.message });
        this.setPhone(sessionId, { status: 'off' }); // the CLI (and its Remote Control link) is gone
      }),
      on('fileWillChange', (e) => { this.snapshots.fileWillChange(sessionId, e.path); }),
      on('activity', (activity) => { this.emit(sessionId, { type: 'activity', activity }); }),
      // IDX-78: the chat's account learns its usage / plan from this CLI (never polled).
      on('usage', (info) => { this.deps.accountSignals?.usage(this.get(sessionId).profileId, info); }),
      on('account', (info) => { this.deps.accountSignals?.account(this.get(sessionId).profileId, info); }),
    ];
    entry.detach = () => { for (const off of offs) off(); deltas.flush(); deltas.dispose(); };
    this.live.set(sessionId, entry);
    return entry;
  }

  /** `message` events are upserts by id; partial (still streaming) ones are broadcast only. */
  private onMessage(sessionId: string, m: DriverMessage): void {
    const message: Message = {
      id: m.id, sessionId, role: m.role, parts: m.parts, ts: m.ts,
      ...(m.queued ? { queued: true } : {}),
      ...(m.parentToolUseId ? { parentToolUseId: m.parentToolUseId } : {}),
    };
    // Partial (streaming) and queued (not yet delivered, IDX-63) messages are shown, never stored.
    const out = m.partial || m.queued ? message : this.store.upsertMessage(message);
    this.store.updateSession(sessionId, { lastEventAt: this.deps.now() });
    this.emit(sessionId, { type: 'message', message: out });
    if (!m.partial && !m.queued) { this.trackTurn(sessionId, out); this.countMessage(sessionId, out); }
  }

  /** IDX-67: send → first streamed token, once per send (a missing delta stream records nothing). */
  private firstToken(sessionId: string): void {
    const t0 = this.sentAt.get(sessionId);
    if (t0 === undefined || !this.deps.metrics) return;
    this.sentAt.delete(sessionId);
    const ms = this.deps.now() - t0;
    if (ms <= OBSERVABILITY.metrics.firstTokenMaxMs) this.deps.metrics.timing('firstToken', ms);
  }

  /** IDX-67: tool calls by name, and a turn's tokens and cost by model, from a completed message. Names only. */
  private countMessage(sessionId: string, message: Message): void {
    const metrics = this.deps.metrics;
    if (!metrics || message.role === 'user' || this.counted.has(message.id)) return;
    this.counted.add(message.id);
    if (this.counted.size > OBSERVABILITY.metrics.seenMessagesMax) {
      const oldest = this.counted.values().next().value;
      if (oldest !== undefined) this.counted.delete(oldest);
    }
    const session = this.store.getSession(sessionId);
    const model = session?.model ?? 'default';
    for (const part of message.parts) {
      if (part.type === 'tool_use') metrics.count(`tools.${part.name}`);
      else if (part.type === 'usage') {
        metrics.count(`turns.${session?.kind ?? 'unknown'}`);
        metrics.count(`tokens.in.${model}`, part.inputTokens);
        metrics.count(`tokens.out.${model}`, part.outputTokens);
        metrics.count(`cost.${model}`, part.costUsd);
      }
    }
  }

  /**
   * Per-turn snapshots: a user message opens a turn; the summary's `files_changed` closes it. Once the
   * snapshots are stored the summary is re-emitted with `diff: true` so the UI offers "Open diff".
   */
  private trackTurn(sessionId: string, message: Message): void {
    if (message.role === 'user') {
      const session = this.store.getSession(sessionId);
      // beginTurn keeps a turn that already captured files, so a queued message folded mid-turn doesn't reset it,
      // and a late one (delivered after the previous result) opens its own turn.
      if (session) this.snapshots.beginTurn(sessionId, this.deps.projects.get(session.projectId).path);
      return;
    }
    const part = message.parts.find((p) => p.type === 'files_changed');
    if (!part || part.type !== 'files_changed' || part.diff === true) return;
    void this.snapshots.finishTurn(sessionId, message.id, part.files.map((f) => f.path)).then((ok) => {
      if (!ok) return;
      const parts = message.parts.map((p) => (p.type === 'files_changed' ? { ...p, diff: true } : p));
      const updated = this.store.upsertMessage({ ...message, parts });
      this.emit(sessionId, { type: 'message', message: updated });
    }).catch((err: unknown) => this.deps.log(`turn diff for ${sessionId} failed`, err));
  }

  private onPermission(sessionId: string, p: DriverPermission): void {
    const permission: Permission = {
      id: p.id, sessionId, tool: p.tool, input: p.input, suggestions: p.suggestions, ts: this.deps.now(),
      toolUseId: p.toolUseId, allowAlways: p.allowAlways, defaultToNo: p.defaultToNo, isQuestion: p.isQuestion,
      ...(p.title === undefined ? {} : { title: p.title }),
      ...(p.description === undefined ? {} : { description: p.description }),
      ...(p.displayName === undefined ? {} : { displayName: p.displayName }),
      ...(p.blockedPath === undefined ? {} : { blockedPath: p.blockedPath }),
      ...(p.decisionReason === undefined ? {} : { decisionReason: p.decisionReason }),
    };
    this.store.insertPermission(permission);
    this.emit(sessionId, { type: 'permission', permission });
    this.setStatus(sessionId, 'needs_you', { attention: 'permission' });
  }

  /** Resolves a pending row once; returns the stored permission (resolved or not). */
  private onPermissionResolved(sessionId: string, permissionId: string, resolution: PermissionResolution): Permission | undefined {
    const current = this.store.getPermission(permissionId);
    if (!current || current.sessionId !== sessionId) return undefined;
    if (current.resolvedAs !== undefined) return current;
    const resolved = this.store.resolvePermission(permissionId, resolution);
    if (resolution === 'deny') this.deps.metrics?.count('denials');
    else if (resolution !== 'cancelled') this.deps.metrics?.count('approvals');
    this.emit(sessionId, { type: 'permission', permission: resolved });
    return resolved;
  }

  /** A driver event that fails to apply is logged and never crashes the host. */
  private guard(sessionId: string, event: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log(`failed to apply ${event} for session ${sessionId}`, err);
    }
  }

  /** Not live, paused for a terminal, or dead (the contract driver reports `error` once its process is gone). */
  private needsLaunch(id: string): boolean {
    const entry = this.live.get(id);
    return !entry || entry.paused || entry.driver.status === 'error';
  }

  /** Resolves every still-pending permission as `deny` (they died with the old process). Returns whether any existed. */
  private expirePendingPermissions(id: string): boolean {
    const pending = this.store.pendingPermissions(id);
    for (const p of pending) this.emit(id, { type: 'permission', permission: this.store.resolvePermission(p.id, 'deny') });
    return pending.length > 0;
  }

  /** The live driver when it can take commands (not paused, not dead). */
  private usableDriver(id: string): SessionDriver | undefined {
    return this.needsLaunch(id) ? undefined : this.live.get(id)?.driver;
  }

  private requireLive(id: string): SessionDriver {
    const driver = this.usableDriver(id);
    if (!driver) throw conflict('Session is not running; resume it first');
    return driver;
  }

  private async stop(id: string): Promise<void> {
    const entry = this.live.get(id);
    if (!entry) return;
    this.live.delete(id);
    this.setPhone(id, { status: 'off' });
    try {
      // Still attached while it stops, so its last messages (tasks it marks stopped, a flushed reply) are persisted.
      await entry.driver.stop();
    } catch (err) {
      this.deps.log(`driver stop failed for ${id}`, err);
    } finally {
      entry.detach();
    }
  }

  /** IDX-63: per-chat choice, else Settings ▸ phone access default (`follow-claude` = `remoteControlAtStartup`). */
  private wantsPhone(session: Session): boolean {
    if (session.kind !== 'claude') return false;
    if (session.phoneAccess !== undefined) return session.phoneAccess;
    const choice = this.deps.settings?.get().phoneAccessDefault ?? 'follow-claude';
    return choice === 'on' || (choice === 'follow-claude' && this.claudeDefaults().remoteControlAtStartup);
  }

  private applyPhone(id: string, enabled: boolean): Promise<PhoneState> {
    const p = this.applyPhoneOnce(id, enabled).finally(() => { if (this.phoneApplying.get(id) === p) this.phoneApplying.delete(id); });
    this.phoneApplying.set(id, p);
    return p;
  }

  private async applyPhoneOnce(id: string, enabled: boolean): Promise<PhoneState> {
    const driver = this.usableDriver(id);
    if (!driver || !canPhone(driver)) {
      return this.setPhone(id, enabled ? { status: 'error', error: 'Phone access needs a running Claude chat' } : { status: 'off' });
    }
    if (enabled) this.setPhone(id, { status: 'connecting' });
    try {
      const r = await driver.setRemoteControl(enabled, `${PRODUCT_NAME} · ${this.get(id).title}`);
      return this.setPhone(id, r.enabled ? { status: 'on', ...(r.sessionUrl ? { url: r.sessionUrl } : {}) } : { status: 'off' });
    } catch (err) {
      this.deps.log(`phone access for ${id} failed`, err);
      return this.setPhone(id, { status: 'error', error: errorMessage(err) });
    }
  }

  private setPhone(id: string, state: PhoneState): PhoneState {
    const before = this.phone.get(id) ?? { status: 'off' };
    if (state.status === 'off') this.phone.delete(id);
    else this.phone.set(id, state);
    if (before.status !== state.status || before.url !== state.url || before.error !== state.error) {
      if (this.store.getSession(id)) this.emit(id, { type: 'phone', phone: state });
    }
    return state;
  }

  /** IDX-63: remember where the chat's transcript stands now (after IDX wrote to it). Never throws. */
  private async recordMark(id: string, turnOk = false): Promise<void> {
    const session = this.store.getSession(id);
    if (!session?.providerSessionId || session.kind !== 'claude') return;
    try {
      const dir = this.deps.projects.get(session.projectId).path;
      const mark = await transcriptMark(session.providerSessionId, { dir, known: this.store.getTranscriptMark(id), fns: this.deps.claudeSessions });
      if (mark) this.store.setTranscriptMark(id, mark);
      // Rahul (13 Oct): nothing is ever silently not saved. A finished turn with no transcript on disk = Claude Code
      // is not persisting this chat: say so in the chat, once.
      else if (turnOk && this.deps.checkTranscripts === true) this.warnNotSaved(id, session.providerSessionId);
    } catch (err) {
      this.deps.log(`transcript mark for ${id} failed`, err);
    }
  }

  private warnNotSaved(id: string, providerSessionId: string): void {
    const msgId = `notice:not-saved:${providerSessionId}`;
    if (this.store.hasMessage(msgId)) return;
    const message: Message = {
      id: msgId, sessionId: id, role: 'system', ts: this.deps.now(),
      parts: [{ type: 'notice', kind: 'info', tone: 'error', title: TRANSCRIPT_CHECK.notSavedTitle, detail: TRANSCRIPT_CHECK.notSavedDetail }],
    };
    this.deps.log(`session ${id}: Claude Code wrote no transcript for ${providerSessionId}`);
    this.emit(id, { type: 'message', message: this.store.upsertMessage(message) });
  }

  /**
   * IDX-63 one-writer safety: before IDX resumes or sends, check whether the chat's transcript moved since IDX last
   * wrote to it (a terminal `claude --resume` added turns). If so, show those turns after an "Updated from terminal"
   * marker and stop a still-running CLI (it holds the old history in memory), so the next launch resumes from the
   * transcript instead of forking it. Returns whether anything was added. Never throws.
   */
  private async syncFromTranscript(id: string): Promise<boolean> {
    const session = this.get(id);
    if (session.kind !== 'claude' || !session.providerSessionId) return false;
    if (!this.store.hasUserMessage(id) && this.store.getTranscriptMark(id) === undefined) return false;
    const entry = this.live.get(id);
    if (entry && !entry.paused && (entry.driver.status === 'working' || entry.driver.status === 'needs_you')) return false;
    try {
      const dir = this.deps.projects.get(session.projectId).path;
      const known = this.store.getTranscriptMark(id);
      const fns = this.deps.claudeSessions;
      const mark = await transcriptMark(session.providerSessionId, { dir, known, fns });
      if (!mark) return false;
      if (!known || mark === known || mark.leaf === known.leaf) {
        if (mark !== known) this.store.setTranscriptMark(id, mark);
        return false;
      }
      const now = this.deps.now();
      const history = await loadClaudeHistory(session.providerSessionId, id, { dir, now: () => now, ...(fns ? { fns } : {}) });
      const known_ = this.store.knownMessageIds(id, history.messages.map((m) => m.id));
      // Only what comes after the newest message IDX already shows (older rows IDX hides, e.g. the CLI's
      // "[Request interrupted…]" notes, are not new).
      let lastKnown = -1;
      history.messages.forEach((m, i) => { if (known_.has(m.id)) lastKnown = i; });
      const fresh = history.messages.slice(lastKnown + 1).filter((m) => !known_.has(m.id));
      this.store.setTranscriptMark(id, mark);
      if (fresh.length === 0) {
        // Shorter than before (a terminal /rewind): nothing to show, but a running CLI holds the longer history.
        const rewound = known.rows !== undefined && mark.rows !== undefined && mark.rows < known.rows;
        if (rewound && entry && !entry.paused) {
          this.deps.log(`session ${id}: transcript rewound outside IDX; restarting its Claude process`);
          await this.stop(id);
        }
        return false;
      }
      const marker: Message = { id: `synced:${mark.leaf ?? now}`, sessionId: id, role: 'system', ts: now, parts: [{ type: 'synced', source: 'terminal', count: fresh.length }] };
      this.emit(id, { type: 'message', message: this.store.upsertMessage(marker) });
      for (const m of fresh) this.emit(id, { type: 'message', message: this.store.upsertMessage({ id: m.id, sessionId: id, role: m.role, parts: m.parts, ts: now }) });
      for (const c of history.checkpoints) if (!known_.has(c.messageId)) this.store.setCheckpoint(c.messageId, c.checkpointId);
      this.deps.log(`session ${id}: ${fresh.length} message(s) added outside IDX; reloaded before continuing`);
      if (entry && !entry.paused) await this.stop(id);
      this.update(id, { lastEventAt: now });
      return true;
    } catch (err) {
      this.deps.log(`transcript check for ${id} failed`, err);
      return false;
    }
  }

  private update(id: string, patch: SessionPatch): Session {
    const session = this.store.updateSession(id, { ...patch, updatedAt: this.deps.now() });
    this.emit(id, { type: 'session', session });
    return session;
  }

  private setStatus(id: string, status: SessionStatus, detail: StatusDetail = {}): Session {
    const before = this.get(id);
    const now = this.deps.now();
    const lastError = status === 'error' ? (detail.error ?? before.lastError) : undefined;
    const session = this.store.updateSession(id, { status, lastError, updatedAt: now, lastEventAt: now });
    if (before.status !== status || before.lastError !== session.lastError) {
      this.emit(id, {
        type: 'status', status,
        ...(detail.attention === undefined ? {} : { attention: detail.attention }),
        ...(session.lastError === undefined ? {} : { error: session.lastError }),
      });
    }
    this.deps.attention.sync(session, this.store.pendingPermissions(id).length > 0, detail.attention);
    return session;
  }

  private emit(sessionId: string, event: SessionEvent): void {
    this.live.get(sessionId)?.deltas.flush();
    this.deps.broadcast('session.event', { sessionId, event });
  }
}
