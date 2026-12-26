import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { CHANGED_FILES, DAY_MS, DIFFS, SNAPSHOTS } from '@idx/protocol/config';
import { REVIEW } from '@idx/protocol/config-review';
import type {
  ChangesBase, FileChange, FileDiff, Message, ReviewComment, ReviewCommentParams, ReviewGetResult, SessionChangesParams, SessionChangesResult,
} from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { Log } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import type { SnapshotService, TurnOwner } from '../snapshots/snapshot-service.js';
import type { RevertDetail, TurnSnapshots } from '../sessions/turn-snapshots.js';
import { revertHunk, parseHunks } from '../sessions/turn-snapshots.js';
import { applyOps, type FileOp } from './file-ops.js';
import { GitCouldNotCheck, generatedByAttribute, gitRead, headBlob, mapInOrder, relativeToFolder, repoInfo, statusEntries } from './git-read.js';
import { describe as describeDiff, hunkHashes, hunkLines, splitHunks } from './hunks.js';
import { ReviewStore, type NoteEntry } from './review-store.js';
import { folderPath, PathRefused, realFolder } from './safe-path.js';
import { type Content, readNow } from './undo-store.js';

/**
 * IDX-1166 lane B: review of what an agent changed, on the host (spec sections 1, 3, 4, 7, 8).
 *
 * Reads three sources by scope (decision 1): `turn` = the per-turn copies, else the shadow store; `commit` = git in the chat's folder;
 * `chat` = the shadow store from before the chat's first turn to now. It keeps the owner's review (accepted marks, line comments, the
 * note for the agent) and does the reverts. A revert acts on the file as it is NOW and never overwrites newer work; each one saves an undo
 * copy first. Nothing here sends anything to the agent: the note rides on the owner's next message (`takeNote`), and comments are sent
 * only by `sendComments`, which the owner presses.
 */

export interface ReviewHost {
  /** The chat: its folder (`cwdFor`) and project. Throws NotFound. */
  session(id: string): { id: string; projectId: string; cwd: string; title: string };
  /** The chat's prompts (the owner's own text messages), oldest first. */
  prompts(sessionId: string): Message[];
  /** The chat's messages that carry a `files_changed` part, oldest first. */
  filesChanged(sessionId: string): Message[];
  getMessage(id: string): Message | undefined;
  /** A copy of the folder is saved first. True only when it was saved (off, failed or too slow = false). */
  snapshotBefore(sessionId: string): Promise<boolean>;
  /** One message to the agent, exactly like the owner typing it. */
  send(sessionId: string, input: { text: string; delivery?: 'queue' | 'now' | undefined }): Promise<{ messageId: string }>;
  /** The message just got its review parts (comments): show them. */
  refreshMessage(sessionId: string, messageId: string): void;
  /** Ship state of lane C (`ship_state`); absent until that lane lands. */
  ship?: ((sessionId: string) => { fixSends: number; shipHold: boolean }) | undefined;
}


/** ticket 1918: the file's bytes now, as `FileDiff.nowHash`. */
function nowHashOf(abs: string): string {
  const now = readNow(abs);
  if (now === null) return 'other';
  return now.kind === 'file' ? createHash('sha1').update(now.bytes).digest('hex') : now.kind;
}

export class ReviewService {
  readonly store: ReviewStore;

  constructor(private readonly deps: { db: Db; now: () => number; log: Log; snapshots: TurnSnapshots; turnSnaps: SnapshotService; host: ReviewHost }) {
    this.store = new ReviewStore(deps.db, deps.now);
  }

  private get host(): ReviewHost { return this.deps.host; }
  private owner(s: { id: string; projectId: string; cwd: string }): TurnOwner { return { sessionId: s.id, projectId: s.projectId, workTree: s.cwd }; }

  // ---- paths and turns ----------------------------------------------------------------------------------------------------------

  /** A path from the window, made safe: relative to the folder, never outside it (`..`, absolute, a link out). */
  private safe(cwd: string, path: string): { rel: string; abs: string } {
    try { return folderPath(cwd, path); } catch (err) {
      if (err instanceof PathRefused) throw invalid(err.message);
      throw err;
    }
  }

  private relOf(cwd: string, p: string): string {
    if (!isAbsolute(p)) return p;
    const base = realFolder(cwd);
    const rel = relative(base, p);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel.split(sep).join('/') : p;
  }

  /** Paths this chat changed (its turns' `files_changed`), relative to the folder. */
  chatFiles(sessionId: string, cwd: string, summaries: readonly Message[] = this.host.filesChanged(sessionId)): string[] {
    const out = new Set<string>();
    for (const m of summaries) for (const p of m.parts) if (p.type === 'files_changed') for (const f of p.files) if (!f.shared) out.add(this.relOf(cwd, f.path));
    return [...out];
  }

  /** The 1-based number of the turn whose prompt is `promptId` (or, given a summary, the last prompt before it). */
  private turnNumber(sessionId: string, at: { promptId?: string | undefined; ts?: number | undefined }): number {
    const prompts = this.host.prompts(sessionId);
    if (at.promptId !== undefined) { const i = prompts.findIndex((m) => m.id === at.promptId); if (i >= 0) return i + 1; }
    if (at.ts !== undefined) { let n = 0; prompts.forEach((m, i) => { if (m.ts <= at.ts!) n = i + 1; }); if (n > 0) return n; }
    return Math.max(1, prompts.length);
  }

  // ---- session.changes ----------------------------------------------------------------------------------------------------------

  async changes(p: SessionChangesParams): Promise<SessionChangesResult> {
    return { ...(await this.changesOf(p)), folder: this.host.session(p.sessionId).cwd };
  }

  private async changesOf(p: SessionChangesParams): Promise<SessionChangesResult> {
    const s = this.host.session(p.sessionId);
    const ws = p.ignoreWhitespace === true;
    const summaries = this.host.filesChanged(p.sessionId); // ticket 1936: one scan of the chat per call
    const chatFiles = this.chatFiles(p.sessionId, s.cwd, summaries);
    const empty = (label: string, source: SessionChangesResult['source'], unavailable?: string): SessionChangesResult => ({
      source, files: [], base: { label, at: null, sha: null }, chatFiles, truncated: false, ...(unavailable === undefined ? {} : { unavailable }),
    });
    if (p.scope === 'commit') {
      // IDX-1411: a guard that could not check, after repoInfo succeeded, is the same "could not check" answer.
      try { return await this.changesCommit(s, ws, chatFiles); } catch (err) { if (err instanceof GitCouldNotCheck) return empty('', 'git', REVIEW.copy.scopeDisabled.couldNotCheck); throw err; }
    }
    if (p.scope === 'chat') return this.changesChat(s, ws, chatFiles, empty);
    return this.changesTurn(s, p.messageId, ws, chatFiles, summaries, empty);
  }

  private async changesTurn(
    s: { id: string; projectId: string; cwd: string }, messageId: string | undefined, ws: boolean, chatFiles: string[], summaries: readonly Message[],
    empty: (label: string, source: SessionChangesResult['source'], unavailable?: string) => SessionChangesResult,
  ): Promise<SessionChangesResult> {
    const summary = messageId === undefined ? summaries.at(-1) : this.host.getMessage(messageId);
    if (messageId !== undefined && (!summary || summary.sessionId !== s.id)) throw notFound('turn', messageId);
    // 1. The per-turn copies (exact; they also revert).
    if (summary) {
      const copies = await this.deps.snapshots.changes(s.id, summary.id, s.cwd, { ignoreWhitespace: ws });
      if (copies) {
        const n = this.turnNumber(s.id, { ts: summary.ts });
        const found = await this.foundFiles(s, summary.ts, copies.files, ws);
        return { source: 'turn', files: [...copies.files, ...found], base: { label: `Before turn ${n}`, at: null, sha: null }, chatFiles, truncated: false };
      }
    }
    // 2. The shadow store: the turn's own before and end snapshots (a CLI that reports no edits, or a turn with no copies).
    const owner = this.owner(s);
    if (!this.deps.turnSnaps.active(s.projectId)) return empty('', 'shadow', REVIEW.copy.scopeDisabled.snapshotsOff);
    const turns = this.deps.turnSnaps.turnsOf(owner);
    const turn = summary ? turns.filter((t) => t.startedAt <= summary.ts).at(-1) : turns.at(-1);
    if (!turn) return empty('', 'shadow', summary ? CHANGED_FILES.diffGone : undefined);
    const range = this.deps.turnSnaps.range(owner, turn.messageId);
    const n = this.turnNumber(s.id, { promptId: turn.messageId });
    if (!range) return empty(`Before turn ${n}`, 'shadow', summary ? CHANGED_FILES.diffGone : undefined);
    const end = range.end ?? await this.deps.turnSnaps.checkpoint(owner, REVIEW.refreshMs); // a running turn: the folder as it is now
    if (!end) return empty(`Before turn ${n}`, 'shadow', CHANGED_FILES.diffGone);
    const r = await this.shadowFiles(s.projectId, range.base.id, end.id, ws, await this.deps.turnSnaps.turnChanges(owner, turn.messageId, range.base, end.id));
    return { source: 'shadow', files: r.files, base: { label: `Before turn ${n}`, at: range.base.doneAt, sha: null }, chatFiles, truncated: r.truncated };
  }

  /**
   * ticket 1918: files the folder shows as changed in a turn that its per-turn copies do not hold (made by a command or a script). From the
   * turn's before and end snapshots; none when snapshots are off or the turn still runs.
   */
  async foundFiles(s: { id: string; projectId: string; cwd: string }, summaryTs: number, have: readonly FileDiff[], ws = false): Promise<FileDiff[]> {
    if (!this.deps.turnSnaps.active(s.projectId)) return [];
    const owner = this.owner(s);
    const turn = this.deps.turnSnaps.turnsOf(owner).filter((t) => t.startedAt <= summaryTs).at(-1);
    const range = turn ? this.deps.turnSnaps.range(owner, turn.messageId) : null;
    if (!turn || !range?.end) return [];
    const known = new Set(have.flatMap((f) => [f.path, ...(f.oldPath ? [f.oldPath] : [])]));
    const all = await this.shadowFiles(s.projectId, range.base.id, range.end.id, ws, await this.deps.turnSnaps.turnChanges(owner, turn.messageId, range.base, range.end.id));
    return all.files.filter((f) => !known.has(f.path)).map((f) => ({ ...f, found: true }));
  }

  /**
   * ticket 1918: which of the chat's files still differ from how they were before its first turn, and which are the same again (undone,
   * reverted). `differs` null = not known (no snapshots).
   */
  async againstStart(sessionId: string): Promise<{ differs: string[]; back: string[] } | null> {
    const s = this.host.session(sessionId);
    const owner = this.owner(s);
    if (!this.deps.turnSnaps.active(s.projectId)) return null;
    const first = this.deps.turnSnaps.turnsOf(owner)[0];
    const range = first ? this.deps.turnSnaps.range(owner, first.messageId) : null;
    if (!range) return null;
    const now = await this.deps.turnSnaps.checkpoint(owner, REVIEW.refreshMs);
    if (!now) return null;
    const changed = new Set((await this.deps.turnSnaps.changesBetween(s.projectId, range.base.id, now.id)).map((c) => c.path));
    const mine = this.chatFiles(sessionId, s.cwd).filter((p) => !isAbsolute(p));
    const same = mine.filter((p) => !changed.has(p));
    // A file the snapshots never hold (ignored, too big) is not claimed either way.
    const held = new Set(await this.deps.turnSnaps.tracked(s.projectId, range.base.id, same));
    return { differs: mine.filter((p) => changed.has(p)), back: same.filter((p) => held.has(p) || !existsSync(join(s.cwd, p))) };
  }

  private async changesChat(
    s: { id: string; projectId: string; cwd: string }, ws: boolean, chatFiles: string[],
    empty: (label: string, source: SessionChangesResult['source'], unavailable?: string) => SessionChangesResult,
  ): Promise<SessionChangesResult> {
    const owner = this.owner(s);
    if (!this.deps.turnSnaps.active(s.projectId)) return empty('', 'shadow', REVIEW.copy.scopeDisabled.snapshotsOff);
    const first = this.deps.turnSnaps.turnsOf(owner)[0];
    if (!first) return empty('Start of this chat', 'shadow');
    const range = this.deps.turnSnaps.range(owner, first.messageId);
    if (!range) {
      const old = this.deps.now() - first.startedAt > SNAPSHOTS.retentionDays * DAY_MS;
      return empty('Start of this chat', 'shadow', old ? REVIEW.copy.scopeDisabled.tooOld : REVIEW.copy.scopeDisabled.snapshotsOff);
    }
    const now = await this.deps.turnSnaps.checkpoint(owner, REVIEW.refreshMs);
    if (!now) return empty('Start of this chat', 'shadow', CHANGED_FILES.diffGone);
    const r = await this.shadowFiles(s.projectId, range.base.id, now.id, ws);
    return { source: 'shadow', files: r.files, base: { label: 'Start of this chat', at: range.base.doneAt, sha: null }, chatFiles, truncated: r.truncated };
  }

  private async shadowFiles(
    projectId: string, from: string, to: string, ws: boolean, changes?: Awaited<ReturnType<SnapshotService['turnChanges']>>,
  ): Promise<{ files: FileDiff[]; truncated: boolean }> {
    const all: Array<Awaited<ReturnType<SnapshotService['changesBetween']>>[number] & { from?: string }> = changes ?? await this.deps.turnSnaps.changesBetween(projectId, from, to);
    const files: FileDiff[] = [];
    let truncated = all.length > DIFFS.maxFilesPerTurn;
    for (const c of all.slice(0, DIFFS.maxFilesPerTurn)) {
      const status = c.change;
      if (c.binary) { files.push(describeDiff({ path: c.path, patch: '', add: 0, del: 0, kind: 'binary', status })); continue; }
      const raw = await this.deps.turnSnaps.patchBetween(projectId, c.from ?? from, to, c.path, ws);
      if (raw.binary) { files.push(describeDiff({ path: c.path, patch: '', add: 0, del: 0, kind: 'binary', status })); continue; }
      if (raw.truncated) truncated = true;
      const header = `--- ${status === 'added' ? '/dev/null' : `a/${c.path}`}\n+++ ${status === 'deleted' ? '/dev/null' : `b/${c.path}`}\n`;
      files.push(describeDiff({ path: c.path, patch: raw.patch === '' ? '' : header + raw.patch, add: c.add, del: c.del, status }, { whitespaceHidden: ws }));
    }
    return { files, truncated };
  }

  /** "Since last commit": `git status` in the chat's folder, each file's bytes now against its bytes at HEAD. Read-only. */
  private async changesCommit(s: { id: string; projectId: string; cwd: string }, ws: boolean, chatFiles: string[]): Promise<SessionChangesResult> {
    const none = (unavailable?: string): SessionChangesResult => ({ source: 'git', files: [], base: { label: '', at: null, sha: null }, chatFiles, truncated: false, ...(unavailable === undefined ? {} : { unavailable }) });
    let info: Awaited<ReturnType<typeof repoInfo>>;
    try { info = await repoInfo(s.cwd); } catch (err) { if (err instanceof GitCouldNotCheck) return none(REVIEW.copy.scopeDisabled.couldNotCheck); throw err; }
    if (!info) return none(REVIEW.copy.scopeDisabled.notGit);
    const base: ChangesBase = { label: info.head === null ? 'No commits yet' : `HEAD ${info.head.slice(0, 7)}`, at: null, sha: info.head };
    // IDX-1349: the commit time and the status are independent reads: both at once.
    const [t, status] = await Promise.all([
      info.head === null ? null : gitRead(info.top, ['show', '-s', '--format=%ct', 'HEAD'], REVIEW.host.gitOneLineMaxBytes),
      statusEntries(info.top),
    ]);
    if (t) {
      const secs = Number(t.stdout.toString('utf8').trim());
      if (t.code === 0 && Number.isFinite(secs)) base.at = secs * REVIEW.host.msPerSecond;
    }
    const entries = status.filter((e) => e.kind !== 'conflict');
    const inside: Array<{ e: (typeof entries)[number]; rel: string }> = [];
    for (const e of entries) { const rel = relativeToFolder(info.top, s.cwd, e.path); if (rel !== null) inside.push({ e, rel }); }
    const truncated = inside.length > DIFFS.maxFilesPerTurn;
    type Row = { rel: string; top: string; kind: string; before: Buffer | null; after: Buffer | null; big: boolean; bigSize?: number };
    // IDX-1349: each file's HEAD read is its own git process; they run REVIEW.host.readConcurrency at a time, rows kept in status order.
    const read = await mapInOrder(inside.slice(0, DIFFS.maxFilesPerTurn), REVIEW.host.readConcurrency, async ({ e, rel }): Promise<Row | null> => {
      const abs = join(realFolder(s.cwd), rel);
      let after: Buffer | null = null;
      let big = false;
      let bigSize: number | undefined;
      if (e.kind !== 'deleted') {
        try {
          const st = lstatSync(abs);
          if (!st.isFile()) return null; // a link or a folder: not a file the owner reviews here
          if (st.size > DIFFS.maxFileBytes) { big = true; bigSize = st.size; } else after = readFileSync(abs);
        } catch { return null; }
      }
      let before: Buffer | null = null;
      if (e.kind === 'modified' || e.kind === 'deleted') {
        const h = info.head === null ? 'missing' : await headBlob(info.top, e.path);
        if (h === 'too_large') big = true; else if (h !== 'missing') before = h.bytes;
      }
      return { rel, top: e.path, kind: e.kind, before, after, big, ...(bigSize === undefined ? {} : { bigSize }) };
    });
    const rows = read.filter((r): r is Row => r !== null);
    // A rename: a file gone from git and a new file with the same bytes (never a guess on content that differs).
    const gone = rows.filter((r) => r.kind === 'deleted' && r.before !== null && r.before.length > 0);
    const renamed = new Map<string, string>();
    const used = new Set<string>();
    for (const r of rows) {
      if (r.kind !== 'untracked' || r.after === null || r.after.length === 0) continue;
      const m = gone.find((g) => !used.has(g.rel) && g.before!.equals(r.after!));
      if (m) { renamed.set(r.rel, m.rel); used.add(m.rel); }
    }
    const kept = rows.filter((r) => !used.has(r.rel));
    // IDX-1349: the attribute read and each file's diff (a git process each) run at once, files kept in order.
    const [generated, files] = await Promise.all([
      generatedByAttribute(info.top, rows.map((r) => r.top)),
      mapInOrder(kept, REVIEW.host.readConcurrency, async (r): Promise<FileDiff> => {
        const status = renamed.has(r.rel) ? 'renamed' as const : r.kind === 'deleted' ? 'deleted' as const : r.kind === 'modified' ? 'modified' as const : 'added' as const;
        let diff: FileDiff;
        if (status === 'renamed') diff = { path: r.rel, patch: '', add: 0, del: 0, status, oldPath: renamed.get(r.rel)! };
        else if (r.big) diff = { path: r.rel, patch: '', add: 0, del: 0, kind: 'too_large', status, ...(r.bigSize === undefined ? {} : { size: r.bigSize }) };
        else {
          diff = { ...(await this.deps.snapshots.diffBytes(r.rel, r.before, r.after, { ignoreWhitespace: ws })), status };
          const bytes = r.after ?? r.before;
          if (diff.kind === 'binary' && bytes) diff.size = bytes.length;
        }
        // ticket 1918: what the revert of this row must still find on disk.
        if (r.after) diff.nowHash = createHash('sha1').update(r.after).digest('hex');
        else if (r.kind === 'deleted') diff.nowHash = 'absent';
        return diff;
      }),
    ]);
    const described = files.map((diff, i) => {
      const d = describeDiff(diff, { whitespaceHidden: ws });
      if (generated.has(kept[i]!.top)) d.generated = true;
      return d;
    });
    return { source: 'git', files: described, base, chatFiles, truncated };
  }

  // ---- revert -------------------------------------------------------------------------------------------------------------------

  async revert(p: { sessionId: string; messageId: string; path: string; hunk?: number | undefined; scope?: 'turn' | 'commit' | undefined; hunkHash?: string | undefined; nowHash?: string | undefined }): Promise<{ path: string; reverted: 'file' | 'hunk'; undoToken: string }> {
    const s = this.host.session(p.sessionId);
    const { rel } = this.safe(s.cwd, p.path);
    if (p.scope === 'commit') {
      try { return await this.revertCommit(s, rel, p.hunk, p.hunkHash, p.nowHash); } catch (err) { if (err instanceof GitCouldNotCheck) throw conflict(REVIEW.copy.scopeDisabled.couldNotCheck); throw err; }
    }
    const turnMessage = this.host.getMessage(p.messageId);
    await this.host.snapshotBefore(s.id); // IDX-625: IDX changes files: the folder is saved first (capped; never blocks)
    const r = await this.deps.snapshots.revert(s.id, p.messageId, s.cwd, rel, p.hunk, { hunkHash: p.hunkHash, undo: true });
    const E = REVIEW.copy.revertErrors;
    if (!r.ok) {
      if (r.reason === 'not_found') throw notFound(p.hunk === undefined && p.hunkHash === undefined ? 'file in this turn' : 'hunk in this turn', p.hunk === undefined ? rel : `${rel}#${p.hunk}`);
      if (r.reason === 'changed') throw conflict(REVIEW.copy.revertRefused);
      if (r.reason === 'stale') throw conflict(E.stale);
      if (r.reason === 'outside') throw invalid(E.outside);
      if (r.reason === 'no_undo') throw conflict(E.noUndo);
      throw invalid(`${rel} has no pre-turn copy to revert to`);
    }
    const token = r.undoToken!;
    const turn = this.turnNumber(s.id, { ts: turnMessage?.ts });
    this.noteRevert(s.id, token, r.detail!, (d, path) => (d.whole ? REVIEW.copy.agentNote.file(path, turn) : REVIEW.copy.agentNote.hunk(path, d.change, d.of, d.from, d.to)));
    return { path: rel, reverted: r.reverted, undoToken: token };
  }

  private async revertCommit(s: { id: string; projectId: string; cwd: string }, rel: string, hunk: number | undefined, hunkHash: string | undefined, seen: string | undefined): Promise<{ path: string; reverted: 'file' | 'hunk'; undoToken: string }> {
    const E = REVIEW.copy.revertErrors;
    let info: Awaited<ReturnType<typeof repoInfo>>;
    try { info = await repoInfo(s.cwd); } catch (err) { if (err instanceof GitCouldNotCheck) throw conflict(REVIEW.copy.scopeDisabled.couldNotCheck); throw err; }
    if (!info) throw conflict(E.notGit);
    const folder = realFolder(s.cwd);
    const abs = join(folder, rel);
    const top = relative(info.top, abs).split(sep).join('/');
    const entry = (await statusEntries(info.top)).find((e) => e.path === top);
    if (!entry) throw notFound('changed file', rel);
    if (entry.kind === 'conflict') throw invalid(E.cannotRevert(rel));
    // ticket 1934: writing the file back leaves the index as it is, so a staged change would still go into the next commit.
    if (entry.staged) throw conflict(E.stagedInGit);
    const hunkWanted = hunk !== undefined || hunkHash !== undefined;
    // ticket 1918: the file must still be what the diff on screen was drawn from, or newer work would be overwritten.
    if (seen !== undefined && !hunkWanted && nowHashOf(abs) !== seen) throw conflict(E.stale);
    let ops: FileOp[];
    let detail: RevertDetail;
    if (entry.kind === 'untracked' || entry.kind === 'added') {
      if (hunkWanted) throw invalid(E.untrackedWhole(rel));
      // A rename is two files: the new one goes away (its bytes are git's own, so nothing of the owner's is lost) and the old one comes back.
      const old = await this.renameSource(info.top, folder, entry.path, readNow(abs));
      if (!old) {
        // Deleting a file that is not in git: only a file this chat created, and only after the folder was saved (Medium risk, decision 2).
        if (!this.chatFiles(s.id, s.cwd).includes(rel)) throw conflict(E.notCreatedHere);
        if (!(await this.host.snapshotBefore(s.id))) throw conflict(E.noSnapshot);
      }
      ops = [{ path: abs, expect: 'any', target: { kind: 'absent' } }];
      detail = { whole: true, change: 1, of: 1, from: 1, to: 1, paths: [rel] };
      if (old) { ops.push({ path: join(folder, old.rel), expect: { kind: 'absent' }, target: { kind: 'file', bytes: old.bytes, mode: old.mode } }); detail = { ...detail, paths: [rel, old.rel] }; }
    } else {
      const head = await headBlob(info.top, entry.path);
      if (head === 'too_large') throw invalid(E.tooLarge(rel));
      const now = readNow(abs);
      if (now === null) throw conflict(REVIEW.copy.revertRefused);
      if (!hunkWanted) {
        if (head === 'missing') throw invalid(E.cannotRevert(rel));
        ops = [{ path: abs, expect: 'any', target: { kind: 'file', bytes: head.bytes, mode: head.mode } }];
        detail = { whole: true, change: 1, of: 1, from: 1, to: 1, paths: [rel] };
      } else {
        if (head === 'missing' || now.kind !== 'file') throw invalid(E.untrackedWhole(rel));
        const diff = await this.deps.snapshots.diffBytes(rel, head.bytes, now.bytes);
        const hunks = parseHunks(diff.patch);
        const hashes = hunkHashes(diff.patch);
        let index = hunk;
        if (hunkHash !== undefined) {
          const at = hashes.indexOf(hunkHash);
          if (at < 0 || (hunk !== undefined && hunk !== at)) throw conflict(E.stale);
          index = at;
        }
        if (index === undefined || !hunks[index]) throw notFound('hunk in this file', `${rel}#${hunk ?? hunkHash ?? ''}`);
        const text = now.bytes.toString('utf8');
        if (Buffer.from(text, 'utf8').equals(now.bytes) === false || Buffer.from(head.bytes.toString('utf8'), 'utf8').equals(head.bytes) === false) throw invalid(E.notText(rel));
        // The diff was made from these very bytes, so every other hunk is intact: only this one is swapped back.
        const next = revertHunk(text, text, hunks, index);
        if (next === null) throw conflict(REVIEW.copy.revertRefused);
        const lines = hunkLines(splitHunks(diff.patch)[index] ?? '');
        ops = [{ path: abs, expect: { kind: 'file', bytes: now.bytes }, target: { kind: 'file', bytes: Buffer.from(next, 'utf8') } }];
        detail = { whole: false, change: index + 1, of: hunks.length, from: lines.from, to: lines.to, paths: [rel] };
      }
    }
    const r = applyOps(folder, ops, this.deps.snapshots.undo, s.id, this.deps.log);
    if (!r.ok) {
      if (r.reason === 'outside') throw invalid(E.outside);
      if (r.reason === 'no-undo') throw conflict(E.noUndo);
      throw conflict(REVIEW.copy.revertRefused);
    }
    this.noteRevert(s.id, r.token, detail, (d, path) => (d.whole ? REVIEW.copy.agentNote.commitFile(path) : REVIEW.copy.agentNote.commitHunk(path, d.change, d.of, d.from, d.to)));
    return { path: rel, reverted: detail.whole ? 'file' : 'hunk', undoToken: r.token };
  }

  /** For an untracked file that is exactly a file deleted from git: that old file (so a rename reverts as one). */
  private async renameSource(top: string, folder: string, newTop: string, now: Content | null): Promise<{ rel: string; bytes: Buffer; mode: number } | null> {
    if (now === null || now.kind !== 'file' || now.bytes.length === 0) return null;
    for (const e of await statusEntries(top)) {
      if (e.kind !== 'deleted' || e.staged) continue;
      const rel = relativeToFolder(top, folder, e.path);
      if (rel === null) continue;
      const h = await headBlob(top, e.path);
      if (h !== 'missing' && h !== 'too_large' && h.bytes.equals(now.bytes) && readNow(join(folder, rel))?.kind === 'absent' && e.path !== newTop) return { rel, bytes: h.bytes, mode: h.mode };
    }
    return null;
  }

  async revertUndo(p: { sessionId: string; undoToken: string }): Promise<{ path: string }> {
    const s = this.host.session(p.sessionId);
    const r = this.deps.snapshots.undo.undo(s.id, p.undoToken);
    this.dropNote(s.id, p.undoToken);
    return { path: this.relOf(realFolder(s.cwd), r.path) };
  }

  // ---- the note the agent gets after a revert (section 4.4) -----------------------------------------------------------------------

  /** ticket 1918: a reply's files were put back as a whole (Discard changes, Rewind of files): the agent hears it with the next message. */
  noteTurnBack(sessionId: string, token: string, files: readonly string[], quote: string): void {
    const s = this.host.session(sessionId);
    this.noteRevert(sessionId, token, { whole: true, change: 1, of: 1, from: 1, to: 1, paths: files.map((f) => this.relOf(s.cwd, f)) }, (_d, path) => REVIEW.copy.agentNote.turnBack(path, quote));
  }

  /** ticket 1918: the undo was undone. A note still waiting is simply dropped; one already sent is corrected. */
  noteTurnAgain(sessionId: string, token: string, undoneToken: string, files: readonly string[]): void {
    if (this.store.note(sessionId)?.entries.some((e) => e.token === undoneToken)) { this.dropNote(sessionId, undoneToken); return; }
    const s = this.host.session(sessionId);
    this.noteRevert(sessionId, token, { whole: true, change: 1, of: 1, from: 1, to: 1, paths: files.map((f) => this.relOf(s.cwd, f)) }, (_d, path) => REVIEW.copy.agentNote.turnAgain(path));
  }

  private noteRevert(sessionId: string, token: string, d: RevertDetail, sentence: (d: RevertDetail, path: string) => string): void {
    const at = this.deps.now();
    const fresh: NoteEntry[] = d.paths.map((path) => ({ path, kind: d.whole ? 'file' : 'hunk', sentence: sentence(d, path), token, at }));
    const existing = this.store.note(sessionId)?.entries ?? [];
    // Newest wins per file: a later revert of a file replaces the earlier entry; two single changes in one file both stay.
    const kept = existing.filter((e) => !fresh.some((f) => f.path === e.path && !(f.kind === 'hunk' && e.kind === 'hunk' && e.sentence !== f.sentence)));
    this.writeNote(sessionId, [...kept, ...fresh]);
  }

  private dropNote(sessionId: string, token: string): void {
    const existing = this.store.note(sessionId)?.entries ?? [];
    if (existing.some((e) => e.token === token)) this.writeNote(sessionId, existing.filter((e) => e.token !== token));
  }

  private writeNote(sessionId: string, entries: NoteEntry[]): void {
    const N = REVIEW.copy.agentNote;
    this.store.setNote(sessionId, `${N.head} ${entries.map((e) => e.sentence).join(' ')} ${N.tail}`, entries);
  }

  /** The note waiting for this chat's next message (null = none). It is not cleared until `noteSent`. */
  pendingNote(sessionId: string): { text: string; files: number } | null {
    const n = this.store.note(sessionId);
    return n ? { text: n.text, files: new Set(n.entries.map((e) => e.path)).size } : null;
  }

  /** The owner's message went to the agent with the note in front of it: the note is spent. */
  noteSent(sessionId: string): void { this.store.clearNote(sessionId); }

  // ---- accepted, comments -------------------------------------------------------------------------------------------------------

  get(sessionId: string): ReviewGetResult {
    const s = this.host.session(sessionId);
    const ship = this.host.ship?.(sessionId) ?? { fixSends: 0, shipHold: false };
    return {
      accepted: this.store.accepted(sessionId),
      comments: this.withOutdated(s.cwd, this.store.comments(sessionId)),
      note: this.store.note(sessionId)?.text ?? null,
      fixSends: ship.fixSends,
      shipHold: ship.shipHold,
    };
  }

  /** A sent comment whose quoted lines are no longer at its line shows as outdated (computed now, not stored). */
  private withOutdated(cwd: string, comments: ReviewComment[]): ReviewComment[] {
    const files = new Map<string, string[] | null>();
    const lines = (rel: string): string[] | null => {
      if (files.has(rel)) return files.get(rel)!;
      let v: string[] | null = null;
      try { const f = folderPath(cwd, rel); const st = lstatSync(f.abs); if (st.isFile() && st.size <= DIFFS.maxFileBytes) v = readFileSync(f.abs, 'utf8').split('\n'); } catch { v = null; }
      files.set(rel, v);
      return v;
    };
    return comments.map((c) => {
      if (c.state !== 'sent' || c.side !== 'new' || c.lineText.length === 0) return c;
      const l = lines(c.path);
      const same = l !== null && c.lineText.every((t, i) => (l[c.line - 1 + i] ?? '').replace(/\r$/, '') === t.replace(/\r$/, ''));
      return same ? c : { ...c, state: 'outdated' as const };
    });
  }

  accept(p: { sessionId: string; path: string; hunkHash?: string | undefined; on: boolean }): void {
    const s = this.host.session(p.sessionId);
    const { rel } = this.safe(s.cwd, p.path);
    if (p.on && this.store.accepted(p.sessionId).length >= REVIEW.host.maxMarksPerChat) throw conflict('Too many accepted changes in this chat.');
    this.store.setMark(p.sessionId, rel, p.hunkHash, p.on);
  }

  comment(p: ReviewCommentParams): ReviewComment {
    const s = this.host.session(p.sessionId);
    const C = REVIEW.comments;
    if (p.op === 'add') {
      const c = p.comment;
      const { rel } = this.safe(s.cwd, c.path);
      if (c.endLine < c.line) throw invalid('The comment ends before it starts');
      if (c.endLine - c.line + 1 > C.maxRangeLines) throw invalid(`A comment covers at most ${C.maxRangeLines} lines`);
      if (c.text.length > C.textMaxChars) throw invalid(`A comment is at most ${C.textMaxChars} characters`);
      if (this.store.countComments(p.sessionId) >= C.maxPerChat) throw conflict(`A chat keeps at most ${C.maxPerChat} comments; send or delete some first.`);
      if (c.lineText.length > C.maxRangeLines) throw invalid('Too many quoted lines');
      return this.store.addComment(p.sessionId, { ...c, path: rel, lineText: c.lineText.map((l) => l.slice(0, C.textMaxChars)) });
    }
    const found = this.store.comment(p.sessionId, p.comment.id);
    if (!found) throw notFound('comment', p.comment.id);
    if (p.op === 'edit') {
      if (found.state !== 'draft') throw conflict('This comment was already sent.');
      if (p.comment.text.length > C.textMaxChars) throw invalid(`A comment is at most ${C.textMaxChars} characters`);
      return this.store.editComment(p.sessionId, found.id, p.comment.text)!;
    }
    if (p.op === 'delete') { this.store.deleteComment(p.sessionId, found.id); return found; }
    if (p.op === 'resolve') return this.store.setState(p.sessionId, found.id, 'resolved')!;
    // reopen: back to what it was before it was resolved
    return this.store.setState(p.sessionId, found.id, found.messageId === undefined ? 'draft' : 'sent')!;
  }

  /** One message with the chosen drafts (spec 4.3, byte for byte). The owner pressed Send: nothing here runs on its own. */
  async sendComments(p: { sessionId: string; ids: readonly string[]; delivery?: 'queue' | 'now' | undefined }): Promise<{ messageId: string }> {
    this.host.session(p.sessionId);
    const wanted = new Set(p.ids);
    const picked = this.store.comments(p.sessionId).filter((c) => wanted.has(c.id));
    if (picked.length !== wanted.size) throw notFound('comment', [...wanted].find((id) => !picked.some((c) => c.id === id)) ?? '');
    const sent = picked.find((c) => c.state !== 'draft');
    if (sent) throw conflict('That comment was already sent.');
    const text = REVIEW.copy.commentsMessage(picked.map((c) => ({ path: c.path, line: c.line, endLine: c.endLine, removed: c.side === 'old', quoted: c.lineText, text: c.text })));
    const r = await this.host.send(p.sessionId, { text, ...(p.delivery === undefined ? {} : { delivery: p.delivery }) });
    this.store.markSent(p.sessionId, picked.map((c) => c.id), r.messageId);
    this.host.refreshMessage(p.sessionId, r.messageId);
    return r;
  }

  /** The words of the chosen drafts, exactly as `sendComments` writes them, for a message that carries something else too (the failing checks). Nothing is sent or marked here. */
  draftsText(sessionId: string, ids: readonly string[]): string {
    this.host.session(sessionId);
    const wanted = new Set(ids);
    const picked = this.store.comments(sessionId).filter((c) => wanted.has(c.id));
    if (picked.length !== wanted.size) throw notFound('comment', [...wanted].find((id) => !picked.some((c) => c.id === id)) ?? '');
    if (picked.some((c) => c.state !== 'draft')) throw conflict('That comment was already sent.');
    return REVIEW.copy.commentsMessage(picked.map((c) => ({ path: c.path, line: c.line, endLine: c.endLine, removed: c.side === 'old', quoted: c.lineText, text: c.text })));
  }

  /** The drafts went out in `messageId` (inside the combined send): they show as sent. */
  markDraftsSent(sessionId: string, ids: readonly string[], messageId: string): void {
    this.store.markSent(sessionId, [...ids], messageId);
    this.host.refreshMessage(sessionId, messageId);
  }

  /** The `review_comments` part for a user message that carried comments (empty list when it carried none). */
  commentsPart(sessionId: string, messageId: string): Array<{ id: string; path: string; line: number; endLine: number; text: string }> {
    return this.store.sentWith(sessionId, messageId).map((c) => ({ id: c.id, path: c.path, line: c.line, endLine: c.endLine, text: c.text }));
  }

  /** A held message got its real id when the agent read it. */
  messageDelivered(sessionId: string, from: string, to: string): void { this.store.moveMessage(sessionId, from, to); }

  // ---- files the CLI did not report (decision 12) -------------------------------------------------------------------------------

  /** The files a finished turn changed according to the shadow store, for a `files_changed` part with `source: 'snapshot'`. Null when none or no snapshots. */
  async snapshotFiles(sessionId: string, promptId: string): Promise<FileChange[] | null> {
    const s = this.host.session(sessionId);
    const owner = this.owner(s);
    const range = this.deps.turnSnaps.range(owner, promptId);
    if (!range?.end) return null;
    const changed = await this.deps.turnSnaps.turnChanges(owner, promptId, range.base, range.end.id);
    if (changed.length === 0) return null;
    const base = realFolder(s.cwd);
    return changed.slice(0, DIFFS.maxFilesPerTurn).map((c) => ({ path: join(base, c.path), add: c.add, del: c.del }));
  }

  // ---- housekeeping -------------------------------------------------------------------------------------------------------------

  /** The chat is deleted: its marks, comments, note and undo copies go (the turn copies go through `TurnSnapshots.removeSession`). */
  removeSession(sessionId: string): void {
    this.store.removeSession(sessionId);
    this.deps.snapshots.undo.removeSession(sessionId);
  }

  /** Undo folders of chats that no longer exist are removed (nothing else under the turn-copy folder is touched). */
  sweep(): void {
    try {
      const ids = (this.deps.db.prepare('SELECT id FROM sessions').all() as Array<{ id: string }>).map((r) => r.id.replace(/[^A-Za-z0-9_-]/g, '_'));
      this.deps.snapshots.undo.sweep(new Set(ids));
    } catch (err) { this.deps.log('undo sweep failed', err); }
  }
}
