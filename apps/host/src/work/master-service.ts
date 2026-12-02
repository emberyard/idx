import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { MASTER_CHAT as M } from '@idx/protocol/config-master';
import type { MethodParams, Project, Session } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

export interface MasterDeps {
  db: Db;
  now: () => number;
  /** The Labs switch `master.chat`. Off = no master is offered and a master chat is an ordinary chat (rows stay). */
  allowed: () => boolean;
  /** The chat, or undefined when it is gone. */
  session: (id: string) => Pick<Session, 'id' | 'archived'> | undefined;
  /** Makes the chat and its link in one step, BEFORE its CLI starts (so the start already reads the master role). */
  /** The project's name for the master chat's title (empty when unknown). */
  projectName?: ((projectId: string) => string) | undefined;
  /** Slice 4: makes the app-level master (a chat with no project: a throwaway sandbox folder, never a project's) linked under `MASTER_CHAT.appMaster.key`. */
  createAll?: ((p: { kind?: string | undefined; profileId?: string | undefined; model?: string | undefined; permissionMode?: string | undefined; chatOptions?: unknown; meteredConsent?: boolean | undefined; asPicked?: boolean | undefined }) => Promise<{ session: Session; project: Project }>) | undefined;
  create: (p: { title?: string | undefined; projectId: string; kind?: string | undefined; profileId?: string | undefined; model?: string | undefined; permissionMode?: string | undefined; chatOptions?: unknown; meteredConsent?: boolean | undefined; asPicked?: boolean | undefined }) => Promise<Session>;
}

/** The orchestration `started` hook: a worker of a MASTER chat gets its work item (and owner link) by itself; the workers of any other lead are untouched. */
export function adoptMasterWorker(master: Pick<MasterService, 'restrictionFor'>, work: { adoptWorker(e: { sessionId: string; projectId: string; task: string; itemId?: string | null }): unknown }, e: { mainId: string; sessionId: string; projectId: string; task: string; itemId: string | null }): void {
  const r = master.restrictionFor(e.mainId);
  if (r === null || r.instructions === M.appMaster.instructions) return; // only a PROJECT master's workers get an item; the app-level master starts none itself
  work.adoptWorker({ sessionId: e.sessionId, projectId: e.projectId, task: e.task, itemId: e.itemId });
}

/** What a master chat starts with: the tools taken away (Claude) and the standing instructions (every agent). */
export interface MasterRestriction { disallowedTools: readonly string[]; instructions: string }

/**
 * IDX-1587 slice 2: the project's master chat. One per project; the link is a row of `master_chats` (additive, no column on `sessions`).
 * The master is an ordinary agent chat: the app adds no model call, only the standing instructions and, for Claude, the removal of the edit
 * and shell tools at the chat's start. Other agents cannot be limited this way, so they get the instructions as text only.
 */
const ALL: string = M.appMaster.key;

export class MasterService {
  private readonly inflight = new Map<string, Promise<{ sessionId: string; created: boolean; project?: Project }>>();
  constructor(private readonly d: MasterDeps) {}

  private row(projectId: string): { session_id: string } | undefined {
    return this.d.db.prepare('SELECT session_id FROM master_chats WHERE project_id = ?').get(projectId) as { session_id: string } | undefined;
  }

  /** The master chat of a project, or null (none yet, switched off, or the chat is gone or archived). Never creates anything. */
  get(projectId: string | null): string | null {
    if (!this.d.allowed()) return null;
    const r = this.row(projectId ?? ALL);
    if (!r) return null;
    const s = this.d.session(r.session_id);
    return s && !s.archived ? r.session_id : null;
  }

  list(): Array<{ projectId: string | null; sessionId: string }> {
    if (!this.d.allowed()) return [];
    const rows = this.d.db.prepare('SELECT project_id, session_id FROM master_chats ORDER BY created_at ASC').all() as Array<{ project_id: string; session_id: string }>;
    return rows.filter((r) => { const s = this.d.session(r.session_id); return s && !s.archived; }).map((r) => ({ projectId: r.project_id === ALL ? null : r.project_id, sessionId: r.session_id }));
  }

  /** Writes the link; false when the project already has a master. Called by the session service inside `create`. `all` = the app-level master. */
  link(projectId: string, sessionId: string, all = false): boolean {
    const r = this.d.db.prepare('INSERT OR IGNORE INTO master_chats (project_id, session_id, created_at) VALUES (?, ?, ?)').run(all ? ALL : projectId, sessionId, this.d.now());
    return r.changes > 0;
  }

  /** The first send: the existing master, or a new chat made from the window's picks. A gone or archived master is replaced. */
  async ensure(p: MethodParams<'master.ensure'>): Promise<{ sessionId: string; created: boolean; project?: Project }> {
    if (!this.d.allowed()) throw new RpcError(RpcErrorCode.Conflict, M.copy.notEnabled, { code: 'not_enabled' });
    const have = this.get(p.projectId);
    if (have) return { sessionId: have, created: false };
    const key = p.projectId ?? ALL;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const run = (async () => {
      // A stale link (chat deleted or archived) is dropped so the new chat can take its place.
      this.d.db.prepare('DELETE FROM master_chats WHERE project_id = ?').run(key);
      if (p.projectId === null) {
        if (!this.d.createAll) throw new RpcError(RpcErrorCode.Conflict, M.copy.notEnabled, { code: 'not_enabled' });
        const { session, project } = await this.d.createAll({ kind: p.kind, profileId: p.profileId, model: p.model, permissionMode: p.permissionMode, chatOptions: p.chatOptions, meteredConsent: p.meteredConsent, asPicked: p.asPicked });
        return { sessionId: session.id, created: true, project };
      }
      // The master is named from the copy table ("Master · <project>"); the session service locks that name (no first prompt, no CLI title replaces it).
      const name = (() => { try { return this.d.projectName?.(p.projectId as string) ?? ''; } catch { return ''; } })();
      const s = await this.d.create({ title: M.master.copy.chatTitle(name), projectId: p.projectId, kind: p.kind, profileId: p.profileId, model: p.model, permissionMode: p.permissionMode, chatOptions: p.chatOptions, meteredConsent: p.meteredConsent, asPicked: p.asPicked });
      return { sessionId: s.id, created: true };
    })().finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, run);
    return run;
  }

  /** What the chat starts with, or null for an ordinary chat (and for every chat while the switch is Off). */
  restrictionFor(sessionId: string): MasterRestriction | null {
    if (!this.d.allowed()) return null;
    const r = this.d.db.prepare('SELECT project_id AS k FROM master_chats WHERE session_id = ?').get(sessionId) as { k: string } | undefined;
    if (!r) return null;
    return { disallowedTools: M.master.disallowedTools, instructions: r.k === ALL ? M.appMaster.instructions : M.master.instructions };
  }
}
