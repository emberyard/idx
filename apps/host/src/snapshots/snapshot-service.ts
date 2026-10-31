import { appendFile, lstat, mkdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DAY_MS, SNAPSHOTS } from '@idx/protocol/config';
import type { SnapshotPlan, SnapshotRestoreResult } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import { type SnapEntry, type SnapReason, ShadowStore } from './shadow-store.js';

/** Who a turn belongs to and where it works (`cwdFor(session)`). */
export interface TurnOwner { sessionId: string; projectId: string; workTree: string }

interface OpenTurn extends TurnOwner {
  messageId: string;
  startedAt: number;
  /** First sign the agent is doing something this turn (a streamed token, a reply, a tool step, a file about to change). */
  activityAt?: number;
  edited: boolean;
  /** The second-writer notice was given this turn. */
  warned: boolean;
}

const onDisk = async (p: string): Promise<boolean> => { try { await lstat(p); return true; } catch { return false; } };
const dayOf = (ms: number): string => new Date(ms).toISOString().split('T')[0]!;
const canonical = (p: string): string => { try { return realpathSync(resolve(p)); } catch { return resolve(p); } };

/**
 * IDX-625 P1: turn snapshots for every CLI, on top of `ShadowStore`. Owned by the session service, which calls it at the
 * turn edges it already sees for every driver (the user message that opens a turn, the status that ends it) and before IDX
 * itself changes files. Rules:
 *  - Labs: `allows(projectId)` is asked at the moment of acting; Off stops new snapshots at once and deletes nothing.
 *  - Never in the way: nothing here is awaited on the send path; every failure is logged and dropped; after
 *    `SNAPSHOTS.maxFailuresPerDay` failures a project gets no more snapshots that day.
 *  - "Before this turn" is the newest snapshot of the folder stored before the turn began (the previous turn's end, the
 *    CLI's launch, any chat's snapshot of the folder). Edits made by hand between turns are therefore in the list a restore
 *    shows, and are saved in its undo. The turn-start snapshot is the fallback for a first turn with nothing earlier.
 */
export class SnapshotService {
  readonly store: ShadowStore;
  private readonly open = new Map<string, OpenTurn>();
  private readonly failures = new Map<string, { day: string; n: number }>();
  private readonly lastPrune = new Map<string, number>();

  constructor(private readonly deps: {
    root: string; log: Log; now: () => number; allows: (projectId: string) => boolean;
    store?: ShadowStore | undefined;
  }) {
    this.store = deps.store ?? new ShadowStore({ root: deps.root, log: deps.log, now: deps.now });
  }

  settled(): Promise<void> { return this.store.settled(); }

  /** May this project get a snapshot now? (Labs switch, and not stopped for the day after repeated failures.) */
  active(projectId: string): boolean {
    let on = false;
    try { on = this.deps.allows(projectId); } catch { on = false; }
    if (!on) return false;
    const f = this.failures.get(projectId);
    return !(f && f.day === dayOf(this.deps.now()) && f.n >= SNAPSHOTS.maxFailuresPerDay);
  }

  /** A snapshot that may fail: logged, counted, dropped (null). */
  private async take(projectId: string, workTree: string, meta: { reason: SnapReason; sessionId?: string | undefined; messageId?: string | undefined }): Promise<SnapEntry | null> {
    if (!this.active(projectId)) return null;
    try {
      const e = await this.store.snapshot(projectId, workTree, meta);
      this.maybePrune(projectId);
      return e;
    } catch (err) {
      const day = dayOf(this.deps.now());
      const f = this.failures.get(projectId);
      const n = f && f.day === day ? f.n + 1 : 1;
      this.failures.set(projectId, { day, n });
      this.deps.log(`turn snapshot (${meta.reason}) for project ${projectId} failed${n >= SNAPSHOTS.maxFailuresPerDay ? '; no more snapshots for it today' : ''}`, err);
      return null;
    }
  }

  private maybePrune(projectId: string): void {
    const now = this.deps.now();
    const last = this.lastPrune.get(projectId);
    if (last !== undefined && now - last < SNAPSHOTS.pruneEveryMs) return;
    this.lastPrune.set(projectId, now);
    void this.store.prune(projectId, now - SNAPSHOTS.retentionDays * DAY_MS)
      .catch((err: unknown) => this.deps.log(`pruning turn snapshots of ${projectId} failed`, err));
  }

  // ---- turn edges (never awaited by the caller) ----

  /** A user message opened a turn. A turn already open (a message read mid-turn) is kept. */
  beginTurn(owner: TurnOwner, messageId: string): void {
    if (this.open.has(owner.sessionId)) return;
    if (!this.active(owner.projectId)) return;
    const turn: OpenTurn = { ...owner, workTree: canonical(owner.workTree), messageId, startedAt: this.deps.now(), edited: false, warned: false };
    this.open.set(owner.sessionId, turn);
    void this.take(owner.projectId, turn.workTree, { reason: 'turn-start', sessionId: owner.sessionId, messageId }).then((e) => {
      // Valid only when stored before the agent's first sign of work (order, not clock: two events can share a millisecond).
      const startValid = e !== null && turn.activityAt === undefined;
      return this.store.record(owner.projectId, { kind: 'turn', sessionId: owner.sessionId, messageId, startedAt: turn.startedAt, start: e?.id ?? null, startValid });
    }).catch((err: unknown) => this.deps.log(`turn snapshot record for ${owner.sessionId} failed`, err));
  }

  /** The agent did something in the open turn (marks the start snapshot late if it was not stored yet). */
  activity(sessionId: string): void {
    const t = this.open.get(sessionId);
    if (t && t.activityAt === undefined) t.activityAt = this.deps.now();
  }

  /**
   * The agent is about to change files (a file-edit tool, Claude's pre-edit hook). Returns the other chat that is already
   * editing the same folder in its own running turn, once per turn of this chat (the second writer), else null.
   */
  noteEdit(sessionId: string): { otherSessionId: string; projectId: string; folder: string } | null {
    const t = this.open.get(sessionId);
    if (!t) return null;
    this.activity(sessionId);
    t.edited = true;
    if (t.warned) return null;
    for (const o of this.open.values()) {
      if (o.sessionId === sessionId || !o.edited || o.workTree !== t.workTree) continue;
      t.warned = true;
      const rec = { at: this.deps.now(), projectId: t.projectId, folder: t.workTree, writer: o.sessionId, second: sessionId, messageId: t.messageId };
      void mkdir(this.deps.root, { recursive: true })
        .then(() => appendFile(join(this.deps.root, SNAPSHOTS.oneWriterLog), `${JSON.stringify(rec)}\n`))
        .catch((err: unknown) => this.deps.log('second-writer record failed', err));
      this.deps.log(`second writer: chat ${sessionId} started editing ${t.workTree} while chat ${o.sessionId} is editing it`);
      return { otherSessionId: o.sessionId, projectId: t.projectId, folder: t.workTree };
    }
    return null;
  }

  /** The turn ended (done, idle, error). */
  endTurn(sessionId: string): void {
    const t = this.open.get(sessionId);
    if (!t) return;
    this.open.delete(sessionId);
    void this.take(t.projectId, t.workTree, { reason: 'turn-end', sessionId, messageId: t.messageId }).then((e) => {
      if (e) return this.store.record(t.projectId, { kind: 'end', sessionId, messageId: t.messageId, end: e.id, at: e.doneAt });
      return undefined;
    }).catch((err: unknown) => this.deps.log(`turn snapshot record for ${sessionId} failed`, err));
  }

  /** The chat's CLI started (a resume or a first send): a snapshot of the folder as it is, so the first turn has a "before". */
  baseline(owner: TurnOwner): void {
    if (this.open.has(owner.sessionId) || !this.active(owner.projectId)) return;
    void this.take(owner.projectId, canonical(owner.workTree), { reason: 'launch', sessionId: owner.sessionId });
  }

  /** The chat stopped or was archived mid-turn: its turn is closed like an end. */
  forget(sessionId: string): void { this.endTurn(sessionId); }

  /** Open-turn state (tests). */
  openTurn(sessionId: string): Readonly<OpenTurn> | undefined { return this.open.get(sessionId); }

  // ---- before IDX changes files ----

  /** Awaited (capped) before Diff revert, Rewind, a restore or a sandbox delete; null when off, failed or too slow. */
  async before(projectId: string, workTree: string, reason: SnapReason, sessionId?: string): Promise<SnapEntry | null> {
    if (!this.active(projectId)) return null;
    let timer: NodeJS.Timeout | undefined;
    const cap = new Promise<null>((done) => { timer = setTimeout(() => done(null), SNAPSHOTS.beforeActionWaitMs); });
    try {
      return await Promise.race([this.take(projectId, canonical(workTree), { reason, ...(sessionId ? { sessionId } : {}) }), cap]);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- restore ----

  /** The snapshot "before this turn" (see the class note), or null. */
  baseFor(projectId: string, workTree: string, sessionId: string, messageId: string): SnapEntry | null {
    const { turn } = this.store.turn(projectId, sessionId, messageId);
    if (!turn) return null;
    const tree = canonical(workTree);
    // The newest snapshot of this folder stored before the turn's own start snapshot (the store's queue keeps them in
    // order), or, when that start snapshot failed, the newest one stored before the turn began. The start snapshot itself
    // races the agent (a CLI can change files before it says anything, live check 31 Oct), so it is used only when nothing
    // earlier exists and it was stored before the agent's first sign of work.
    const all = this.store.entries(projectId);
    const at = all.findIndex((e) => e.reason === 'turn-start' && e.sessionId === sessionId && e.messageId === messageId);
    // Only one that had finished when the turn began: a snapshot still walking the folder then may hold this turn's edits.
    const earlier = (at >= 0 ? all.slice(0, at) : all).filter((e) => e.workTree === tree && e.doneAt <= turn.startedAt);
    if (earlier.length > 0) return earlier.at(-1)!;
    if (turn.startValid && turn.start) {
      const e = this.store.entry(projectId, turn.start);
      if (e && e.workTree === tree) return e;
    }
    return null;
  }

  /** What "Restore files to before this turn" would do: takes a snapshot of now (`check`) and compares. */
  async plan(owner: TurnOwner, messageId: string): Promise<SnapshotPlan> {
    const off = (reason: string): SnapshotPlan => ({ messageId, available: false, reason, snapshotAt: null, files: [], skipped: [], undo: null });
    if (!this.active(owner.projectId)) return off(SNAPSHOTS.copy.none);
    const base = this.baseFor(owner.projectId, owner.workTree, owner.sessionId, messageId);
    const undo = this.undoFor(owner, messageId);
    if (!base) return { ...off(SNAPSHOTS.copy.none), undo };
    const now = await this.take(owner.projectId, canonical(owner.workTree), { reason: 'check', sessionId: owner.sessionId, messageId });
    if (!now) return { ...off(SNAPSHOTS.copy.failed('the folder could not be read just now')), undo };
    const changes = await this.store.changes(owner.projectId, now.id, base.id);
    const files: SnapshotPlan['files'] = [];
    const skipped: string[] = [];
    for (const c of changes) {
      // Not in the snapshot of now but on disk (too big, ignored): a restore leaves it alone.
      if (c.change === 'added' && (await onDisk(join(now.workTree, c.path)))) { skipped.push(c.path); continue; }
      files.push({ path: c.path, effect: c.change === 'added' ? 'restore' : c.change === 'deleted' ? 'remove' : 'revert', add: c.add, del: c.del, binary: c.binary });
    }
    return { messageId, available: true, snapshotAt: base.doneAt, files, skipped, undo };
  }

  private undoFor(owner: TurnOwner, messageId: string): SnapshotPlan['undo'] {
    const { restore } = this.store.turn(owner.projectId, owner.sessionId, messageId);
    if (!restore || restore.undone === true || !this.store.entry(owner.projectId, restore.undoId)) return null;
    return { undoId: restore.undoId, at: restore.at, files: restore.files };
  }

  /** Restores the folder to the snapshot before this turn. The state just before it is saved first (its undo). */
  async restore(owner: TurnOwner, messageId: string): Promise<SnapshotRestoreResult> {
    if (!this.active(owner.projectId)) throw new Error(SNAPSHOTS.copy.none);
    const base = this.baseFor(owner.projectId, owner.workTree, owner.sessionId, messageId);
    if (!base) throw new Error(SNAPSHOTS.copy.none);
    return this.restoreTo(owner, messageId, base.id, false);
  }

  /** Puts back the state saved just before a restore (itself undoable). */
  async undo(owner: TurnOwner, messageId: string, undoId: string): Promise<SnapshotRestoreResult> {
    if (!this.active(owner.projectId)) throw new Error(SNAPSHOTS.copy.none);
    if (!this.store.entry(owner.projectId, undoId)) throw new Error('That restore can no longer be undone (its snapshot is gone).');
    return this.restoreTo(owner, messageId, undoId, true);
  }

  private async restoreTo(owner: TurnOwner, messageId: string, target: string, undone: boolean): Promise<SnapshotRestoreResult> {
    const workTree = canonical(owner.workTree);
    // Never without an undo: the pre-restore snapshot must succeed (not capped: a restore waits for it).
    let pre: SnapEntry;
    try {
      pre = await this.store.snapshot(owner.projectId, workTree, { reason: 'before-restore', sessionId: owner.sessionId, messageId });
    } catch (err) {
      this.deps.log(`pre-restore snapshot for ${owner.sessionId} failed`, err);
      throw new Error(SNAPSHOTS.copy.failed('the current files could not be saved first, so nothing was changed'));
    }
    const out = await this.store.restore(owner.projectId, workTree, target, pre.id);
    const files = out.written.length + out.deleted.length;
    await this.store.record(owner.projectId, { kind: 'restore', sessionId: owner.sessionId, messageId, undoId: pre.id, at: this.deps.now(), files, ...(undone ? { undone: true } : {}) });
    return { messageId, files, written: out.written, deleted: out.deleted, skipped: out.skipped, undoId: pre.id };
  }
}
