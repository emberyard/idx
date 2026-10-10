import { DEFAULT_PROFILE_ID, DEFAULT_SESSION_TITLE, MESSAGE_PAGE_SIZE } from '@idx/protocol/config';
import type { DriverRegistry, DriverFactory, SessionDriver, StartOptions } from '@idx/protocol/driver';
import type {
  AttentionKind, Message, Permission, PermissionMode, Session, SessionEvent, SessionKind, SessionStatus,
} from '@idx/protocol/schemas';
import type { AttentionService } from '../attention/attention-service.js';
import type { HostDeps } from '../context.js';
import { invalid, notFound } from '../errors.js';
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

  private attach(sessionId: string, driver: SessionDriver): LiveDriver {
    const onProviderSession = (e: { providerSessionId: string }): void => {
      this.guard(sessionId, 'providerSession', () => this.update(sessionId, { providerSessionId: e.providerSessionId }));
    };
    driver.events.on('providerSession', onProviderSession);
    const entry: LiveDriver = {
      driver,
      detach: () => {
        driver.events.off('providerSession', onProviderSession);
      },
    };
    this.live.set(sessionId, entry);
    return entry;
  }

  /** A driver event that fails to apply is logged and never crashes the host. */
  private guard(sessionId: string, event: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log(`failed to apply ${event} for session ${sessionId}`, err);
    }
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
