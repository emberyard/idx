import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, join, resolve, sep } from 'node:path';
import { DIFFS } from '@idx/protocol/config';
import { REVIEW, SHIP_ALLOW } from '@idx/protocol/config-review';
import { assertShipGit } from '@idx/protocol/ship-allow';
import { GUARD_UNKNOWN, gitReadEnv, guardArgs } from '../git/safe-git.js';

/**
 * IDX-1166 lane B: the reads of the "since last commit" scope. Review only READS git: every command is checked by the shared
 * allow-list matcher (`assertShipGit`, spec section 7) before it runs, so a verb that is not on the list throws and nothing starts.
 * Nothing here writes to the repository (no add, no apply, no reset): the files themselves are changed by `applyOps`.
 */

export interface GitOut { code: number; stdout: Buffer }

export async function gitRead(cwd: string, args: readonly string[], maxBuffer: number = DIFFS.gitStatusMaxBytes): Promise<GitOut> {
  assertShipGit(args);
  const env = await gitReadEnv(cwd, { ...process.env, ...SHIP_ALLOW.git.env });
  if (env === null) return { code: GUARD_UNKNOWN, stdout: Buffer.from('') };
  return new Promise((done) => {
    execFile('git', guardArgs(args), { cwd, encoding: 'buffer', maxBuffer, timeout: DIFFS.gitTimeoutMs, env, windowsHide: true }, (err, stdout) => {
      const code = err === null ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1;
      done({ code, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from('') });
    });
  });
}

const text = (o: GitOut): string => o.stdout.toString('utf8').trim();

export interface RepoInfo { top: string; head: string | null }

/** The folder's git settings could not be checked, so git was not started (IDX-1411). Not "not a git folder", not "too large". */
export class GitCouldNotCheck extends Error {
  constructor() { super(REVIEW.copy.scopeDisabled.couldNotCheck); this.name = 'GitCouldNotCheck'; }
}

/** The repository the folder is in (null: not a git folder) and its HEAD commit (null: no commit yet). */
export async function repoInfo(cwd: string): Promise<RepoInfo | null> {
  const top = await gitRead(cwd, ['rev-parse', '--show-toplevel'], DIFFS.gitLineMaxBytes);
  if (top.code === GUARD_UNKNOWN) throw new GitCouldNotCheck();
  if (top.code !== 0 || text(top) === '') return null;
  let topDir = text(top);
  try { topDir = realpathSync(topDir); } catch { /* keep what git said */ }
  const head = await gitRead(topDir, ['rev-parse', '--verify', '-q', 'HEAD'], DIFFS.gitLineMaxBytes);
  return { top: topDir, head: head.code === 0 ? text(head) : null };
}

export type EntryKind = 'untracked' | 'added' | 'modified' | 'deleted' | 'renamed' | 'conflict';
export interface StatusEntry {
  /** Relative to the repository top, `/` separated. */
  path: string;
  oldPath?: string | undefined;
  kind: EntryKind;
  /** In the index (staged) as well. */
  staged: boolean;
}

/** `git status` as entries (repository-relative). Copies count as added; unmerged paths are `conflict`. */
export async function statusEntries(top: string): Promise<StatusEntry[]> {
  const r = await gitRead(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (r.code === GUARD_UNKNOWN) throw new GitCouldNotCheck();
  if (r.code !== 0) throw new Error('git status failed');
  const parts = r.stdout.toString('utf8').split('\0');
  const out: StatusEntry[] = [];
  for (const e of parts) {
    if (e.length < 4) continue;
    const x = e[0]!;
    const y = e[1]!;
    const path = e.slice(3);
    if (x === '?' && y === '?') out.push({ path, kind: 'untracked', staged: false });
    else if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) out.push({ path, kind: 'conflict', staged: true });
    else if (x === 'A') out.push({ path, kind: 'added', staged: true });
    else if (x === 'D' || y === 'D') out.push({ path, kind: 'deleted', staged: x === 'D' });
    else if (x === 'M' || y === 'M' || x === 'T' || y === 'T') out.push({ path, kind: 'modified', staged: x !== ' ' });
  }
  return out;
}

/**
 * IDX-1349: `fn` over `items`, at most `limit` at a time, results in the items' order. The reads of one review are independent git
 * processes; one after another they were the whole wait of the Changes pane.
 */
export async function mapInOrder<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]!, i); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** The file as git has it at HEAD (bytes untouched by any filter), its mode, or why not. */
export async function headBlob(top: string, rel: string): Promise<{ bytes: Buffer; mode: number } | 'missing' | 'too_large'> {
  const spec = `HEAD:${rel.split(sep).join('/')}`;
  // IDX-1349: both reads at once (the mode read is cheap and simply unused when the blob is missing or too large).
  const [shown, ls] = await Promise.all([
    gitRead(top, ['show', spec], DIFFS.maxFileBytes + 1),
    gitRead(top, ['ls-files', '-s', '--', rel.split(sep).join('/')], DIFFS.gitLineMaxBytes),
  ]);
  if (shown.code === GUARD_UNKNOWN) throw new GitCouldNotCheck();
  if (shown.code !== 0) {
    // Over the cap the process is killed (code -1 / signal); a real "not in HEAD" is exit 128 with nothing on stdout.
    return shown.code === REVIEW.host.gitMissingExitCode ? 'missing' : 'too_large';
  }
  if (shown.stdout.length > DIFFS.maxFileBytes) return 'too_large';
  // `ls-files -s` shows the index; HEAD's mode is the same unless the index differs, which the byte compare covers. Only the exec bit matters.
  const exec = /^100755 /.test(text(ls));
  return { bytes: shown.stdout, mode: exec ? REVIEW.host.executableFileMode : REVIEW.host.plainFileMode };
}

/** Paths marked `linguist-generated` in `.gitattributes` (a repository-relative list in, the generated ones out). */
export async function generatedByAttribute(top: string, paths: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (paths.length === 0) return out;
  const r = await gitRead(top, ['check-attr', '-z', 'linguist-generated', '--', ...paths], DIFFS.gitStatusMaxBytes);
  if (r.code !== 0) return out;
  const f = r.stdout.toString('utf8').split('\0');
  for (let i = 0; i + 2 < f.length; i += 3) if (f[i + 2] === 'set' || f[i + 2] === 'true') out.add(f[i]!);
  return out;
}

/**
 * A repository-relative path as the chat's folder shows it, or null when it is outside that folder.
 * Both sides are real paths: a project stored as `/tmp/...` and a git top of `/private/tmp/...` are the same folder on macOS.
 */
export function relativeToFolder(top: string, folder: string, repoRel: string): string | null {
  let base = resolve(folder);
  try { base = realpathSync(base); } catch { /* a folder that is gone keeps the path it was given */ }
  let root = top;
  try { root = realpathSync(top); } catch { /* keep what git reported */ }
  const rel = relative(base, join(root, repoRel));
  return rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : rel.split(sep).join('/');
}
