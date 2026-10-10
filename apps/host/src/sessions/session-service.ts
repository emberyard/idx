import { DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, MESSAGE_PAGE_SIZE } from '@idx/protocol/config';
import type {
  DriverEvents, DriverFactory, DriverMessage, DriverPermission, DriverRegistry, SendInput, SessionDriver, StartOptions,
} from '@idx/protocol/driver';
import type {
  AttentionKind, Message, Permission, PermissionDecision, PermissionMode, PermissionResolution, Session, SessionEvent, SessionKind,
  SessionStatus, UserInput,
} from '@idx/protocol/schemas';
import type { AttentionService } from '../attention/attention-service.js';
import type { HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import type { ProfileService } from '../profiles/profile-service.js';
import type { ProjectService } from '../projects/project-service.js';
import { newId } from '../util/ids.js';
import { SessionStore, type SessionPatch } from './session-store.js';

export interface SessionServiceDeps extends HostDeps {
  readonly drivers: DriverRegistry;
  readonly projects: ProjectService;
  readonly profiles: ProfileService;
  readonly attention: AttentionService;
}

export interface CreateSessionInput {
  projectId: string;
  kind: SessionKind;
  profileId?: string | undefined;
  title?: string | undefined;
  model?: string | undefined;
  permissionMode?: PermissionMode | undefined;
}

/** How to bring a driver up: fresh, or from a provider transcript (optionally forked). */
type LaunchFrom = { kind: 'start' } | { kind: 'resume'; providerSessionId: string; fork: boolean };

interface LiveDriver {
  driver: SessionDriver;
  detach: () => void;
}

interface StatusDetail {
  attention?: AttentionKind | undefined;
  error?: string | undefined;
}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Protocol `UserInput` → contract `SendInput`. */
const toSendInput = (input: UserInput): SendInput => ({
  text: input.text,
  ...(input.images === undefined || input.images.length === 0 ? {} : { imagePaths: input.images }),
  ...(input.delivery === 'redirect' ? { redirect: true } : {}),
});

export class SessionService {
  private readonly store: SessionStore;
  private readonly live = new Map<string, LiveDriver>();

  constructor(private readonly deps: SessionServiceDeps) {
    this.store = new SessionStore(deps.db);
  }

  list(opts: { projectId?: string | undefined; includeArchived?: boolean | undefined } = {}): Session[] {
    return this.store.listSessions(opts);
  }

  get(id: string): Session {
    const s = this.store.getSession(id);
    if (!s) throw notFound('session', id);
    return s;
  }

  isLive(id: string): boolean {
    return this.live.has(id);
  }

  async create(input: CreateSessionInput): Promise<Session> {
    this.factoryFor(input.kind);
    const project = this.deps.projects.get(input.projectId);
    const profile = this.deps.profiles.get(input.profileId ?? DEFAULT_PROFILE_ID);
    const now = this.deps.now();
    const session: Session = {
      id: newId(), projectId: project.id, profileId: profile.id, kind: input.kind,
      title: input.title?.trim() || DEFAULT_SESSION_TITLE, status: 'idle',
      ...(input.model === undefined ? {} : { model: input.model }),
      permissionMode: input.permissionMode ?? 'ask',
      createdAt: now, updatedAt: now, lastEventAt: now, pinned: false, archived: false,
    };
    this.store.insertSession(session);
    this.emit(session.id, { type: 'session', session: this.get(session.id) });
    try {
      await this.launch(session, { kind: 'start' });
    } catch (err) {
      return this.setStatus(session.id, 'error', { error: `Start failed: ${errorMessage(err)}` });
    }
    return this.get(session.id);
  }

  rename(id: string, title: string): Session {
    this.get(id);
    return this.update(id, { title: title.trim() });
  }

  async archive(id: string): Promise<Session> {
    this.get(id);
    await this.stop(id);
    this.setStatus(id, 'idle');
    return this.update(id, { archived: true });
  }

  messages(id: string, opts: { beforeTs?: number | undefined; limit?: number | undefined } = {}): { messages: Message[]; pendingPermissions: Permission[] } {
    this.get(id);
    return {
      messages: this.store.listMessages(id, { beforeTs: opts.beforeTs, limit: opts.limit ?? MESSAGE_PAGE_SIZE }),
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
    if (!this.live.has(id)) {
      const resumed = await this.resume(id);
      if (!this.live.has(id)) throw conflict(resumed.lastError ?? 'Session could not be resumed');
    }
    const driver = this.requireLive(id);
    try {
      return await driver.send(toSendInput(input));
    } catch (err) {
      this.setStatus(id, 'error', { error: `Send failed: ${errorMessage(err)}` });
      throw err;
    }
  }

  async interrupt(id: string): Promise<void> {
    this.get(id);
    await this.live.get(id)?.driver.interrupt();
  }

  /** RPC `{ decision }` → contract `PermissionAnswer { decision }`. */
  async answerPermission(id: string, permissionId: string, decision: PermissionDecision): Promise<Permission> {
    const permission = this.store.getPermission(permissionId);
    if (!permission || permission.sessionId !== id) throw notFound('permission', permissionId);
    if (permission.resolvedAs !== undefined) throw conflict('Permission already answered');
    const driver = this.requireLive(id);
    driver.answerPermission(permissionId, { decision });
    // The driver normally echoes `permissionResolved`; resolve here too in case it does not.
    const resolved = this.onPermissionResolved(id, permissionId, decision);
    if (!resolved) throw notFound('permission', permissionId);
    return resolved;
  }

  async setModel(id: string, model: string): Promise<Session> {
    this.get(id);
    await this.live.get(id)?.driver.setModel(model);
    return this.update(id, { model });
  }

  async setMode(id: string, mode: PermissionMode): Promise<Session> {
    this.get(id);
    await this.live.get(id)?.driver.setMode(mode);
    return this.update(id, { permissionMode: mode });
  }

  /** Temporary; Task 20 replaces this. */
  async resume(id: string): Promise<Session> {
    throw conflict(`Resume not implemented for ${id}`);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }

  // ---- internals ----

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
    const existing = this.live.get(session.id);
    const entry = existing ?? this.attach(session.id, this.factoryFor(session.kind)(session.id));
    const project = this.deps.projects.get(session.projectId);
    const profile = this.deps.profiles.get(session.profileId);
    const opts: StartOptions = {
      cwd: project.path,
      mode: session.permissionMode ?? 'ask',
      ...(session.model === undefined ? {} : { model: session.model }),
      profileEnv: { ...profile.env },
    };
    try {
      if (from.kind === 'resume') await entry.driver.resume({ ...opts, providerSessionId: from.providerSessionId, fork: from.fork });
      else await entry.driver.start(opts);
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
    const on = <K extends keyof DriverEvents>(name: K, apply: (...args: DriverEvents[K]) => void): (() => void) => {
      const listener = (...args: DriverEvents[K]): void => this.guard(sessionId, name, () => apply(...args));
      // EventEmitter<T>'s overloads cannot be satisfied through a generic K; the listener type is exact per K.
      ev.on(name, listener as never);
      return () => { ev.off(name, listener as never); };
    };
    const offs = [
      on('message', (m) => this.onMessage(sessionId, m)),
      on('delta', (d) => this.emit(sessionId, { type: 'delta', messageId: d.messageId, kind: d.kind, text: d.text })),
      on('permission', (p) => this.onPermission(sessionId, p)),
      on('permissionResolved', (r) => this.onPermissionResolved(sessionId, r.id, r.resolvedAs)),
      on('status', (st) => { this.setStatus(sessionId, st.status, { attention: st.attention, error: st.detail }); }),
      on('providerSession', (e) => { this.update(sessionId, { providerSessionId: e.providerSessionId }); }),
      on('init', (info) => this.deps.log(`session ${sessionId}: claude ${info.claudeCodeVersion}, model ${info.model}`)),
      on('checkpoint', (c) => {
        const message = this.store.setCheckpoint(c.messageId, c.checkpointId);
        if (message?.sessionId === sessionId) this.emit(sessionId, { type: 'message', message });
      }),
      on('paused', () => { this.setStatus(sessionId, 'idle'); }),
      on('failure', (f) => { this.setStatus(sessionId, 'error', { attention: 'error', error: f.message }); }),
    ];
    const entry: LiveDriver = { driver, detach: () => { for (const off of offs) off(); } };
    this.live.set(sessionId, entry);
    return entry;
  }

  /** `message` events are upserts by id; partial (still streaming) ones are broadcast only. */
  private onMessage(sessionId: string, m: DriverMessage): void {
    const message: Message = { id: m.id, sessionId, role: m.role, parts: m.parts, ts: m.ts };
    const out = m.partial ? message : this.store.upsertMessage(message);
    this.store.updateSession(sessionId, { lastEventAt: this.deps.now() });
    this.emit(sessionId, { type: 'message', message: out });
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

  private requireLive(id: string): SessionDriver {
    const entry = this.live.get(id);
    if (!entry) throw conflict('Session is not running; resume it first');
    return entry.driver;
  }

  private async stop(id: string): Promise<void> {
    const entry = this.live.get(id);
    if (!entry) return;
    this.live.delete(id);
    entry.detach();
    try {
      await entry.driver.stop();
    } catch (err) {
      this.deps.log(`driver stop failed for ${id}`, err);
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
    this.deps.broadcast('session.event', { sessionId, event });
  }
}
