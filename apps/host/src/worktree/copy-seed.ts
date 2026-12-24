import { constants, copyFileSync, mkdirSync, type Dirent } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { WORKTREE_TASK, byteText, effectivePatterns, pathMatches, safeCopyRel, skippedPath, skipDirectory } from '@idx/protocol/config-worktree';

const W = WORKTREE_TASK;

export type SeedGit = (cwd: string, args: readonly string[]) => Promise<string>;

export interface SeedReport {
  copied: string[];
  warning: string | null;
}

/** `git status --porcelain=v1 -z --no-renames`: one `XY PATH` record, split on NUL. */
export function parsePorcelainZ(raw: string): { x: string; y: string; path: string }[] {
  const out: { x: string; y: string; path: string }[] = [];
  for (const rec of raw.split('\0')) {
    if (rec.length < 4) continue;
    const path = safeCopyRel(rec.slice(3));
    if (!path) continue;
    out.push({ x: rec[0]!, y: rec[1]!, path });
  }
  return out;
}

/**
 * APFS clone when the volume allows it, a normal copy otherwise (`COPYFILE_FICLONE` does both in one call).
 * IDX-1601: this used to start a `cp -c` process per file and wait for it on the host's thread (7 ms each on a busy Mac, up to 4000 files).
 */
export function cloneFile(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest, constants.COPYFILE_FICLONE);
}

/** The same without holding the host's thread: the file is copied on the thread pool. */
export async function cloneFileAsync(src: string, dest: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(src, dest, constants.COPYFILE_FICLONE);
}

interface Budget {
  used: number;
  max: number;
  skipped: string[];
  seen: number;
  capped: boolean;
  /** A copy that is made again: what its branch or its kept files already hold is never written over. */
  onlyMissing?: boolean;
}

async function patternsFrom(source: string, projectPath: string | undefined): Promise<readonly string[]> {
  for (const root of [source, projectPath]) {
    if (!root) continue;
    try {
      return effectivePatterns(await readFile(join(root, ...W.seed.includeFile.split('/')), 'utf8'));
    } catch { /* this root has no list */ }
  }
  return effectivePatterns(null);
}

async function kindOf(abs: string): Promise<'file' | 'dir' | 'link' | 'missing'> {
  try {
    const st = await lstat(abs);
    if (st.isSymbolicLink()) return 'link';
    if (st.isDirectory()) return 'dir';
    if (st.isFile()) return 'file';
  } catch { /* missing */ }
  return 'missing';
}

async function copyOne(source: string, dest: string, rel: string, budget: Budget, copied: Set<string>): Promise<void> {
  if (copied.has(rel) || budget.capped) return;
  const src = join(source, rel);
  const st = await kindOf(src);
  if (st !== 'file') return;
  if (budget.onlyMissing && (await kindOf(join(dest, rel))) !== 'missing') return;
  let size = 0;
  try { size = (await lstat(src)).size; } catch { return; }
  if (size > budget.max - budget.used) { budget.skipped.push(rel); return; }
  if (budget.seen >= W.seed.maxFiles) { budget.capped = true; return; }
  budget.seen += 1;
  budget.used += size;
  await cloneFileAsync(src, join(dest, rel));
  copied.add(rel);
}

const HEAVY = new Set<string>(W.reclaimNames);

async function walkDir(source: string, dest: string, rel: string, patterns: readonly string[], budget: Budget, copied: Set<string>, matchOnly: boolean, depth: number): Promise<void> {
  if (budget.capped || depth > W.seed.walkDepth) return;
  let entries: Dirent[];
  try { entries = await readdir(rel ? join(source, rel) : source, { withFileTypes: true }); } catch { return; }
  const heavy = HEAVY.has(rel.split('/').pop() ?? '');
  const dirs: { name: string; rel: string }[] = [];
  for (const e of entries) {
    if (budget.capped) return;
    if (e.name === '.git' || e.isSymbolicLink()) continue;
    const child = rel ? `${rel}/${e.name}` : e.name;
    const safe = safeCopyRel(child);
    if (!safe) continue;
    if (e.isDirectory()) {
      if (skipDirectory(e.name, rel, patterns)) continue;
      dirs.push({ name: e.name, rel: safe });
      continue;
    }
    if (!e.isFile()) continue;
    if (heavy) {
      budget.seen += 1;
      if (budget.seen > W.seed.maxFiles) { budget.capped = true; return; }
    }
    if (skippedPath(safe, patterns)) continue;
    if (matchOnly && !patterns.some((p) => pathMatches(safe, p))) continue;
    await copyOne(source, dest, safe, budget, copied);
  }
  for (const d of dirs) await walkDir(source, dest, d.rel, patterns, budget, copied, matchOnly, depth + 1);
}

async function place(source: string, dest: string, rel: string, patterns: readonly string[], budget: Budget, copied: Set<string>, matchOnly: boolean): Promise<void> {
  if (skippedPath(rel, patterns)) return;
  const st = await kindOf(join(source, rel));
  if (st === 'link' || st === 'missing') return;
  if (st === 'dir') {
    const name = rel.split('/').pop() ?? rel;
    const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    if (skipDirectory(name, parent, patterns)) return;
    await walkDir(source, dest, rel, patterns, budget, copied, matchOnly, 1);
    return;
  }
  if (matchOnly && !patterns.some((p) => pathMatches(rel, p))) return;
  await copyOne(source, dest, rel, budget, copied);
}

async function copyIncludeFile(source: string, dest: string, projectPath: string | undefined, copied: Set<string>): Promise<void> {
  const rel = W.seed.includeFile;
  if (copied.has(rel) || skippedPath(rel, [])) return;
  const candidates = [join(source, ...rel.split('/'))];
  if (projectPath && projectPath !== source) candidates.push(join(projectPath, ...rel.split('/')));
  for (const src of candidates) {
    if ((await kindOf(src)) !== 'file') continue;
    await cloneFileAsync(src, join(dest, ...rel.split('/')));
    copied.add(rel);
    return;
  }
}

/**
 * Overlay the source folder's unsaved work onto a copy that already matches its HEAD.
 * Tracked edits and untracked files come first. Ignored files come only when the include list names them.
 * Installs and build output stay out unless a pattern names that directory. Nothing is committed.
 */
export async function seedCopy(git: SeedGit, source: string, dest: string, opts?: { maxBytes?: number; projectPath?: string }): Promise<SeedReport> {
  const patterns = await patternsFrom(source, opts?.projectPath);
  const budget: Budget = { used: 0, max: opts?.maxBytes ?? W.seed.maxBytes, skipped: [], seen: 0, capped: false };
  const copied = new Set<string>();
  const status = await git(source, ['status', '--porcelain=v1', '-z', '--no-renames']);
  const entries = parsePorcelainZ(status);
  const tracked = entries.filter((e) => !(e.x === '?' && e.y === '?'));
  const untracked = entries.filter((e) => e.x === '?' && e.y === '?');
  for (const e of tracked) {
    if ((await kindOf(join(source, e.path))) === 'missing' && (e.x === 'D' || e.y === 'D') && !skippedPath(e.path, patterns)) {
      try { await rm(join(dest, e.path), { force: true }); } catch { /* already gone */ }
    }
  }
  for (const e of tracked) await place(source, dest, e.path, patterns, budget, copied, false);
  for (const e of untracked) await place(source, dest, e.path, patterns, budget, copied, false);
  await copyIncludeFile(source, dest, opts?.projectPath, copied);
  await walkDir(source, dest, '', patterns, budget, copied, true, 0);
  const warning = budget.skipped.length > 0
    ? W.seed.overCap(budget.skipped.length, byteText(budget.max), budget.skipped)
    : budget.capped ? W.seed.tooMany : null;
  return { copied: [...copied], warning };
}

/** ticket 1968: a copy made again gets the listed files (`.env`, the include file's lines) it does not have. Nothing else from the folder. */
export async function seedIncluded(source: string, dest: string): Promise<void> {
  const patterns = await patternsFrom(source, source);
  const budget: Budget = { used: 0, max: W.seed.maxBytes, skipped: [], seen: 0, capped: false, onlyMissing: true };
  await walkDir(source, dest, '', patterns, budget, new Set(), true, 0);
}
