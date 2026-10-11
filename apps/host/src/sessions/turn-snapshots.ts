import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync,
  statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { DIFFS } from '@idx/protocol/config';
import type { FileDiff } from '@idx/protocol/schemas';
import type { Log } from '../context.js';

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

function run(args: string[], cwd: string, maxBuffer: number): Promise<{ code: number; stdout: Buffer }> {
  return new Promise((done) => {
    execFile('git', args, { cwd, encoding: 'buffer', maxBuffer, timeout: DIFFS.gitTimeoutMs }, (err, stdout) => {
      const code = err === null ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1;
      done({ code, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from('') });
    });
  });
}

/** Absolute, symlink-free path (the directory is resolved even when the file does not exist yet). */
function canonical(p: string): string {
  const abs = resolve(p);
  try {
    return join(realpathSync(dirname(abs)), basename(abs));
  } catch {
    return abs;
  }
}

const safeName = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_');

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

export class TurnSnapshots {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly root: string, private readonly log: Log) {}

  /** A user message started (or queued into) a turn. Idempotent while the turn has captured nothing. */
  beginTurn(sessionId: string, cwd: string): void {
    const current = this.pending.get(sessionId);
    if (current && current.before.size > 0) return;
    if (current) rmSync(current.dir, { recursive: true, force: true });
    const dir = join(this.sessionDir(sessionId), `${PENDING_PREFIX}${randomUUID()}`);
    this.pending.set(sessionId, { dir, before: new Map(), git: this.probeGit(cwd), blobs: 0 });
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
    const finalDir = join(this.sessionDir(sessionId), safeName(messageId));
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
    const dir = join(this.sessionDir(sessionId), safeName(messageId));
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
      const top = await run(['rev-parse', '--show-toplevel'], cwd, DIFFS.gitLineMaxBytes);
      if (top.code !== 0) return null;
      const topDir = canonical(top.stdout.toString('utf8').trim());
      const head = (await run(['rev-parse', '--verify', '-q', 'HEAD'], topDir, DIFFS.gitLineMaxBytes)).code === 0;
      const status = await run(['status', '--porcelain=v1', '-z', '--untracked-files=all'], topDir, DIFFS.gitStatusMaxBytes);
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
    const shown = await run(['show', `HEAD:${rel.split(sep).join('/')}`], git.top, DIFFS.maxFileBytes + 1);
    if (shown.code !== 0) {
      // Clean and not in HEAD: the file did not exist before the turn. A too-big blob also fails here.
      const exists = await run(['cat-file', '-e', `HEAD:${rel.split(sep).join('/')}`], git.top, DIFFS.gitProbeMaxBytes);
      return exists.code === 0 ? { kind: 'too_large' } : { kind: 'absent' };
    }
    mkdirSync(p.dir, { recursive: true });
    const blob = `b${p.blobs++}`;
    writeFileSync(join(p.dir, blob), shown.stdout);
    return { kind: 'file', blob };
  }

  private async unified(rel: string, a: string | null, b: string | null): Promise<FileDiff> {
    const res = await run(
      ['diff', '--no-index', '--no-color', '--no-ext-diff', `-U${DIFFS.contextLines}`, '--', a ?? '/dev/null', b ?? '/dev/null'],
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
      .filter((n) => !n.startsWith(PENDING_PREFIX))
      .map((n) => ({ n, t: statSync(join(dir, n)).mtimeMs }))
      .sort((x, y) => y.t - x.t);
    for (const old of turns.slice(DIFFS.maxTurnsPerSession)) rmSync(join(dir, old.n), { recursive: true, force: true });
  }
}
