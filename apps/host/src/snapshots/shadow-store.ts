import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { appendFile, lstat, realpath, rm, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { SNAPSHOTS } from '@idx/protocol/config';
import type { Log } from '../context.js';

/**
 * IDX-625 P1: the shadow snapshot store. One private git repository per project in IDX's data folder
 * (`<data>/snapshots/<project>.git`), always run with `GIT_DIR` = that store and `GIT_WORK_TREE` = the project folder, so git
 * never writes into the folder (only a restore does, on purpose). It ignores the user's own git config (`GIT_CONFIG_GLOBAL`
 * = /dev/null, no system config): no hooks, filters, signing or identity of theirs are used, and the bytes are stored raw.
 *
 * - A snapshot is a root commit (no parent) kept alive by `refs/idx/s/<commit>`, so dropping old ones is just deleting refs
 *   and a `git gc`. Identical trees share one commit. What each snapshot was for is a JSON line in `idx/snapshots.jsonl`.
 * - Left out: files over `maxFileBytes` (seen with `git status` first, then excluded, so they are never read into the
 *   store), the folder's own .gitignore, `SNAPSHOTS.defaultExcludes` (.env, node_modules …) and nested git repositories.
 * - Every operation on a project runs in that project's queue (one git index per store).
 */

export type SnapReason = 'turn-start' | 'turn-end' | 'launch' | 'check' | 'before-revert' | 'before-rewind' | 'before-restore' | 'after-restore' | 'before-delete';

export interface SnapEntry {
  /** The commit. */
  id: string;
  tree: string;
  reason: SnapReason;
  /** When the snapshot started and when it was stored (ms). */
  at: number;
  doneAt: number;
  /** The folder it was taken of (a sandbox that is kept moves). */
  workTree: string;
  sessionId?: string | undefined;
  messageId?: string | undefined;
  /** Files left out because of their size. */
  skippedBig: number;
}

/** A turn's records: its start snapshot (valid = stored before the agent did anything), its end, and restores made to it. */
export interface TurnRecord {
  kind: 'turn';
  sessionId: string;
  messageId: string;
  startedAt: number;
  start: string | null;
  startValid: boolean;
}
export interface TurnEndRecord { kind: 'end'; sessionId: string; messageId: string; end: string; at: number }
/** `paths` = the files the restore was limited to, `afterId` = the snapshot of the folder just after it (IDX-684: so its undo can tell what changed since). */
export interface RestoreRecord { kind: 'restore'; sessionId: string; messageId: string; undoId: string; at: number; files: number; undone?: true; paths?: string[]; afterId?: string }
type TurnLine = TurnRecord | TurnEndRecord | RestoreRecord;

export interface SnapChange {
  path: string;
  /** In `from` → `to` terms: `added` exists only in `to`, `deleted` only in `from`. */
  change: 'added' | 'modified' | 'deleted';
  add: number;
  del: number;
  binary: boolean;
}

export interface RestoreOutcome { written: string[]; deleted: string[]; skipped: string[]; refused: string[] }

/** Where `git blame` on the chain of snapshots put a line. */
export interface ChainBlame { /** Position in the chain given. */ index: number; /** The oldest snapshot of the chain: the line may be older still. */ first: boolean; /** The file as the newest snapshot of the chain holds it. */ content: Buffer }

interface GitResult { code: number; stdout: Buffer; stderr: string }

const safeName = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_');

/** A gitignore line that matches exactly this one path (anchored, glob characters escaped). */
export function literalIgnore(rel: string): string {
  let s = rel.replace(/[\\*?[\]]/g, (c) => `\\${c}`);
  if (s.startsWith('!') || s.startsWith('#')) s = `\\${s}`;
  s = s.replace(/ +$/, (m) => m.split('').map(() => '\\ ').join(''));
  return `/${s}`;
}

export class ShadowStore {
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly running = new Set<Promise<unknown>>();
  private readonly maxFileBytes: number;
  private readonly timeoutMs: number;

  constructor(private readonly opts: {
    root: string; log: Log; now: () => number;
    maxFileBytes?: number | undefined; gitTimeoutMs?: number | undefined; excludes?: readonly string[] | undefined;
  }) {
    this.maxFileBytes = opts.maxFileBytes ?? SNAPSHOTS.maxFileBytes;
    this.timeoutMs = opts.gitTimeoutMs ?? SNAPSHOTS.gitTimeoutMs;
  }

  gitDir(projectId: string): string { return join(this.opts.root, `${safeName(projectId)}.git`); }

  /** Every queued operation has finished (shutdown, tests). */
  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running]);
  }

  /** Runs `fn` after everything queued before it for this project (one git index per store). */
  private enqueue<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(projectId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.queues.set(projectId, tail);
    this.running.add(tail);
    void tail.finally(() => { this.running.delete(tail); if (this.queues.get(projectId) === tail) this.queues.delete(projectId); });
    return next;
  }

  // ---- snapshots ----

  /** Stores the folder as it is now. Throws on any failure (the caller counts it and drops it). */
  snapshot(projectId: string, workTree: string, meta: { reason: SnapReason; sessionId?: string | undefined; messageId?: string | undefined; onContent?: (() => void) | undefined }): Promise<SnapEntry> {
    return this.enqueue(projectId, () => this.snapshotNow(projectId, workTree, meta));
  }

  private async snapshotNow(projectId: string, workTree: string, meta: { reason: SnapReason; sessionId?: string | undefined; messageId?: string | undefined; onContent?: (() => void) | undefined }): Promise<SnapEntry> {
    const at = this.opts.now();
    const tree0 = canonicalDir(workTree);
    if (!existsSync(tree0)) throw new Error(`folder is gone: ${workTree}`);
    const dir = this.gitDir(projectId);
    this.ensureStore(dir);
    await this.clearStaleLock(dir);
    // 1. What changed since the last snapshot: new files (one walk of the folder) and changed or deleted ones (the store's
    //    index caches each file's stat, so unchanged files are not read again).
    const others = await this.git(dir, tree0, ['-c', `core.excludesFile=${devNull}`, 'ls-files', '-z', '--others', '--exclude-standard']);
    if (others.code !== 0) throw new Error(`git ls-files failed: ${others.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
    const modified = await this.git(dir, tree0, ['ls-files', '-z', '--modified']);
    if (modified.code !== 0) throw new Error(`git ls-files failed: ${modified.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
    const split = (b: Buffer): string[] => b.toString('utf8').split('\0').filter((x) => x !== '' && !x.endsWith('/')); // "x/" = a nested git repository: its own git keeps it
    const untracked = split(others.stdout);
    const tracked = split(modified.stdout);
    // 2. Files over the size cap are never read into the store.
    const big = async (rels: readonly string[]): Promise<string[]> => {
      const out: string[] = [];
      for (let i = 0; i < rels.length; i += SNAPSHOTS.statBatch) {
        const sizes = await Promise.all(rels.slice(i, i + SNAPSHOTS.statBatch).map(async (r) => {
          try { const st = await lstat(join(tree0, r)); return st.isFile() && st.size > this.maxFileBytes ? r : null; } catch { return null; }
        }));
        for (const s of sizes) if (s !== null) out.push(s);
      }
      return out;
    };
    const bigUntracked = await big(untracked);
    const bigTracked = await big(tracked);
    // Kept up to date every time: an excluded file that shrank below the cap is taken the next time.
    await writeFile(join(dir, 'info', 'idx-big'), bigUntracked.concat(bigTracked).map(literalIgnore).join('\n') + '\n');
    if (bigTracked.length > 0) {
      const r = await this.git(dir, tree0, ['rm', '--cached', '-f', '-q', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], Buffer.from(bigTracked.join('\0')));
      if (r.code !== 0) throw new Error(`git rm --cached failed: ${r.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
    }
    if (untracked.length > 0 || tracked.length > 0) {
      const add = await this.git(dir, tree0, ['-c', `core.excludesFile=${join(dir, 'info', 'idx-big')}`, 'add', '-A', '--ignore-errors']);
      // `--ignore-errors`: a file that vanished or cannot be read mid-walk is skipped, not fatal (exit 1 with a warning).
      if (add.code !== 0 && add.code !== 1) throw new Error(`git add failed: ${add.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
    }
    const wt = await this.git(dir, tree0, ['write-tree']);
    if (wt.code !== 0) throw new Error(`git write-tree failed: ${wt.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
    const tree = wt.stdout.toString('utf8').trim();
    // The tree is frozen here. Later bookkeeping (commit-tree, the jsonl line) must not decide whether this copy
    // predates the agent's first action: that work can finish after the turn has already started.
    meta.onContent?.();
    const same = this.entries(projectId).find((x) => x.tree === tree);
    let id: string;
    if (same) {
      id = same.id;
    } else {
      const ct = await this.git(dir, tree0, ['commit-tree', '--no-gpg-sign', tree, '-m', `idx snapshot ${meta.reason}`]);
      if (ct.code !== 0) throw new Error(`git commit-tree failed: ${ct.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
      id = ct.stdout.toString('utf8').trim();
      const ur = await this.git(dir, tree0, ['update-ref', `refs/idx/s/${id}`, id]);
      if (ur.code !== 0) throw new Error(`git update-ref failed: ${ur.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
    }
    const entry: SnapEntry = {
      id, tree, reason: meta.reason, at, doneAt: this.opts.now(), workTree: tree0, skippedBig: bigUntracked.length + bigTracked.length,
      ...(meta.sessionId ? { sessionId: meta.sessionId } : {}), ...(meta.messageId ? { messageId: meta.messageId } : {}),
    };
    await appendFile(join(dir, 'idx', 'snapshots.jsonl'), `${JSON.stringify(entry)}\n`);
    return entry;
  }

  /** The project's snapshots, oldest first (empty when it has none). */
  entries(projectId: string): SnapEntry[] {
    const file = join(this.gitDir(projectId), 'idx', 'snapshots.jsonl');
    const rows = readJsonl<SnapEntry>(file);
    const out: SnapEntry[] = [];
    for (const e of rows) {
      if (!e || typeof e !== 'object' || typeof e.id !== 'string' || typeof e.tree !== 'string') throw new Error(`corrupt snapshot record ${file}`);
      out.push(e);
    }
    return out;
  }

  entry(projectId: string, id: string): SnapEntry | undefined {
    return this.entries(projectId).find((e) => e.id === id);
  }

  // ---- turn records ----

  record(projectId: string, line: TurnLine): Promise<void> {
    return this.enqueue(projectId, async () => {
      const dir = this.gitDir(projectId);
      this.ensureStore(dir);
      await appendFile(join(dir, 'idx', 'turns.jsonl'), `${JSON.stringify(line)}\n`);
    });
  }

  /** Every turn line of the project, oldest first. */
  turnLines(projectId: string): TurnLine[] {
    return readJsonl<TurnLine>(join(this.gitDir(projectId), 'idx', 'turns.jsonl'));
  }

  turn(projectId: string, sessionId: string, messageId: string): { turn?: TurnRecord; end?: TurnEndRecord; restore?: RestoreRecord } {
    const out: { turn?: TurnRecord; end?: TurnEndRecord; restore?: RestoreRecord } = {};
    for (const l of readJsonl<TurnLine>(join(this.gitDir(projectId), 'idx', 'turns.jsonl'))) {
      if (!l || l.sessionId !== sessionId || l.messageId !== messageId) continue;
      if (l.kind === 'turn') {
        // A later retry with no start must not hide an earlier start that can still restore this turn.
        const valid = (t: TurnRecord): boolean => t.startValid === true && typeof t.start === 'string' && t.start.length > 0;
        if (!out.turn || valid(l) || !valid(out.turn)) out.turn = l;
      } else if (l.kind === 'end') out.end = l;
      else if (l.kind === 'restore') out.restore = l;
    }
    return out;
  }

  // ---- reading ----

  /** What differs between two snapshots, per file. */
  changes(projectId: string, from: string, to: string): Promise<SnapChange[]> {
    return this.enqueue(projectId, () => this.changesNow(projectId, from, to));
  }

  private async changesNow(projectId: string, from: string, to: string): Promise<SnapChange[]> {
    const dir = this.gitDir(projectId);
    const ns = await this.git(dir, this.opts.root, ['diff-tree', '-r', '--no-renames', '-z', '--name-status', from, to]);
    if (ns.code !== 0) throw new Error(`git diff-tree failed: ${ns.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
    const num = await this.git(dir, this.opts.root, ['diff-tree', '-r', '--no-renames', '-z', '--numstat', from, to]);
    const counts = new Map<string, { add: number; del: number; binary: boolean }>();
    if (num.code === 0) {
      for (const rec of num.stdout.toString('utf8').split('\0')) {
        const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(rec);
        if (m) counts.set(m[3]!, { add: m[1] === '-' ? 0 : Number(m[1]), del: m[2] === '-' ? 0 : Number(m[2]), binary: m[1] === '-' });
      }
    }
    const parts = ns.stdout.toString('utf8').split('\0');
    const out: SnapChange[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const code = parts[i]!;
      const path = parts[i + 1]!;
      if (!code || !path) continue;
      const c = counts.get(path) ?? { add: 0, del: 0, binary: false };
      out.push({ path, change: code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified', ...c });
    }
    return out;
  }

  /** The paths of `paths` that a snapshot holds. */
  tracked(projectId: string, id: string, paths: readonly string[]): Promise<string[]> {
    if (paths.length === 0) return Promise.resolve([]);
    return this.enqueue(projectId, async () => {
      const r = await this.git(this.gitDir(projectId), this.opts.root, ['ls-tree', '-r', '-z', '--name-only', id, '--', ...paths]);
      return r.code === 0 ? r.stdout.toString('utf8').split('\0').filter(Boolean) : [];
    });
  }

  /** One file's unified diff between two snapshots (`from` → `to`), capped. Read-only. */
  fileDiff(projectId: string, from: string, to: string, path: string, ignoreWhitespace = false): Promise<{ patch: string; binary: boolean; truncated: boolean }> {
    return this.enqueue(projectId, async () => {
      const dir = this.gitDir(projectId);
      const r = await this.git(dir, this.opts.root, ['diff', '--no-color', '--no-ext-diff', '--no-renames', ...(ignoreWhitespace ? ['--ignore-all-space'] : []), '--unified=3', from, to, '--', path]);
      if (r.code !== 0) throw new Error(`git diff failed: ${r.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
      const text = r.stdout.toString('utf8');
      const binary = /^Binary files .* differ$/m.test(text) || /^GIT binary patch$/m.test(text);
      if (binary) return { patch: '', binary: true, truncated: false };
      // Without git's own header lines (diff --git, index, ---, +++): the window shows the hunks.
      const at = text.indexOf('\n@@');
      const hunks = at >= 0 ? text.slice(at + 1) : '';
      const max = SNAPSHOTS.undo.diffMaxChars;
      return hunks.length > max ? { patch: hunks.slice(0, max), binary: false, truncated: true } : { patch: hunks, binary: false, truncated: false };
    });
  }

  /**
   * Which snapshot of `chain` (oldest first, ending at the newest to look at) last changed line `line` of `path`. A throw-away
   * chain of commits is built from the snapshots whose copy of the file differs (parent = the one before), so plain `git blame`
   * answers. Only objects are written into the store (no ref, nothing in the folder). Null when the file is not in the newest.
   */
  chainBlame(projectId: string, chain: readonly SnapEntry[], path: string, line: number): Promise<ChainBlame | null> {
    return this.enqueue(projectId, async () => {
      if (chain.length === 0 || path.includes('\n')) return null;
      const dir = this.gitDir(projectId);
      const cat = await this.git(dir, this.opts.root, ['cat-file', '--batch-check'], Buffer.from(chain.map((e) => `${e.tree}:${path}\n`).join('')));
      if (cat.code !== 0) throw new Error(`git cat-file failed: ${cat.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
      const rows = cat.stdout.toString('utf8').split('\n');
      const blobs = chain.map((_, i) => { const m = /^([0-9a-f]{40,64}) blob /.exec(rows[i] ?? ''); return m ? m[1]! : null; });
      if (blobs[chain.length - 1] === null) return null;
      // Only the steps where this file's content changed (the first snapshot that has it, then each change).
      const steps: number[] = [];
      let last: string | null = null;
      for (let i = 0; i < chain.length; i += 1) {
        if (blobs[i] === null) { last = null; continue; }
        if (blobs[i] !== last || i === chain.length - 1) steps.push(i);
        last = blobs[i]!;
      }
      let parent: string | undefined;
      const owner = new Map<string, number>();
      for (const i of steps) {
        const e = chain[i]!;
        const ct = await this.git(dir, this.opts.root, ['commit-tree', '--no-gpg-sign', ...(parent ? ['-p', parent] : []), '-m', `idx chain ${e.id}`, e.tree]);
        if (ct.code !== 0) throw new Error(`git commit-tree failed: ${ct.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
        parent = ct.stdout.toString('utf8').trim();
        owner.set(parent, i);
      }
      const tip = parent!;
      const bl = await this.git(dir, this.opts.root, ['blame', '--porcelain', '-L', `${line},${line}`, tip, '--', path]);
      if (bl.code !== 0) return null;
      const sha = /^([0-9a-f]{40,64}) /.exec(bl.stdout.toString('utf8'))?.[1];
      const index = sha ? owner.get(sha) : undefined;
      if (!sha || index === undefined) return null;
      const body = await this.git(dir, this.opts.root, ['cat-file', 'blob', blobs[chain.length - 1]!]);
      const rootCommit = [...owner.keys()][0];
      return { index, first: sha === rootCommit, content: body.stdout };
    });
  }

  // ---- restore ----

  /**
   * Puts the folder back to snapshot `target`, given `current` = a snapshot of the folder taken just now (the caller's
   * pre-restore snapshot, which is also its undo). Only files the two snapshots disagree on are touched; a file that is not
   * in `current` but is on disk (too big, ignored, nested repo) is never overwritten and is reported as skipped.
   */
  restore(projectId: string, workTree: string, target: string, current: string, opts: { only?: ReadonlySet<string> | undefined; expect?: string | undefined } = {}): Promise<RestoreOutcome> {
    return this.enqueue(projectId, async () => {
      const dir = this.gitDir(projectId);
      const tree0 = canonicalDir(workTree);
      const ns = await this.git(dir, tree0, ['diff-tree', '-r', '--no-renames', '-z', '--name-status', current, target]);
      if (ns.code !== 0) throw new Error(`git diff-tree failed: ${ns.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
      const parts = ns.stdout.toString('utf8').split('\0');
      const write: string[] = [];
      const del: string[] = [];
      const skipped: string[] = [];
      const refused: string[] = [];
      // With `expect` (the turn's end): a file whose content now (= `current`) differs from it was changed again since: never touched.
      const changedSince = opts.expect ? new Set((await this.changesNow(projectId, opts.expect, current)).map((c) => c.path)) : new Set<string>();
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const code = parts[i]!;
        const rel = parts[i + 1]!;
        if (!code || !rel || !inside(tree0, rel)) continue;
        if (opts.only && !opts.only.has(rel)) continue;
        if (changedSince.has(rel)) { refused.push(rel); continue; }
        if (code === 'D') { del.push(rel); continue; }
        if (code === 'A' && (await exists(join(tree0, rel)))) { skipped.push(rel); continue; }
        write.push(rel);
      }
      if (write.length > 0) {
        const index = join(dir, 'idx', 'restore-index');
        try {
          const rt = await this.git(dir, tree0, ['read-tree', target], undefined, { GIT_INDEX_FILE: index });
          if (rt.code !== 0) throw new Error(`git read-tree failed: ${rt.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
          const co = await this.git(dir, tree0, ['checkout-index', '-f', '-z', '--stdin'], Buffer.from(write.join('\0')), { GIT_INDEX_FILE: index });
          if (co.code !== 0) throw new Error(`git checkout-index failed: ${co.stderr.trim().slice(0, SNAPSHOTS.errorChars)}`);
        } finally {
          await rm(index, { force: true });
        }
      }
      const deleted: string[] = [];
      const realRoot = canonicalDir(tree0);
      for (const rel of del) {
        const file = join(tree0, rel);
        try {
          const st = await lstat(file);
          if (st.isDirectory()) { skipped.push(rel); continue; }
          // Never through a symlinked folder that points outside the project.
          const parent = await realpath(dirname(file));
          if (parent !== realRoot && !parent.startsWith(`${realRoot}${sep}`)) { skipped.push(rel); continue; }
          await rm(file, { force: true });
          deleted.push(rel);
        } catch {
          // already gone
        }
      }
      return { written: write, deleted, skipped, refused };
    });
  }

  // ---- retention ----

  /** Drops snapshots and turn records older than `beforeMs`, then lets git delete what nothing points to. */
  prune(projectId: string, beforeMs: number): Promise<{ dropped: number }> {
    return this.enqueue(projectId, async () => {
      const dir = this.gitDir(projectId);
      if (!existsSync(join(dir, 'HEAD'))) return { dropped: 0 };
      const all = this.entries(projectId);
      const keep = all.filter((e) => e.doneAt >= beforeMs);
      const kept = new Set(keep.map((e) => e.id));
      const drop = [...new Set(all.filter((e) => e.doneAt < beforeMs && !kept.has(e.id)).map((e) => e.id))];
      if (all.length !== keep.length) {
        writeFileSync(join(dir, 'idx', 'snapshots.jsonl'), keep.map((e) => `${JSON.stringify(e)}\n`).join(''));
        const turns = readJsonl<TurnLine>(join(dir, 'idx', 'turns.jsonl'))
          .filter((l) => (l.kind === 'turn' ? l.startedAt : l.at) >= beforeMs);
        writeFileSync(join(dir, 'idx', 'turns.jsonl'), turns.map((l) => `${JSON.stringify(l)}\n`).join(''));
      }
      if (drop.length > 0) {
        const r = await this.git(dir, this.opts.root, ['update-ref', '--stdin'], Buffer.from(drop.map((id) => `delete refs/idx/s/${id}\n`).join('')));
        if (r.code !== 0) this.opts.log(`snapshot store ${projectId}: dropping old refs failed`, r.stderr.trim().slice(0, SNAPSHOTS.errorChars));
        const gc = await this.git(dir, this.opts.root, ['gc', '--prune=now', '--quiet']);
        if (gc.code !== 0) this.opts.log(`snapshot store ${projectId}: git gc failed`, gc.stderr.trim().slice(0, SNAPSHOTS.errorChars));
      }
      return { dropped: drop.length };
    });
  }

  // ---- internals ----

  /**
   * A host killed mid-snapshot (or a git command stopped by the timeout) leaves `index.lock`, and every later snapshot would
   * fail on it. Only this project's queue writes the store (one host per data folder), so a lock seen here is always stale.
   */
  private async clearStaleLock(dir: string): Promise<void> {
    const lock = join(dir, 'index.lock');
    try {
      await lstat(lock);
      await rm(lock, { force: true });
      this.opts.log(`snapshot store ${dir}: removed a stale index.lock`);
    } catch { /* none */ }
  }

  private ensureStore(dir: string): void {
    if (existsSync(join(dir, 'HEAD')) && existsSync(join(dir, 'idx'))) return;
    mkdirSync(dir, { recursive: true });
    // Plain files only (no git call needed): an empty repository git accepts. Written once, never by the user's git.
    const config = [
      '[core]', '\trepositoryformatversion = 0', '\tfilemode = true', '\tbare = false', '\tautocrlf = false', '\tsymlinks = true',
      `\tignorecase = ${process.platform === 'darwin' || process.platform === 'win32'}`, '\tprecomposeunicode = true', '\tquotepath = false',
      '\tfsmonitor = false', '\tuntrackedCache = false', '\tlogallrefupdates = false',
      '[gc]', '\tauto = 0', '[commit]', '\tgpgsign = false', '[advice]', '\taddIgnoredFile = false', '\taddEmbeddedRepo = false', '',
    ].join('\n');
    for (const d of ['objects', 'refs/heads', 'refs/tags', 'refs/idx', 'info', 'hooks', 'idx']) mkdirSync(join(dir, d), { recursive: true });
    if (!existsSync(join(dir, 'HEAD'))) writeFileSync(join(dir, 'HEAD'), 'ref: refs/heads/idx-snapshots\n');
    writeFileSync(join(dir, 'config'), config);
    writeFileSync(join(dir, 'info', 'exclude'), `${(this.opts.excludes ?? SNAPSHOTS.defaultExcludes).join('\n')}\n`);
    // Raw bytes, no filters (LFS and friends), no line-ending changes: a restore gives back exactly what was there.
    writeFileSync(join(dir, 'info', 'attributes'), '* -text -filter -ident -eol -working-tree-encoding\n');
    writeFileSync(join(dir, 'description'), 'IDX turn snapshots (IDX-625). Safe to delete: only undo history is lost.\n');
  }

  private git(gitDir: string, cwd: string, args: string[], input?: Buffer, extraEnv: Record<string, string> = {}): Promise<GitResult> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('GIT_')) env[k] = v;
    Object.assign(env, {
      GIT_DIR: gitDir, GIT_WORK_TREE: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: '0',
      GIT_LITERAL_PATHSPECS: '1', GIT_AUTHOR_NAME: SNAPSHOTS.author.name, GIT_AUTHOR_EMAIL: SNAPSHOTS.author.email,
      GIT_COMMITTER_NAME: SNAPSHOTS.author.name, GIT_COMMITTER_EMAIL: SNAPSHOTS.author.email, LC_ALL: 'C',
    }, extraEnv);
    const p = new Promise<GitResult>((done) => {
      let child;
      try {
        child = spawn('git', args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (err) {
        done({ code: -1, stdout: Buffer.alloc(0), stderr: String(err) });
        return;
      }
      const out: Buffer[] = [];
      let err = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); err += `\ntimed out after ${this.timeoutMs} ms`; }, this.timeoutMs);
      child.stdout.on('data', (b: Buffer) => out.push(b));
      child.stderr.on('data', (b: Buffer) => { if (err.length < SNAPSHOTS.stderrMaxChars) err += b.toString('utf8'); });
      child.on('error', (e) => { clearTimeout(timer); done({ code: -1, stdout: Buffer.concat(out), stderr: `${err}${String(e)}` }); });
      child.on('close', (code) => { clearTimeout(timer); done({ code: code ?? -1, stdout: Buffer.concat(out), stderr: err }); });
      child.stdin.on('error', () => undefined);
      child.stdin.end(input ?? Buffer.alloc(0));
    });
    return p;
  }
}

function readJsonl<T>(file: string): T[] {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error(`corrupt snapshot record ${file}`);
  }
  const lines = text.split('\n');
  const out: T[] = [];
  const bad: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line) continue;
    try { out.push(JSON.parse(line) as T); } catch { bad.push(i); }
  }
  // A crash tears only the last appended line. Any earlier bad line, or a file with no intact line, is corrupt.
  const tornTailOnly = bad.length === 1 && bad[0] === lines.length - 1 && out.length > 0;
  if (bad.length > 0 && !tornTailOnly) throw new Error(`corrupt snapshot record ${file}`);
  return out;
}

function canonicalDir(p: string): string {
  try { return realpathSync(resolve(p)); } catch { return resolve(p); }
}

function inside(root: string, rel: string): boolean {
  if (isAbsolute(rel)) return false;
  const r = relative(root, join(root, rel));
  return r !== '' && !r.startsWith(`..${sep}`) && r !== '..';
}

async function exists(p: string): Promise<boolean> {
  try { await lstat(p); return true; } catch { return false; }
}
