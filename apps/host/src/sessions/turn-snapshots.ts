import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync,
  statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { DIFFS } from '@idx/protocol/config';
import { REVIEW } from '@idx/protocol/config-review';
import type { FileDiff } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import { GUARD_UNKNOWN, gitReadEnv, guardArgs } from '../git/safe-git.js';
import { applyOps, type FileOp } from '../review/file-ops.js';
import { describe as describeDiff, hunkHashes, hunkLines, splitHunks } from '../review/hunks.js';
import { type Content, UNDO_DIR, UndoStore } from '../review/undo-store.js';

/**
 * Per-turn file snapshots for the Diff view.
 *
 * Before: the Claude driver's PreToolUse hook (`fileWillChange`) fires synchronously before every
 * Edit / Write / MultiEdit / NotebookEdit, and the first one per path copies the old content.
 * For a path the hook never saw, a git project falls back to `HEAD:<path>` if the file was clean
 * when the turn began (`git status` is recorded at turn start); otherwise the file is left out.
 * After: copied when the turn's files-changed summary arrives, so later turns never change it.
 * Diffs are `git diff --no-index` between the two copies. Files over `DIFFS.maxFileBytes` and
 * binary files are reported by kind, without a patch.
 */

const Side = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), blob: z.string() }),
  z.object({ kind: z.literal('absent') }),
  z.object({ kind: z.literal('too_large') }),
  z.object({ kind: z.literal('unknown') }),
]);
type Side = z.infer<typeof Side>;
const Manifest = z.object({
  messageId: z.string(),
  files: z.array(z.object({ path: z.string(), before: Side, after: Side })),
});
type Manifest = z.infer<typeof Manifest>;

interface GitState { top: string; head: boolean; dirty: Set<string> }

interface Pending {
  dir: string;
  before: Map<string, Side>;
  git: Promise<GitState | null>;
  blobs: number;
}

const MANIFEST = 'manifest.json';
const PENDING_PREFIX = 'pending-';

async function run(args: string[], cwd: string, maxBuffer: number): Promise<{ code: number; stdout: Buffer }> {
  // IDX-1411: the folder's own config can name programs (fsmonitor, filters); a host read never runs them.
  const env = await gitReadEnv(cwd);
  if (env === null) return { code: GUARD_UNKNOWN, stdout: Buffer.from('') }; // could not list the folder's programs: no git, "unknown"
  return new Promise((done) => {
    execFile('git', guardArgs(args), { cwd, env, encoding: 'buffer', maxBuffer, timeout: DIFFS.gitTimeoutMs }, (err, stdout) => {
      const code = err === null ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1;
      done({ code, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from('') });
    });
  });
}

/** Absolute, symlink-free path (the directory is resolved even when the file does not exist yet). */
export function canonical(p: string): string {
  const abs = resolve(p);
  try {
    return join(realpathSync(dirname(abs)), basename(abs));
  } catch {
    return abs;
  }
}

const safeName = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_');
/** A turn's folder; never the name of the undo folder that lives beside the turns. */
const turnDirName = (messageId: string): string => { const n = safeName(messageId); return n === UNDO_DIR ? `${n}_` : n; };

function isBinary(file: string): boolean {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(DIFFS.binarySniffBytes);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).includes(0);
  } finally {
    closeSync(fd);
  }
}

/** What a revert did, for the note the agent gets (IDX-1166). */
export interface RevertDetail { whole: boolean; /** 1-based. */ change: number; of: number; from: number; to: number; paths: string[] }
export type RevertOutcome =
  | { ok: true; reverted: 'file' | 'hunk'; undoToken?: string; detail?: RevertDetail }
  | { ok: false; reason: 'not_found' | 'changed' | 'unsupported' | 'stale' | 'outside' | 'no_undo' };
/** `hunkHash`: the hunk the owner saw (refused when the diff no longer has it). `undo`: ask for an undo token (the answer then carries `undoToken`). */
export interface RevertOptions { hunkHash?: string | undefined; undo?: boolean | undefined }

/** Bytes of a stored side, or null. */
const modeOf = (file: string): number => statSync(file).mode & REVIEW.host.fileModeMask;
/** Text that survives a decode and encode unchanged (a hunk revert works on text; anything else is reverted as a whole file only). */
const roundTrips = (b: Buffer): boolean => Buffer.from(b.toString('utf8'), 'utf8').equals(b);

interface PatchHunk {
  newStart: number;
  oldLines: string[];
  newLines: string[];
  /** "\ No newline at end of file" after the old / new side's last line. */
  oldNoEol: boolean;
  newNoEol: boolean;
}

/** Hunks of a unified diff: each side's lines (context included) and where the new side starts (1-based). */
export function parseHunks(patch: string): PatchHunk[] {
  const out: PatchHunk[] = [];
  let cur: PatchHunk | null = null;
  let last: ' ' | '+' | '-' = ' ';
  for (const raw of patch.split('\n')) {
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (m) { cur = { newStart: Number(m[1]), oldLines: [], newLines: [], oldNoEol: false, newNoEol: false }; out.push(cur); continue; }
    if (!cur) continue;
    if (raw.startsWith('\\')) {
      if (last !== '+') cur.oldNoEol = true;
      if (last !== '-') cur.newNoEol = true;
    } else if (raw.startsWith('+')) { cur.newLines.push(raw.slice(1)); last = '+'; }
    else if (raw.startsWith('-')) { cur.oldLines.push(raw.slice(1)); last = '-'; }
    else if (raw.startsWith(' ')) { cur.oldLines.push(raw.slice(1)); cur.newLines.push(raw.slice(1)); last = ' '; }
  }
  return out;
}

/** Lines with their terminators ("a\nb" → ["a\n", "b"]), so a missing final newline compares exactly. */
const chunks = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const sideChunks = (lines: readonly string[], noEol: boolean): string[] => lines.map((l, i) => (i === lines.length - 1 && noEol ? l : `${l}\n`));
const sameAt = (xs: readonly string[], at: number, ys: readonly string[]): boolean => ys.every((y, k) => xs[at + k] === y);

/**
 * `current` with hunk `index` of the turn reversed, or null. Never relocates: the file is walked against the turn's
 * after-snapshot (`after`). Every line outside the turn's hunks must still be exactly the after-state; every other
 * hunk must be either intact (after) or already reversed (before); the target hunk must be intact at its recorded
 * place. Anything else means the file changed since that turn and nothing is written.
 */
export function revertHunk(current: string, after: string, hunks: readonly PatchHunk[], index: number): string | null {
  if (!hunks[index]) return null;
  const a = chunks(after);
  const c = chunks(current);
  const out: string[] = [];
  let ai = 0;
  let ci = 0;
  for (let h = 0; h < hunks.length; h++) {
    const hk = hunks[h]!;
    const start = hk.newLines.length === 0 ? hk.newStart : hk.newStart - 1;
    if (start < ai) return null;
    const same = a.slice(ai, start);
    if (!sameAt(c, ci, same)) return null;
    out.push(...same);
    ci += same.length;
    ai = start;
    const next = sideChunks(hk.newLines, hk.newNoEol);
    const prev = sideChunks(hk.oldLines, hk.oldNoEol);
    if (!sameAt(a, ai, next)) return null; // the patch does not describe this snapshot
    if (sameAt(c, ci, next)) { out.push(...(h === index ? prev : next)); ci += next.length; }
    else if (h !== index && sameAt(c, ci, prev)) { out.push(...prev); ci += prev.length; }
    else return null;
    ai += next.length;
  }
  const tail = a.slice(ai);
  if (c.length - ci !== tail.length || !sameAt(c, ci, tail)) return null;
  out.push(...tail);
  return out.join('');
}

export class TurnSnapshots {
  private readonly pending = new Map<string, Pending>();
  /** IDX-690: git commands still running (a turn-start `git status` writes .git/index), so a shutdown can wait for them. */
  private readonly running = new Set<Promise<unknown>>();

  /** IDX-1166: what reverts replaced, per chat, for "Undo revert" (lives under each chat's turn-copy folder, skipped by `prune`). */
  readonly undo: UndoStore;

  constructor(private readonly root: string, private readonly log: Log, now: () => number = Date.now) {
    this.undo = new UndoStore(root, now, log);
  }

  /** Every git command started so far has exited (each is bounded by DIFFS.gitTimeoutMs). */
  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running]);
  }

  private git(args: string[], cwd: string, maxBuffer: number): Promise<{ code: number; stdout: Buffer }> {
    const p = run(args, cwd, maxBuffer);
    this.running.add(p);
    void p.finally(() => this.running.delete(p));
    return p;
  }

  /** A user message started (or queued into) a turn. Idempotent while the turn has captured nothing. */
  beginTurn(sessionId: string, cwd: string): void {
    const current = this.pending.get(sessionId);
    if (current && current.before.size > 0) return;
    if (current) rmSync(current.dir, { recursive: true, force: true });
    const dir = join(this.sessionDir(sessionId), `${PENDING_PREFIX}${randomUUID()}`);
    this.pending.set(sessionId, { dir, before: new Map(), git: this.probeGit(cwd), blobs: 0 });
  }

  /** ticket 1918: the turn is over and reported no change: its copies are dropped, so a later revert never uses an old "before". */
  drop(sessionId: string): void {
    const current = this.pending.get(sessionId);
    if (!current) return;
    this.pending.delete(sessionId);
    rmSync(current.dir, { recursive: true, force: true });
  }

  /** Resolves once the turn-start `git status` is recorded (tests; the first tool call is far later in practice). */
  async whenReady(sessionId: string): Promise<void> {
    await this.pending.get(sessionId)?.git;
  }

  /** Synchronous on purpose: the driver's hook waits for it, so the copy happens before the write. */
  fileWillChange(sessionId: string, path: string): void {
    const p = this.pending.get(sessionId);
    if (!p) return;
    const file = canonical(path);
    if (p.before.has(file) || p.before.size >= DIFFS.maxFilesPerTurn) return;
    p.before.set(file, this.copy(p, file, 'b'));
  }

  /**
   * The turn's summary arrived with the files it changed. Copies their current content as the
   * after-state and writes the manifest. Returns whether at least one file can be diffed.
   */
  async finishTurn(sessionId: string, messageId: string, paths: readonly string[]): Promise<boolean> {
    const p = this.pending.get(sessionId);
    if (!p) return false;
    this.pending.delete(sessionId);
    const files: Manifest['files'] = [];
    for (const path of paths.slice(0, DIFFS.maxFilesPerTurn)) {
      const file = canonical(path);
      files.push({ path: file, before: p.before.get(file) ?? { kind: 'unknown' }, after: this.copy(p, file, 'a') });
    }
    const git = await p.git;
    for (const f of files) if (f.before.kind === 'unknown' && git) f.before = await this.fromHead(p, git, f.path);
    const usable = files.filter((f) => f.before.kind !== 'unknown');
    const finalDir = join(this.sessionDir(sessionId), turnDirName(messageId));
    try {
      if (usable.length === 0) {
        rmSync(p.dir, { recursive: true, force: true });
        return false;
      }
      mkdirSync(p.dir, { recursive: true });
      writeFileSync(join(p.dir, MANIFEST), JSON.stringify({ messageId, files } satisfies Manifest));
      rmSync(finalDir, { recursive: true, force: true });
      renameSync(p.dir, finalDir);
      this.prune(sessionId);
      return true;
    } catch (err) {
      this.log(`turn snapshot for ${sessionId}/${messageId} failed`, err);
      return false;
    }
  }

  /** Unified diffs for a stored turn, paths relative to `cwd`; `null` when the turn has no snapshot. */
  async diff(sessionId: string, messageId: string, cwd: string): Promise<FileDiff[] | null> {
    const dir = join(this.sessionDir(sessionId), turnDirName(messageId));
    let manifest: Manifest;
    try {
      manifest = Manifest.parse(JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')));
    } catch {
      return null;
    }
    const out: FileDiff[] = [];
    for (const f of manifest.files) {
      if (f.before.kind === 'unknown' || f.after.kind === 'unknown') continue;
      const rel = this.display(f.path, cwd);
      if (f.before.kind === 'too_large' || f.after.kind === 'too_large') {
        out.push({ path: rel, patch: '', add: 0, del: 0, kind: 'too_large' });
        continue;
      }
      const a = f.before.kind === 'file' ? join(dir, f.before.blob) : null;
      const b = f.after.kind === 'file' ? join(dir, f.after.blob) : null;
      if ((a && isBinary(a)) || (b && isBinary(b))) {
        out.push({ path: rel, patch: '', add: 0, del: 0, kind: 'binary' });
        continue;
      }
      out.push(await this.unified(rel, a, b));
    }
    return out;
  }

  private manifestOf(sessionId: string, messageId: string): { dir: string; manifest: Manifest } | null {
    const dir = join(this.sessionDir(sessionId), turnDirName(messageId));
    try { return { dir, manifest: Manifest.parse(JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8'))) }; } catch { return null; }
  }

  /**
   * IDX-1166: the turn's files with what the Changes view needs: status (A/M/D/R), the old path of a rename, the generated flag and a hash
   * per hunk. A deleted file and a created file with identical bytes are one rename. `null` when the turn has no copies. Files outside
   * `cwd` are listed (they are read from the copies) but can never be reverted.
   */
  async changes(sessionId: string, messageId: string, cwd: string, opts: { ignoreWhitespace?: boolean | undefined } = {}): Promise<{ files: FileDiff[]; paths: string[] } | null> {
    const loaded = this.manifestOf(sessionId, messageId);
    if (!loaded) return null;
    const { dir, manifest } = loaded;
    const ws = opts.ignoreWhitespace === true;
    const entries = manifest.files.filter((f) => f.before.kind !== 'unknown' && f.after.kind !== 'unknown' && !(f.before.kind === 'absent' && f.after.kind === 'absent'));
    const pairs = this.renamePairs(dir, entries);
    const out: FileDiff[] = [];
    for (const f of entries) {
      const rel = this.display(f.path, cwd);
      const from = pairs.byNew.get(f.path);
      if (pairs.olds.has(f.path)) continue; // shown as the rename's new path
      if (from) {
        out.push(describeDiff({ path: rel, patch: '', add: 0, del: 0, status: 'renamed', oldPath: this.display(from, cwd) }));
        continue;
      }
      const status = f.before.kind === 'absent' ? 'added' as const : f.after.kind === 'absent' ? 'deleted' as const : 'modified' as const;
      if (f.before.kind === 'too_large' || f.after.kind === 'too_large') {
        out.push(describeDiff({ path: rel, patch: '', add: 0, del: 0, kind: 'too_large', status }));
        continue;
      }
      const a = f.before.kind === 'file' ? join(dir, f.before.blob) : null;
      const b = f.after.kind === 'file' ? join(dir, f.after.blob) : null;
      if ((a && isBinary(a)) || (b && isBinary(b))) {
        const bin = b ?? a;
        out.push(describeDiff({ path: rel, patch: '', add: 0, del: 0, kind: 'binary', status, ...(bin ? { size: statSync(bin).size } : {}) }));
        continue;
      }
      out.push(describeDiff({ ...(await this.unified(rel, a, b, ws)), status }, { whitespaceHidden: ws }));
    }
    return { files: out, paths: out.map((d) => d.path) };
  }

  /** Created files that are exactly a deleted file of the same turn: `byNew` new path to old path, `olds` the old paths. */
  private renamePairs(dir: string, files: Manifest['files']): { byNew: Map<string, string>; olds: Set<string> } {
    const byNew = new Map<string, string>();
    const olds = new Set<string>();
    const deleted = new Map<string, string[]>();
    for (const f of files) {
      if (f.before.kind !== 'file' || f.after.kind !== 'absent') continue;
      const key = createHash('sha1').update(readFileSync(join(dir, f.before.blob))).digest('hex');
      deleted.set(key, [...(deleted.get(key) ?? []), f.path]);
    }
    if (deleted.size === 0) return { byNew, olds };
    for (const f of files) {
      if (f.before.kind !== 'absent' || f.after.kind !== 'file') continue;
      const bytes = readFileSync(join(dir, f.after.blob));
      if (bytes.length === 0) continue;
      const key = createHash('sha1').update(bytes).digest('hex');
      const from = deleted.get(key)?.shift();
      if (from === undefined) continue;
      byNew.set(f.path, from);
      olds.add(from);
    }
    return { byNew, olds };
  }

  /**
   * A unified diff between two byte strings (either may be absent), through scratch copies. Used by the "since last commit" scope, where
   * one side is a file in git and the other the file now. Nothing is written outside the scratch folder.
   */
  async diffBytes(rel: string, before: Buffer | null, after: Buffer | null, opts: { ignoreWhitespace?: boolean | undefined } = {}): Promise<FileDiff> {
    const scratch = join(this.root, `${PENDING_PREFIX}diff-${randomUUID()}`);
    try {
      mkdirSync(scratch, { recursive: true });
      let a: string | null = null;
      let b: string | null = null;
      if (before) { a = join(scratch, 'before'); writeFileSync(a, before); }
      if (after) { b = join(scratch, 'after'); writeFileSync(b, after); }
      if ((a && isBinary(a)) || (b && isBinary(b))) return { path: rel, patch: '', add: 0, del: 0, kind: 'binary' };
      return await this.unified(rel, a, b, opts.ignoreWhitespace === true);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  /**
   * Revert (audit Later). Whole file: back to its pre-turn content (deleted again if the turn created it), only
   * while the file is still exactly what the turn left. One hunk (index into this turn's patch, or found by `hunkHash`): swapped back only
   * while the rest of the file is still the turn's after-state (hunks already reverted aside) and the hunk sits
   * intact at its recorded place; it is never relocated (see revertHunk). Anything else is `changed`: the user's later edits are never overwritten.
   * IDX-1166: a hash that no longer names a hunk of this turn is `stale`; a file outside `cwd` or behind a symbolic link is `outside`;
   * a rename reverts both of its files; everything goes through `applyOps` (all or nothing, undo copy first).
   */
  async revert(sessionId: string, messageId: string, cwd: string, path: string, hunk?: number, opts: RevertOptions = {}): Promise<RevertOutcome> {
    const loaded = this.manifestOf(sessionId, messageId);
    if (!loaded) return { ok: false, reason: 'not_found' };
    const { dir, manifest } = loaded;
    const f = manifest.files.find((x) => this.display(x.path, cwd) === path);
    if (!f) return { ok: false, reason: 'not_found' };
    const blob = (s: Side): Buffer | null => (s.kind === 'file' ? readFileSync(join(dir, s.blob)) : null);
    if ((f.before.kind !== 'file' && f.before.kind !== 'absent') || (f.after.kind !== 'file' && f.after.kind !== 'absent')) {
      return { ok: false, reason: 'unsupported' };
    }
    const asContent = (s: Side, mode?: number): Content => { const b = blob(s); return b === null ? { kind: 'absent' } : { kind: 'file', bytes: b, ...(mode === undefined ? {} : { mode }) }; };
    const finish = (r: ReturnType<typeof applyOps>, reverted: 'file' | 'hunk', detail: RevertDetail): RevertOutcome => {
      if (!r.ok) return { ok: false, reason: r.reason === 'outside' ? 'outside' : r.reason === 'no-undo' ? 'no_undo' : 'changed' };
      if (opts.undo !== true) this.undo.discard(sessionId, r.token);
      return { ok: true, reverted, ...(opts.undo === true ? { undoToken: r.token, detail } : {}) };
    };
    if (hunk === undefined && opts.hunkHash === undefined) {
      const files = manifest.files.filter((x) => x.before.kind !== 'unknown' && x.after.kind !== 'unknown');
      const pairs = this.renamePairs(dir, files);
      const oldPath = pairs.byNew.get(f.path);
      const newSide = pairs.olds.has(f.path) ? files.find((x) => pairs.byNew.get(x.path) === f.path) : oldPath !== undefined ? f : undefined;
      const goneSide = newSide ? files.find((x) => x.path === pairs.byNew.get(newSide.path)) : undefined;
      if (newSide && goneSide) {
        // A rename: the new file goes away (only while it is what the turn left), the old one comes back (only while it is gone).
        const ops: FileOp[] = [
          { path: newSide.path, expect: asContent(newSide.after), target: { kind: 'absent' } },
          { path: goneSide.path, expect: { kind: 'absent' }, target: asContent(goneSide.before, goneSide.before.kind === 'file' ? modeOf(join(dir, goneSide.before.blob)) : undefined) },
        ];
        return finish(applyOps(cwd, ops, this.undo, sessionId, this.log), 'file', { whole: true, change: 1, of: 1, from: 1, to: 1, paths: [this.display(newSide.path, cwd), this.display(goneSide.path, cwd)] });
      }
      const mode = f.before.kind === 'file' ? modeOf(join(dir, f.before.blob)) : undefined;
      const ops: FileOp[] = [{ path: f.path, expect: asContent(f.after), target: asContent(f.before, mode) }];
      return finish(applyOps(cwd, ops, this.undo, sessionId, this.log), 'file', { whole: true, change: 1, of: 1, from: 1, to: 1, paths: [path] });
    }
    const current = existsSync(f.path) ? readFileSync(f.path) : null;
    if (f.before.kind !== 'file' || f.after.kind !== 'file' || current === null) return { ok: false, reason: current === null ? 'changed' : 'unsupported' };
    const beforeBlob = join(dir, f.before.blob);
    const afterBlob = join(dir, f.after.blob);
    const { patch } = await this.unified(path, beforeBlob, afterBlob);
    const hunks = parseHunks(patch);
    const hashes = hunkHashes(patch);
    let index = hunk;
    if (opts.hunkHash !== undefined) {
      const at = hashes.indexOf(opts.hunkHash);
      if (at < 0 || (hunk !== undefined && hunk !== at)) return { ok: false, reason: 'stale' };
      index = at;
    }
    if (index === undefined || !hunks[index]) return { ok: false, reason: 'not_found' };
    const afterBytes = readFileSync(afterBlob);
    if (!roundTrips(current) || !roundTrips(afterBytes)) return { ok: false, reason: 'unsupported' }; // not text we can edit in place without risk
    const next = revertHunk(current.toString('utf8'), afterBytes.toString('utf8'), hunks, index);
    if (next === null) return { ok: false, reason: 'changed' };
    const lines = hunkLines(splitHunks(patch)[index] ?? '');
    const r = applyOps(cwd, [{ path: f.path, expect: { kind: 'file', bytes: current }, target: { kind: 'file', bytes: Buffer.from(next, 'utf8') } }], this.undo, sessionId, this.log);
    return finish(r, 'hunk', { whole: false, change: index + 1, of: hunks.length, from: lines.from, to: lines.to, paths: [path] });
  }

  /** Drops a session's snapshots (session archived). */
  removeSession(sessionId: string): void {
    this.pending.delete(sessionId);
    rmSync(this.sessionDir(sessionId), { recursive: true, force: true });
  }

  // ---- internals ----

  private sessionDir(sessionId: string): string {
    return join(this.root, safeName(sessionId));
  }

  private display(path: string, cwd: string): string {
    const rel = relative(canonical(cwd), path);
    return rel && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel) ? rel : path;
  }

  private copy(p: Pending, file: string, prefix: 'a' | 'b'): Side {
    try {
      if (!existsSync(file)) return { kind: 'absent' };
      const st = statSync(file);
      if (!st.isFile()) return { kind: 'unknown' };
      if (st.size > DIFFS.maxFileBytes) return { kind: 'too_large' };
      mkdirSync(p.dir, { recursive: true });
      const blob = `${prefix}${p.blobs++}`;
      copyFileSync(file, join(p.dir, blob));
      return { kind: 'file', blob };
    } catch (err) {
      this.log(`snapshot of ${file} failed`, err);
      return { kind: 'unknown' };
    }
  }

  private async probeGit(cwd: string): Promise<GitState | null> {
    try {
      const top = await this.git(['rev-parse', '--show-toplevel'], cwd, DIFFS.gitLineMaxBytes);
      if (top.code !== 0) return null;
      const topDir = canonical(top.stdout.toString('utf8').trim());
      const headRun = await this.git(['rev-parse', '--verify', '-q', 'HEAD'], topDir, DIFFS.gitLineMaxBytes);
      // IDX-1411: exit 1 is "no HEAD" (a repository with no commit); a refused start, a kill or a timeout is unknown, never "no HEAD".
      if (headRun.code !== 0 && headRun.code !== 1) return null;
      const head = headRun.code === 0;
      const status = await this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all'], topDir, DIFFS.gitStatusMaxBytes);
      if (status.code !== 0) return null;
      const dirty = new Set<string>();
      const entries = status.stdout.toString('utf8').split('\0');
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i] ?? '';
        if (e.length < 4) continue;
        dirty.add(join(topDir, e.slice(3)));
        if (e[0] === 'R' || e[0] === 'C') i++; // the rename/copy source follows
      }
      return { top: topDir, head, dirty };
    } catch {
      return null;
    }
  }

  private async fromHead(p: Pending, git: GitState, file: string): Promise<Side> {
    const rel = relative(git.top, file);
    if (rel.startsWith('..') || isAbsolute(rel) || git.dirty.has(file)) return { kind: 'unknown' };
    if (!git.head) return { kind: 'absent' };
    const shown = await this.git(['show', `HEAD:${rel.split(sep).join('/')}`], git.top, DIFFS.maxFileBytes + 1);
    // IDX-1411: a guard that could not check is "unknown", never "did not exist" (Undo this turn would delete a tracked file).
    if (shown.code === GUARD_UNKNOWN) return { kind: 'unknown' };
    if (shown.code !== 0) {
      // Clean and not in HEAD: the file did not exist before the turn. A too-big blob also fails here.
      const exists = await this.git(['cat-file', '-e', `HEAD:${rel.split(sep).join('/')}`], git.top, DIFFS.gitProbeMaxBytes);
      if (exists.code === 0) return { kind: 'too_large' };
      // Only git's own "not found" (a positive exit code) means absent; a kill, a timeout or a refused start does not.
      return exists.code > 0 ? { kind: 'absent' } : { kind: 'unknown' };
    }
    mkdirSync(p.dir, { recursive: true });
    const blob = `b${p.blobs++}`;
    writeFileSync(join(p.dir, blob), shown.stdout);
    return { kind: 'file', blob };
  }

  private async unified(rel: string, a: string | null, b: string | null, ignoreWhitespace = false): Promise<FileDiff> {
    const res = await this.git(
      ['diff', '--no-index', '--no-color', '--no-ext-diff', ...(ignoreWhitespace ? ['-w'] : []), `-U${DIFFS.contextLines}`, '--', a ?? '/dev/null', b ?? '/dev/null'],
      this.root, 8 * DIFFS.maxFileBytes,
    );
    const text = res.stdout.toString('utf8');
    const at = text.indexOf('\n@@');
    const body = res.code === 1 && at >= 0 ? text.slice(at + 1) : '';
    let add = 0;
    let del = 0;
    for (const line of body.split('\n')) {
      if (line.startsWith('+')) add++;
      else if (line.startsWith('-')) del++;
    }
    const header = `--- ${a ? `a/${rel}` : '/dev/null'}\n+++ ${b ? `b/${rel}` : '/dev/null'}\n`;
    return { path: rel, patch: body ? header + body : '', add, del };
  }

  private prune(sessionId: string): void {
    const dir = this.sessionDir(sessionId);
    const turns = readdirSync(dir)
      .filter((n) => !n.startsWith(PENDING_PREFIX) && n !== UNDO_DIR)
      .map((n) => ({ n, t: statSync(join(dir, n)).mtimeMs }))
      .sort((x, y) => y.t - x.t);
    for (const old of turns.slice(DIFFS.maxTurnsPerSession)) rmSync(join(dir, old.n), { recursive: true, force: true });
  }
}
