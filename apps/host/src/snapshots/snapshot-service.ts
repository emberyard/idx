import { appendFile, lstat, mkdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DAY_MS, LINE_WHY, SNAPSHOTS } from '@idx/protocol/config';
import type { SnapshotFileDiff, SnapshotPlan, SnapshotRestoreResult } from '@idx/protocol/schemas';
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
 * The folders above a new file that may be what was moved: its own, and, for every removed file of the same name, those the two
 * paths do not share (a renamed folder changes its own `ctime`, nothing under it). Folders above both are left out: any new file
 * beside them changes them.
 */
const movedFolders = (path: string, removed: readonly string[]): string[] => {
  const to = path.split('/').slice(0, -1);
  const out = new Set(to.length > 0 ? [to.join('/')] : []);
  for (const old of removed) {
    const from = old.split('/');
    if (from.pop() !== path.slice(path.lastIndexOf('/') + 1)) continue;
    let shared = 0;
    while (shared < to.length && to[shared] === from[shared]) shared++;
    for (let n = shared + 1; n <= to.length; n++) out.add(to.slice(0, n).join('/'));
  }
  return [...out];
};
/**
 * When a file in `tree` was last written or moved (`ctime` too: a copy that keeps the old `mtime` still counts), or one of the
 * `folders` it may have moved with was. Infinity: not known, so the turn keeps it.
 */
const changedAt = async (tree: string, path: string, folders: readonly string[]): Promise<number> => {
  const at = async (p: string): Promise<number> => { const s = await lstat(join(tree, p)); return Math.max(s.mtimeMs, s.ctimeMs); };
  try {
    return Math.max(...await Promise.all([path, ...folders].map(at)));
  } catch { return Number.POSITIVE_INFINITY; }
};

/**
 * IDX-625 P1: turn snapshots for every CLI, on top of `ShadowStore`. Owned by the session service, which calls it at the
 * turn edges it already sees for every driver (the user message that opens a turn, the status that ends it) and before IDX
 * itself changes files. Rules:
 *  - Labs: `allows(projectId)` is asked at the moment of acting; Off stops new snapshots at once and deletes nothing.
 *  - Never in the way: nothing here is awaited on the send path; every failure is logged and dropped; after
 *    `SNAPSHOTS.maxFailuresPerDay` failures a project gets no more snapshots that day.
 *  - "Before this turn" is the newest snapshot of the folder stored before the turn began (the previous turn's end, the
 *    CLI's launch, any chat's snapshot of the folder). The turn-start snapshot is the fallback for a first turn with nothing
 *    earlier. ticket 2002: what was not written since the turn began is not the turn's (`notTheTurns`): it is never listed
 *    as the turn's and never offered for undo.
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
  private async take(projectId: string, workTree: string, meta: { reason: SnapReason; sessionId?: string | undefined; messageId?: string | undefined; onContent?: (() => void) | undefined }): Promise<SnapEntry | null> {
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
    // Valid when the file tree was frozen before the agent's first sign of work. Order, not the clock: writing the
    // snapshot can finish after that sign, and a by-hand edit already on disk would then be blamed on the turn.
    let contentBeforeActivity = false;
    void this.take(owner.projectId, turn.workTree, {
      reason: 'turn-start', sessionId: owner.sessionId, messageId,
      onContent: () => { contentBeforeActivity = turn.activityAt === undefined; },
    }).then((e) => {
      const startValid = e !== null && contentBeforeActivity;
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
  endTurn(sessionId: string): Promise<{ messageId: string } | null> | undefined {
    const t = this.open.get(sessionId);
    if (!t) return undefined;
    this.open.delete(sessionId);
    // IDX-1166: resolves once the end snapshot is stored (callers that do not care ignore it); null when none was taken.
    return this.take(t.projectId, t.workTree, { reason: 'turn-end', sessionId, messageId: t.messageId }).then(async (e) => {
      if (!e) return null;
      await this.store.record(t.projectId, { kind: 'end', sessionId, messageId: t.messageId, end: e.id, at: e.doneAt });
      return { messageId: t.messageId };
    }).catch((err: unknown) => { this.deps.log(`turn snapshot record for ${sessionId} failed`, err); return null; });
  }

  /** The chat's CLI started (a resume or a first send): a snapshot of the folder as it is, so the first turn has a "before". */
  baseline(owner: TurnOwner): void {
    if (this.open.has(owner.sessionId) || !this.active(owner.projectId)) return;
    void this.take(owner.projectId, canonical(owner.workTree), { reason: 'launch', sessionId: owner.sessionId });
  }

  /** The chat stopped or was archived mid-turn: its turn is closed like an end. */
  forget(sessionId: string): void { void this.endTurn(sessionId); }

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

  // ---- IDX-1166: reading a turn or a whole chat for the Changes view (read-only) ----

  /**
   * ticket 1918: true only when this turn had the folder to itself: its own start snapshot holds (so no earlier hand edit is counted as the
   * turn's) and no other chat's turn in this folder overlapped it.
   */
  alone(owner: TurnOwner, messageId: string): boolean {
    const mine = this.store.turn(owner.projectId, owner.sessionId, messageId);
    if (!mine.turn?.startValid || !mine.end) return false;
    const tree = canonical(owner.workTree);
    const lines = this.store.turnLines(owner.projectId);
    const inTree = new Set(this.store.entries(owner.projectId).filter((e) => e.workTree === tree).map((e) => e.sessionId));
    const open = new Set([...this.open.keys()]);
    return !lines.some((t) => {
      if (t.kind !== 'turn' || t.sessionId === owner.sessionId || !inTree.has(t.sessionId) || t.startedAt > mine.end!.at) return false;
      const end = lines.find((e) => e.kind === 'end' && e.sessionId === t.sessionId && e.messageId === t.messageId);
      return end?.kind === 'end' ? end.at >= mine.turn!.startedAt : open.has(t.sessionId);
    });
  }

  /**
   * ticket 1918: files changed while this chat was not running, since `messageId`'s turn (between its turns, and after the last one).
   * ticket 1968: a gap that cannot be checked counts as changed. A late start snapshot is still compared, and a turn with none counts
   * every file its own edit tools (`mine`) did not report.
   */
  async changedBetweenTurns(owner: TurnOwner, messageId: string, mine: (promptId: string) => ReadonlySet<string> = () => new Set()): Promise<Set<string>> {
    const out = new Set<string>();
    if (!this.active(owner.projectId)) return out;
    const all = this.turnsOf(owner);
    const from = all.findIndex((t) => t.messageId === messageId);
    if (from < 0) return out;
    let end: string | null = null;
    const add = async (a: string, b: string): Promise<void> => { for (const c of await this.store.changes(owner.projectId, a, b)) out.add(c.path); };
    for (const t of all.slice(from)) {
      const rec = this.store.turn(owner.projectId, owner.sessionId, t.messageId);
      if (end && rec.turn?.start) await add(end, rec.turn.start);
      else if (end && rec.end) {
        const own = mine(t.messageId);
        for (const c of await this.store.changes(owner.projectId, end, rec.end.end)) if (!own.has(c.path)) out.add(c.path);
      }
      end = rec.end?.end ?? null;
    }
    if (end) {
      const now = await this.checkpoint(owner);
      if (now) await add(end, now.id);
    }
    return out;
  }

  /** ticket 1918: a restore IDX did not do itself (Claude's rewind): recorded, so the panel offers to undo it. */
  async recordRestore(owner: TurnOwner, messageId: string, undoId: string, paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return;
    const after = await this.store.snapshot(owner.projectId, canonical(owner.workTree), { reason: 'after-restore', sessionId: owner.sessionId, messageId });
    await this.store.record(owner.projectId, { kind: 'restore', sessionId: owner.sessionId, messageId, undoId, at: this.deps.now(), files: paths.length, paths: [...paths], afterId: after.id });
  }

  /** A turn's before and end snapshots (end is null while it runs or when it was not stored); null when there is no "before". */
  range(owner: TurnOwner, messageId: string): { base: SnapEntry; end: SnapEntry | null } | null {
    if (!this.active(owner.projectId)) return null;
    const base = this.baseFor(owner.projectId, owner.workTree, owner.sessionId, messageId);
    if (!base) return null;
    return { base, end: this.endOf(owner.projectId, owner.sessionId, messageId) };
  }

  /**
   * ticket 2002: what differs between the older "before" (`base`) and `end` but is not, or not all, this turn's work.
   * `skip`: not written since the turn began (the person's, another chat's, a command's from before): never listed, never undone.
   * `late`: changed before the turn and again in it, so "before this turn" is the turn's own start snapshot (when that one holds).
   * A file removed before a start that holds is skipped too: when it went is not known, and bringing it back could undo a delete
   * of the person's own.
   */
  private async notTheTurns(owner: TurnOwner, messageId: string, base: SnapEntry, end: string): Promise<{ skip: Set<string>; late: Set<string>; start: string | null }> {
    const out = { skip: new Set<string>(), late: new Set<string>(), start: null as string | null };
    const { turn } = this.store.turn(owner.projectId, owner.sessionId, messageId);
    if (!turn) return out;
    const tree = canonical(owner.workTree);
    const all = await this.store.changes(owner.projectId, base.id, end);
    const removed = all.filter((c) => c.change === 'deleted').map((c) => c.path);
    for (const c of all) {
      if (c.change !== 'deleted' && (await changedAt(tree, c.path, c.change === 'added' ? movedFolders(c.path, removed) : [])) < turn.startedAt) out.skip.add(c.path);
    }
    if (!turn.startValid || !turn.start || this.store.entry(owner.projectId, turn.start)?.workTree !== tree) return out;
    out.start = turn.start;
    const touched = new Set((await this.store.changes(owner.projectId, turn.start, end)).map((c) => c.path));
    // What differs between the turn's own start and end happened in the turn, whatever the file's dates say (a moved folder keeps them).
    for (const p of touched) out.skip.delete(p);
    for (const c of await this.store.changes(owner.projectId, base.id, turn.start)) {
      if (touched.has(c.path)) out.late.add(c.path);
      else if (c.change === 'deleted') out.skip.add(c.path);
    }
    return out;
  }

  /** What the turn itself changed up to `end`, each file with the snapshot holding its "before". */
  async turnChanges(owner: TurnOwner, messageId: string, base: SnapEntry, end: string): Promise<Array<Awaited<ReturnType<ShadowStore['changes']>>[number] & { from: string }>> {
    const not = await this.notTheTurns(owner, messageId, base, end);
    const older = (await this.store.changes(owner.projectId, base.id, end)).filter((c) => !not.skip.has(c.path) && !not.late.has(c.path)).map((c) => ({ ...c, from: base.id }));
    const { start, late } = not;
    if (!start || late.size === 0) return older;
    const own = (await this.store.changes(owner.projectId, start, end)).filter((c) => late.has(c.path)).map((c) => ({ ...c, from: start }));
    return [...older, ...own].sort((a, b) => a.path.localeCompare(b.path));
  }

  /** The turns this chat ran in this folder, oldest first (the shadow store's own records). */
  turnsOf(owner: TurnOwner): Array<{ messageId: string; startedAt: number }> {
    return this.store.turnLines(owner.projectId)
      .filter((l): l is Extract<typeof l, { kind: 'turn' }> => l.kind === 'turn' && l.sessionId === owner.sessionId)
      .map((l) => ({ messageId: l.messageId, startedAt: l.startedAt }));
  }

  /** The folder as it is now, as a `check` snapshot (null: snapshots off, failed). Cached for `maxAgeMs` so a refreshing view does not store one per refresh. */
  private readonly checks = new Map<string, { at: number; entry: SnapEntry }>();
  async checkpoint(owner: TurnOwner, maxAgeMs = 0): Promise<SnapEntry | null> {
    if (!this.active(owner.projectId)) return null;
    const key = `${owner.sessionId}`;
    const cached = this.checks.get(key);
    if (cached && maxAgeMs > 0 && this.deps.now() - cached.at < maxAgeMs && cached.entry.workTree === canonical(owner.workTree)) return cached.entry;
    const entry = await this.take(owner.projectId, canonical(owner.workTree), { reason: 'check', sessionId: owner.sessionId });
    if (entry) this.checks.set(key, { at: this.deps.now(), entry });
    return entry;
  }

  /** What changed between two snapshots of the project, per file (read-only). */
  changesBetween(projectId: string, from: string, to: string): ReturnType<ShadowStore['changes']> { return this.store.changes(projectId, from, to); }
  tracked(projectId: string, id: string, paths: readonly string[]): Promise<string[]> { return this.store.tracked(projectId, id, paths); }

  /** One file's patch between two snapshots (read-only; `ignoreWhitespace` = `git diff -w`). */
  patchBetween(projectId: string, from: string, to: string, path: string, ignoreWhitespace = false): ReturnType<ShadowStore['fileDiff']> { return this.store.fileDiff(projectId, from, to, path, ignoreWhitespace); }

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

  /** The turn's own end snapshot, or null while it runs or when it was not stored. */
  private endOf(projectId: string, sessionId: string, messageId: string): SnapEntry | null {
    const { end } = this.store.turn(projectId, sessionId, messageId);
    if (!end) return null;
    const all = this.store.entries(projectId);
    return all.find((e) => e.id === end.end && e.doneAt === end.at) ?? all.find((e) => e.id === end.end) ?? null;
  }

  /**
   * What "Undo this turn" would do (IDX-684): the files the turn changed (its before snapshot against its own end snapshot), each
   * compared with the folder now. A file that differs from the turn's end has been changed again (by a later turn or by hand) and is
   * never put back. (Hand edits made between turns are part of "the turn" here, as in the Rewind panel: the start snapshot races
   * a CLI that edits before it speaks, so it cannot tell them apart.) Takes a snapshot of now (`check`) to compare.
   */
  async plan(owner: TurnOwner, messageId: string, mine?: ReadonlySet<string>): Promise<SnapshotPlan> {
    const off = (reason: string): SnapshotPlan => ({ messageId, available: false, reason, snapshotAt: null, files: [], skipped: [], undo: null });
    if (!this.active(owner.projectId)) return off(SNAPSHOTS.copy.none);
    const base = this.baseFor(owner.projectId, owner.workTree, owner.sessionId, messageId);
    const undo = this.undoFor(owner, messageId);
    if (!base) return { ...off(SNAPSHOTS.copy.none), undo };
    const end = this.endOf(owner.projectId, owner.sessionId, messageId);
    if (!end) return { ...off(SNAPSHOTS.copy.noEnd), snapshotAt: base.doneAt, undo };
    const tree = canonical(owner.workTree);
    const now = await this.take(owner.projectId, tree, { reason: 'check', sessionId: owner.sessionId, messageId });
    if (!now) return { ...off(SNAPSHOTS.copy.failed('the folder could not be read just now')), undo };
    const changes = await this.turnChanges(owner, messageId, base, end.id);
    const since = new Set((await this.store.changes(owner.projectId, end.id, now.id)).map((c) => c.path));
    const later = since.size > 0 ? await this.whoChangedSince(owner.projectId, tree, end, since, messageId) : new Map<string, NonNullable<SnapshotPlan['files'][number]['changedBy']>>();
    const files: SnapshotPlan['files'] = [];
    const skipped: string[] = [];
    for (const c of changes) {
      // Deleted by the turn, not in the snapshot of now, but on disk (too big, ignored): left alone.
      if (c.change === 'deleted' && !since.has(c.path) && (await onDisk(join(tree, c.path)))) { skipped.push(c.path); continue; }
      const f = { path: c.path, effect: c.change === 'added' ? 'remove' as const : c.change === 'deleted' ? 'restore' as const : 'revert' as const, add: c.add, del: c.del, binary: c.binary };
      if (since.has(c.path)) files.push({ ...f, status: 'changed', changedBy: later.get(c.path) ?? { kind: 'hand' } });
      else files.push({ ...f, status: 'ready', ...(mine && !mine.has(c.path) ? { unsure: true } : {}) });
    }
    return { messageId, available: true, snapshotAt: base.doneAt, files, skipped, undo };
  }

  /**
   * Which later turn (or "by hand") changed these files after `end`: the later turn-end snapshots of the folder are walked in
   * order, each split at its (valid) start snapshot, so a hand edit between two turns is not blamed on the second.
   */
  private async whoChangedSince(projectId: string, tree: string, end: SnapEntry, paths: Set<string>, messageId: string): Promise<Map<string, NonNullable<SnapshotPlan['files'][number]['changedBy']>>> {
    const out = new Map<string, NonNullable<SnapshotPlan['files'][number]['changedBy']>>();
    const all = this.store.entries(projectId);
    const at = all.findIndex((e) => e.id === end.id && e.doneAt === end.doneAt);
    const turns = this.store.turnLines(projectId);
    const later = all.slice(at + 1).filter((e) => e.reason === 'turn-end' && e.workTree === tree && e.messageId !== messageId && e.sessionId).slice(0, SNAPSHOTS.undo.laterTurnsChecked);
    let prev = end.id;
    const left = new Set(paths);
    const claim = async (to: string, by: NonNullable<SnapshotPlan['files'][number]['changedBy']>): Promise<void> => {
      if (left.size === 0 || to === prev) return;
      for (const c of await this.store.changes(projectId, prev, to)) if (left.delete(c.path)) out.set(c.path, by);
      prev = to;
    };
    try {
      for (const e of later) {
        const rec = turns.find((l): l is Extract<typeof l, { kind: 'turn' }> => l.kind === 'turn' && l.sessionId === e.sessionId && l.messageId === e.messageId);
        if (rec?.startValid && rec.start) await claim(rec.start, { kind: 'hand' });
        await claim(e.id, { kind: 'turn', sessionId: e.sessionId!, messageId: e.messageId! });
        if (left.size === 0) break;
      }
    } catch (err) {
      this.deps.log(`finding who changed files after a turn failed (${projectId})`, err);
    }
    for (const p of left) out.set(p, { kind: 'hand' });
    return out;
  }

  private undoFor(owner: TurnOwner, messageId: string): SnapshotPlan['undo'] {
    const { restore } = this.store.turn(owner.projectId, owner.sessionId, messageId);
    if (!restore || restore.undone === true || !restore.afterId || !this.store.entry(owner.projectId, restore.undoId)) return null;
    return { undoId: restore.undoId, at: restore.at, files: restore.files };
  }

  /** What undoing the turn does to one file, as a diff (read-only). */
  async fileDiff(owner: TurnOwner, messageId: string, path: string): Promise<SnapshotFileDiff> {
    if (!this.active(owner.projectId)) throw new Error(SNAPSHOTS.copy.none);
    const base = this.baseFor(owner.projectId, owner.workTree, owner.sessionId, messageId);
    const end = this.endOf(owner.projectId, owner.sessionId, messageId);
    if (!base || !end) throw new Error(base ? SNAPSHOTS.copy.noEnd : SNAPSHOTS.copy.none);
    const { start, late } = await this.notTheTurns(owner, messageId, base, end.id);
    return this.store.fileDiff(owner.projectId, end.id, start && late.has(path) ? start : base.id, path);
  }

  /**
   * Puts the chosen files the turn changed back to before it. The folder as it is now is saved first (its undo), a file that
   * differs from the turn's end is refused (changed again), and the folder right after is saved too, so the undo can tell.
   */
  async restore(owner: TurnOwner, messageId: string, paths: readonly string[]): Promise<SnapshotRestoreResult> {
    if (!this.active(owner.projectId)) throw new Error(SNAPSHOTS.copy.none);
    const base = this.baseFor(owner.projectId, owner.workTree, owner.sessionId, messageId);
    if (!base) throw new Error(SNAPSHOTS.copy.none);
    const end = this.endOf(owner.projectId, owner.sessionId, messageId);
    if (!end) throw new Error(SNAPSHOTS.copy.noEnd);
    const not = await this.notTheTurns(owner, messageId, base, end.id);
    const mine = paths.filter((p) => !not.skip.has(p));
    const targets = [
      { target: base.id, only: new Set(mine.filter((p) => !not.late.has(p))) },
      ...(not.start ? [{ target: not.start, only: new Set(mine.filter((p) => not.late.has(p))) }] : []),
    ].filter((t) => t.only.size > 0);
    return this.restoreTo(owner, messageId, { targets, expect: end.id, undone: false });
  }

  /** Puts back the files the last undo changed, from the state saved just before it (itself undoable: the state before is saved again). */
  async undo(owner: TurnOwner, messageId: string, undoId: string): Promise<SnapshotRestoreResult> {
    if (!this.active(owner.projectId)) throw new Error(SNAPSHOTS.copy.none);
    const { restore } = this.store.turn(owner.projectId, owner.sessionId, messageId);
    if (!restore || restore.undoId !== undoId || !restore.afterId || !restore.paths || !this.store.entry(owner.projectId, undoId)) {
      throw new Error('That undo can no longer be undone (its snapshot is gone).');
    }
    return this.restoreTo(owner, messageId, { targets: [{ target: undoId, only: new Set(restore.paths) }], expect: restore.afterId, undone: true });
  }

  private async restoreTo(owner: TurnOwner, messageId: string, o: { targets: ReadonlyArray<{ target: string; only: ReadonlySet<string> }>; expect: string; undone: boolean }): Promise<SnapshotRestoreResult> {
    const workTree = canonical(owner.workTree);
    // Never without an undo: the pre-restore snapshot must succeed (not capped: a restore waits for it).
    let pre: SnapEntry;
    try {
      pre = await this.store.snapshot(owner.projectId, workTree, { reason: 'before-restore', sessionId: owner.sessionId, messageId });
    } catch (err) {
      this.deps.log(`pre-restore snapshot for ${owner.sessionId} failed`, err);
      throw new Error(SNAPSHOTS.copy.failed('the current files could not be saved first, so nothing was changed'));
    }
    const done: Array<Awaited<ReturnType<ShadowStore['restore']>>> = [];
    for (const t of o.targets) done.push(await this.store.restore(owner.projectId, workTree, t.target, pre.id, { only: t.only, expect: o.expect }));
    const out = { written: done.flatMap((d) => d.written), deleted: done.flatMap((d) => d.deleted), skipped: done.flatMap((d) => d.skipped), refused: done.flatMap((d) => d.refused) };
    const changed = out.written.concat(out.deleted);
    let afterId: string | undefined;
    if (changed.length > 0) {
      try { afterId = (await this.store.snapshot(owner.projectId, workTree, { reason: 'after-restore', sessionId: owner.sessionId, messageId })).id; } catch (err) { this.deps.log(`post-restore snapshot for ${owner.sessionId} failed`, err); }
      // An undo needs both ends; without the "after" the files are still put back, but no undo is offered.
      await this.store.record(owner.projectId, { kind: 'restore', sessionId: owner.sessionId, messageId, undoId: pre.id, at: this.deps.now(), files: changed.length, paths: changed, ...(afterId ? { afterId } : {}), ...(o.undone ? { undone: true as const } : {}) });
    }
    return { messageId, files: changed.length, written: out.written, deleted: out.deleted, skipped: out.skipped, refused: out.refused, undoId: pre.id };
  }

  // ---- why did this line change (IDX-684) ----

  /**
   * Which turn last changed a line of a turn's diff. `new` = the line as the turn left it (traced through the snapshots up to the
   * turn's end), `old` = as it was before the turn. Read-only; writes only throw-away objects into the snapshot store.
   */
  async whyLine(owner: TurnOwner, messageId: string, path: string, side: 'new' | 'old', line: number): Promise<WhyRaw> {
    if (!this.active(owner.projectId)) return { kind: 'off' };
    const tree = canonical(owner.workTree);
    const tip = side === 'new' ? this.endOf(owner.projectId, owner.sessionId, messageId) : this.baseFor(owner.projectId, tree, owner.sessionId, messageId);
    if (!tip) return { kind: 'none' };
    const turns = this.store.turnLines(owner.projectId);
    const badStart = new Set(turns.filter((l): l is Extract<typeof l, { kind: 'turn' }> => l.kind === 'turn' && !l.startValid && !!l.start).map((l) => l.start!));
    const spans = turns.filter((l): l is Extract<typeof l, { kind: 'turn' }> => l.kind === 'turn').map((t) => {
      const e = turns.find((x): x is Extract<typeof x, { kind: 'end' }> => x.kind === 'end' && x.sessionId === t.sessionId && x.messageId === t.messageId);
      return { from: t.startedAt, to: e?.at ?? Number.POSITIVE_INFINITY };
    });
    const all = this.store.entries(owner.projectId).filter((e) => e.workTree === tree);
    let tipAt = all.findIndex((e) => e.id === tip.id && e.doneAt === tip.doneAt);
    if (tipAt < 0) tipAt = all.findLastIndex((e) => e.id === tip.id);
    if (tipAt < 0) return { kind: 'none' };
    const keep = all.slice(0, tipAt + 1).filter((e, i) => i === tipAt || e.reason === 'turn-end'
      || (e.reason === 'turn-start' ? !badStart.has(e.id) : !spans.some((s) => e.doneAt >= s.from && e.doneAt <= s.to)));
    const chain = keep.slice(-LINE_WHY.maxSnapshots);
    const truncated = keep.length > chain.length;
    const rel = path;
    const hit = await this.store.chainBlame(owner.projectId, chain, rel, line);
    if (!hit) return { kind: 'none' };
    const e = chain[hit.index]!;
    if (hit.first) {
      // The oldest snapshot that holds the file: the line is that turn's only if the turn itself changed the file.
      let own = false;
      if (!truncated && e.reason === 'turn-end' && e.sessionId && e.messageId) {
        const base = this.baseFor(owner.projectId, tree, e.sessionId, e.messageId);
        own = base !== null && (await this.store.changes(owner.projectId, base.id, e.id)).some((c) => c.path === rel);
      }
      if (!own) return { kind: 'predates', content: hit.content };
    }
    if (e.reason === 'turn-end' && e.sessionId && e.messageId) return { kind: 'turn', sessionId: e.sessionId, messageId: e.messageId, at: e.doneAt };
    return { kind: 'outside', at: e.doneAt };
  }
}

/** The raw answer of `whyLine`; the session service adds the words (turn number, prompt, the agent's line). */
export type WhyRaw =
  | { kind: 'off' }
  | { kind: 'none' }
  | { kind: 'turn'; sessionId: string; messageId: string; at: number }
  | { kind: 'outside'; at: number }
  | { kind: 'predates'; content: Buffer };
