import { DAY_MS, SNOOZE } from '@idx/protocol/config';
import type { Session, Snooze } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';

interface Row { session_id: string; project_id: string; wake_at: number | null; since: number }
const toSnooze = (r: Row): Snooze => ({ sessionId: r.session_id, projectId: r.project_id, wakeAt: r.wake_at, since: r.since });

/**
 * IDX-698: snoozed chats, one row per chat in `chat_snoozes` (migration v29). A chat comes back (the row goes, the New reply dot is raised)
 * when its time has passed (`tick`, run every `SNOOZE.checkMs` and once at start, so a time that passed while the app was closed wakes on
 * the next start), when its turn ends with a reply (`turnEnded`, for "Until it replies"), or on Wake now. Nothing is stopped, archived or
 * deleted: the chat keeps running while snoozed. "Needs you overrides snooze" is a display rule of the window (a waiting chat is listed);
 * the row is kept until the chat wakes by its own rule.
 */
export class SnoozeService {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: {
    db: Db;
    now: () => number;
    /** The chat, or undefined when it is gone. */
    session: (id: string) => Pick<Session, 'id' | 'projectId' | 'status' | 'archived'> | undefined;
    /** The quiet New reply mark (`AttentionService.raise(.., 'done')`). */
    markNewReply: (session: Pick<Session, 'id' | 'projectId' | 'status'>) => void;
    changed: (items: Snooze[]) => void;
  }) {}

  list(): Snooze[] {
    return (this.deps.db.prepare('SELECT * FROM chat_snoozes ORDER BY since ASC, session_id ASC').all() as Row[]).map(toSnooze);
  }

  /** Snooze a chat until `wakeAt` (ms) or, with null, until its turn ends with a reply. */
  set(sessionId: string, wakeAt: number | null): Snooze[] {
    const session = this.deps.session(sessionId);
    if (!session || session.archived) throw new RpcError(RpcErrorCode.NotFound, 'That chat is not here any more');
    const now = this.deps.now();
    if (wakeAt !== null && wakeAt < now + SNOOZE.minLeadMs - SNOOZE.leadSlackMs) throw new RpcError(RpcErrorCode.InvalidParams, SNOOZE.copy.pickPast);
    if (wakeAt !== null && wakeAt > now + SNOOZE.maxDays * DAY_MS) throw new RpcError(RpcErrorCode.InvalidParams, SNOOZE.copy.pickFar(SNOOZE.maxDays));
    const count = (this.deps.db.prepare('SELECT COUNT(*) AS n FROM chat_snoozes WHERE session_id != ?').get(sessionId) as { n: number }).n;
    if (count >= SNOOZE.max) throw new RpcError(RpcErrorCode.Conflict, 'Too many snoozed chats');
    this.deps.db.prepare(`INSERT INTO chat_snoozes (session_id, project_id, wake_at, since) VALUES (?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, wake_at = excluded.wake_at, since = excluded.since`)
      .run(sessionId, session.projectId, wakeAt, now);
    return this.changed();
  }

  /** Wake now (or by rule): the row goes and the chat gets the New reply mark (not when `quiet`: Undo). Returns whether a row was there. */
  wake(sessionId: string, quiet = false): boolean {
    const res = this.deps.db.prepare('DELETE FROM chat_snoozes WHERE session_id = ?').run(sessionId);
    if (res.changes === 0) return false;
    const s = this.deps.session(sessionId);
    if (s && !s.archived && !quiet) this.deps.markNewReply(s);
    this.changed();
    return true;
  }

  /** Wake every chat whose time has passed. Returns the ids woken. */
  tick(): string[] {
    const due = this.deps.db.prepare('SELECT session_id FROM chat_snoozes WHERE wake_at IS NOT NULL AND wake_at <= ?').all(this.deps.now()) as Array<{ session_id: string }>;
    const woke: string[] = [];
    for (const d of due) if (this.wake(d.session_id)) woke.push(d.session_id);
    return woke;
  }

  /** A turn just ended (the chat is done): "Until it replies" snoozes come back. Called by the session service on working -> done. */
  turnEnded(sessionId: string): void {
    const row = this.deps.db.prepare('SELECT wake_at FROM chat_snoozes WHERE session_id = ?').get(sessionId) as { wake_at: number | null } | undefined;
    if (row && row.wake_at === null) this.wake(sessionId);
  }

  /** A chat was archived or removed: its snooze goes with it (no mark). */
  forget(sessionId: string): void {
    const res = this.deps.db.prepare('DELETE FROM chat_snoozes WHERE session_id = ?').run(sessionId);
    if (res.changes > 0) this.changed();
  }

  start(): void {
    if (this.timer) return;
    // Arm first. A throw from the opening check must not leave later wake times with no timer.
    this.timer = setInterval(() => { try { this.tick(); } catch { /* the next check retries */ } }, SNOOZE.checkMs);
    this.timer.unref?.();
    try { this.tick(); } catch { /* the next check retries */ }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private changed(): Snooze[] {
    const items = this.list();
    this.deps.changed(items);
    return items;
  }
}
