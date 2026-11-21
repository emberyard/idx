import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, type Dirent } from 'node:fs';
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

/** APFS clone when the volume allows it (`cp -c`); a normal copy otherwise. */
export function cloneFile(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    execFileSync('cp', ['-c', src, dest], { timeout: 60_000, stdio: 'ignore' });
  } catch {
    copyFileSync(src, dest);
  }
}

interface Budget {
  used: number;
  max: number;
  skipped: string[];
  seen: number;
  capped: boolean;
}

function patternsFrom(source: string, projectPath: string | undefined): readonly string[] {
  for (const root of [source, projectPath]) {
    if (!root) continue;
    try {
      return effectivePatterns(readFileSync(join(root, ...W.seed.includeFile.split('/')), 'utf8'));
    } catch { /* this root has no list */ }
  }
  return effectivePatterns(null);
}

function kindOf(abs: string): 'file' | 'dir' | 'link' | 'missing' {
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) return 'link';
    if (st.isDirectory()) return 'dir';
    if (st.isFile()) return 'file';
  } catch { /* missing */ }
  return 'missing';
}

function copyOne(source: string, dest: string, rel: string, budget: Budget, copied: Set<string>): void {
  if (copied.has(rel) || budget.capped) return;
  const src = join(source, rel);
  const st = kindOf(src);
  if (st !== 'file') return;
  let size = 0;
  try { size = lstatSync(src).size; } catch { return; }
  if (size > budget.max - budget.used) { budget.skipped.push(rel); return; }
  if (budget.seen >= W.seed.maxFiles) { budget.capped = true; return; }
  budget.seen += 1;
  budget.used += size;
  cloneFile(src, join(dest, rel));
  copied.add(rel);
}

const HEAVY = new Set<string>(W.reclaimNames);

function walkDir(source: string, dest: string, rel: string, patterns: readonly string[], budget: Budget, copied: Set<string>, matchOnly: boolean, depth: number): void {
  if (budget.capped || depth > W.seed.walkDepth) return;
  let entries: Dirent[];
  try { entries = readdirSync(rel ? join(source, rel) : source, { withFileTypes: true }); } catch { return; }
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
    copyOne(source, dest, safe, budget, copied);
  }
  for (const d of dirs) walkDir(source, dest, d.rel, patterns, budget, copied, matchOnly, depth + 1);
}

function place(source: string, dest: string, rel: string, patterns: readonly string[], budget: Budget, copied: Set<string>, matchOnly: boolean): void {
  if (skippedPath(rel, patterns)) return;
  const st = kindOf(join(source, rel));
  if (st === 'link' || st === 'missing') return;
  if (st === 'dir') {
    const name = rel.split('/').pop() ?? rel;
    const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    if (skipDirectory(name, parent, patterns)) return;
    walkDir(source, dest, rel, patterns, budget, copied, matchOnly, 1);
    return;
  }
  if (matchOnly && !patterns.some((p) => pathMatches(rel, p))) return;
  copyOne(source, dest, rel, budget, copied);
}

function copyIncludeFile(source: string, dest: string, projectPath: string | undefined, copied: Set<string>): void {
  const rel = W.seed.includeFile;
  if (copied.has(rel) || skippedPath(rel, [])) return;
  const candidates = [join(source, ...rel.split('/'))];
  if (projectPath && projectPath !== source) candidates.push(join(projectPath, ...rel.split('/')));
  for (const src of candidates) {
    if (kindOf(src) !== 'file') continue;
    cloneFile(src, join(dest, ...rel.split('/')));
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
  const patterns = patternsFrom(source, opts?.projectPath);
  const budget: Budget = { used: 0, max: opts?.maxBytes ?? W.seed.maxBytes, skipped: [], seen: 0, capped: false };
  const copied = new Set<string>();
  const status = await git(source, ['status', '--porcelain=v1', '-z', '--no-renames']);
  const entries = parsePorcelainZ(status);
  const tracked = entries.filter((e) => !(e.x === '?' && e.y === '?'));
  const untracked = entries.filter((e) => e.x === '?' && e.y === '?');
  for (const e of tracked) {
    if (kindOf(join(source, e.path)) === 'missing' && (e.x === 'D' || e.y === 'D') && !skippedPath(e.path, patterns)) {
      try { rmSync(join(dest, e.path), { force: true }); } catch { /* already gone */ }
    }
  }
  for (const e of tracked) place(source, dest, e.path, patterns, budget, copied, false);
  for (const e of untracked) place(source, dest, e.path, patterns, budget, copied, false);
  copyIncludeFile(source, dest, opts?.projectPath, copied);
  walkDir(source, dest, '', patterns, budget, copied, true, 0);
  const warning = budget.skipped.length > 0
    ? W.seed.overCap(budget.skipped.length, byteText(budget.max), budget.skipped)
    : budget.capped ? W.seed.tooMany : null;
  return { copied: [...copied], warning };
}
