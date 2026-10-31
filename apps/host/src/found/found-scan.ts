import { open, opendir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { FOUND_FOLDERS, type FoundConfig } from '@idx/protocol/config-found-folders';

/**
 * IDX-725: the read-only folder walk behind Found folders. It lists directories (never a file's content except the tiny `.git` file of a
 * linked worktree), never follows a symlink (so a loop cannot trap it), never enters a dot-folder, an excluded name or a huge folder, and
 * calls `hooks.pause()` every `walk.dirsPerTick` directories so the host stays responsive. A folder that holds a `.git` or a project
 * manifest is a candidate and is not entered further, so a repo's own tree (and its monorepo packages) never floods the list.
 */

const W = FOUND_FOLDERS.walk;

export type FoundKind = 'repo' | 'worktree' | 'folder';
export interface Candidate {
  /** The real path of the folder. */
  path: string;
  kind: FoundKind;
  /** For a linked worktree: the main checkout it belongs to (null = unknown, or a bare repo). */
  mainPath: string | null;
  /** For a linked worktree: its branch, read from the worktree's HEAD file. */
  branch: string | null;
}

export interface ScanHooks {
  /** Called every `dirsPerTick` directories: the service yields, waits out a busy Mac and checks the switch here. */
  pause(): Promise<void>;
  stopped(): boolean;
}

export interface ScanOutcome {
  candidates: Candidate[];
  dirsListed: number;
  /** Stopped at `maxDirs` or `maxFolders`. */
  partial: boolean;
  skippedHuge: number;
  /** The walk was stopped from outside (the switch moved to Off, or the host is closing): the result must not be used to prune the cache. */
  aborted: boolean;
}

export const expandHome = (p: string, home: string): string => (p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p);

/** A name (any depth) or a whole path (a line starting with `/` or `~`) that is never entered. */
export function makeExcluder(excludes: readonly string[], home: string): (name: string, full: string) => boolean {
  const names = new Set<string>(); const paths: string[] = [];
  for (const raw of excludes) {
    const e = raw.trim();
    if (!e) continue;
    if (e.startsWith('/') || e.startsWith('~')) paths.push(resolve(expandHome(e, home)).replace(/[\\/]+$/, ''));
    else names.add(e);
  }
  return (name, full) => names.has(name) || paths.some((p) => full === p || full.startsWith(p + sep));
}

export const underPath = (path: string, prefix: string): boolean => path === prefix || path.startsWith(prefix.endsWith(sep) ? prefix : prefix + sep);

interface Listing { names: Set<string>; dirs: string[]; gitIsDir: boolean; gitIsFile: boolean; huge: boolean }

/** One capped directory listing. Symlinks are not directories here (a Dirent is lstat-based): they are never entered. */
async function listDir(dir: string): Promise<Listing | null> {
  try {
    const d = await opendir(dir);
    const names = new Set<string>(); const dirs: string[] = [];
    let gitIsDir = false; let gitIsFile = false; let n = 0; let huge = false;
    try {
      for await (const e of d) {
        if (n >= W.hugeDirEntries) { huge = true; break; }
        n++;
        names.add(e.name);
        if (e.name === '.git') { gitIsDir = e.isDirectory(); gitIsFile = e.isFile(); }
        else if (e.isDirectory()) dirs.push(e.name);
      }
    } finally { await d.close().catch(() => undefined); }
    return { names, dirs, gitIsDir, gitIsFile, huge };
  } catch { return null; }
}

async function readSmall(file: string, bytes: number): Promise<string | null> {
  try {
    const fh = await open(file, 'r');
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await fh.read(buf, 0, bytes, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally { await fh.close(); }
  } catch { return null; }
}

export type GitLink = { type: 'worktree'; mainPath: string | null; branch: string | null } | { type: 'submodule' } | { type: 'unknown' };

/** What a `.git` FILE says: a linked worktree of another checkout (and its branch), a submodule, or something unreadable. Reads the file and the worktree's HEAD only. */
export async function readGitLink(dir: string): Promise<GitLink> {
  const text = await readSmall(join(dir, '.git'), W.gitFileBytes);
  const m = text === null ? null : /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (!m) return { type: 'unknown' };
  const gitdir = resolve(dir, m[1]!);
  if (/[\\/]\.git[\\/]modules[\\/]/.test(gitdir)) return { type: 'submodule' };
  const wt = /^(.*)[\\/]worktrees[\\/][^\\/]+$/.exec(gitdir);
  if (!wt) return { type: 'unknown' };
  const common = wt[1]!;
  const base = common.split(/[\\/]/).pop();
  let mainPath: string | null = null;
  if (base === '.git') {
    const parent = resolve(common, '..');
    try { mainPath = await realpath(parent); } catch { mainPath = null; }
  }
  const head = await readSmall(join(gitdir, 'HEAD'), W.gitHeadBytes);
  const b = head === null ? null : /^ref:\s*refs\/heads\/(.+?)\s*$/m.exec(head);
  return { type: 'worktree', mainPath, branch: b ? b[1]! : null };
}

const hasManifest = (names: Set<string>): boolean => FOUND_FOLDERS.manifests.some((m) => names.has(m)) || [...names].some((n) => n.endsWith('.xcodeproj') || n.endsWith('.xcworkspace'));

/** Is this one folder a candidate? Null = no (or a submodule). */
async function candidateOf(path: string, l: Listing): Promise<Candidate | null> {
  if (l.gitIsDir) return { path, kind: 'repo', mainPath: null, branch: null };
  if (l.gitIsFile) {
    const link = await readGitLink(path);
    if (link.type === 'worktree') return { path, kind: 'worktree', mainPath: link.mainPath, branch: link.branch };
    if (link.type === 'submodule') return null;
    return { path, kind: 'repo', mainPath: null, branch: null };
  }
  if (!l.huge && hasManifest(l.names)) return { path, kind: 'folder', mainPath: null, branch: null };
  return null;
}

/** A folder named by a CLI's history: a directory on disk, classified like any other. Null = not a directory (or gone). A plain folder with no git or manifest still counts (the CLI worked there). */
export async function classifyPath(path: string): Promise<Candidate | null> {
  if (!isAbsolute(path)) return null;
  let real: string;
  try { real = await realpath(path); if (!(await stat(real)).isDirectory()) return null; } catch { return null; }
  const l = await listDir(real);
  if (!l) return null;
  return (await candidateOf(real, l)) ?? { path: real, kind: 'folder', mainPath: null, branch: null };
}

/**
 * A folder named by a CLI: its own checkout if it is one; else the nearest enclosing git checkout (a CLI started in `repo/apps/web` worked in `repo`),
 * stopping at `stopAt` (the home folder) and after a few levels; else the folder itself (manifest or plain). Null = gone / not a directory.
 */
export async function resolveCliFolder(path: string, stopAt: string): Promise<Candidate | null> {
  const own = await classifyPath(path);
  if (!own) return null;
  if (own.kind !== 'folder') return own;
  let cur = own.path;
  const inside = underPath(own.path, stopAt);
  for (let i = 0; i < 6; i++) {
    const parent = resolve(cur, '..');
    if (parent === cur || parent === stopAt || (inside ? !underPath(parent, stopAt) : parent.split(sep).length < 3)) break;
    cur = parent;
    const l = await listDir(cur);
    if (!l) break;
    if (l.gitIsDir || l.gitIsFile) { const c = await candidateOf(cur, l); if (c) return c; }
  }
  return own;
}

/** The walk. Roots that do not exist are skipped. Same real folder reached twice (overlapping roots) is listed once. */
export async function scanTree(cfg: FoundConfig, home: string, hooks: ScanHooks): Promise<ScanOutcome> {
  const exclude = makeExcluder(cfg.excludes, home);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  let dirsListed = 0; let skippedHuge = 0; let partial = false; let aborted = false;
  let realHome = home;
  try { realHome = await realpath(home); } catch { /* keep as given */ }
  const queue: Array<{ path: string; depth: number; root: boolean }> = [];
  let qi = 0;
  for (const r of cfg.roots) {
    const p = resolve(expandHome(r, home));
    try { const real = await realpath(p); if ((await stat(real)).isDirectory()) queue.push({ path: real, depth: 0, root: true }); } catch { /* missing root */ }
  }
  let sinceTick = 0;
  while (qi < queue.length) {
    if (hooks.stopped()) { aborted = true; break; }
    if (dirsListed >= W.maxDirs || out.length >= W.maxFolders) { partial = true; break; }
    const { path, depth, root } = queue[qi++]!;
    if (seen.has(path)) continue;
    seen.add(path);
    if (++sinceTick >= W.dirsPerTick) { sinceTick = 0; await hooks.pause(); if (hooks.stopped()) { aborted = true; break; } }
    const l = await listDir(path);
    dirsListed++;
    if (!l) continue;
    if (l.huge) skippedHuge++;
    // A root that is the home folder is never a folder of its own; any other folder, root or not, is a candidate if it looks like a project.
    const isHome = root && path === realHome;
    if (!isHome) {
      const c = await candidateOf(path, l);
      if (c) { out.push(c); continue; }
    }
    if (l.huge || depth >= cfg.depth) continue;
    for (const name of l.dirs.sort()) {
      if (name.startsWith('.')) continue;
      const full = join(path, name);
      if (exclude(name, full)) continue;
      queue.push({ path: full, depth: depth + 1, root: false });
    }
  }
  return { candidates: out, dirsListed, partial, skippedHuge, aborted };
}
