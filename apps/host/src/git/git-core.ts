import { createHash } from 'node:crypto';
import { GUARD_REFUSED, GUARD_UNKNOWN } from './safe-git.js';
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, sep, parse } from 'node:path';
import { DIFFS } from '@idx/protocol/config';
import { SHIP_HOST } from '@idx/protocol/config-review';
import { conflict } from '../errors.js';
import type { ShipRunner } from './git-run.js';

/**
 * IDX-1166 lane C: the git reads both ship services share, all through `ShipRunner` (so the allow-list). Read-only: nothing here changes
 * a repository.
 */

export interface Repo {
  /** The repository's top folder (real path). */
  top: string;
  /** The chat's folder (real path); the repository contains it. */
  folder: string;
  head: string | null;
}

export type EntryKind = 'untracked' | 'added' | 'modified' | 'deleted' | 'conflict';
export interface StatusEntry {
  /** Relative to the chat's folder, `/` separated. */
  path: string;
  kind: EntryKind;
  staged: boolean;
}

const real = (p: string): string => { try { return realpathSync(p); } catch { return resolve(p); } };

/** Repository-relative to folder-relative; null when the path is outside the chat's folder. */
export function folderRel(top: string, folder: string, repoRel: string): string | null {
  const abs = join(top, repoRel);
  const rel = relative(folder, abs);
  return rel === '' || rel === '..' || rel.startsWith(`..${sep}`) ? null : rel.split(sep).join('/');
}

export class GitCore {
  constructor(readonly runner: ShipRunner) {}

  /** The repository the chat's folder is in. Throws plain words when it is not a git folder, or the "repository" is the person's whole home folder or a disk root. */
  async repo(cwd: string): Promise<Repo> {
    const folder = real(cwd);
    const top = await this.runner.git(folder, ['rev-parse', '--show-toplevel']);
    if (top.code === GUARD_UNKNOWN) throw conflict(SHIP_HOST.copy.settingsUnchecked);
    if (top.code === GUARD_REFUSED) throw conflict(SHIP_HOST.copy.ownProgram);
    if (top.code !== 0 || top.stdout.trim() === '') throw conflict(SHIP_HOST.copy.notGit);
    const topReal = real(top.stdout.trim());
    // A project folder with no repository of its own would otherwise find an outer one (a repository at ~, or at /): never commit in that.
    if (topReal === real(homedir()) || topReal === parse(topReal).root) throw conflict(SHIP_HOST.copy.notGit);
    const inside = relative(topReal, folder);
    if (inside === '..' || inside.startsWith(`..${sep}`)) throw conflict(SHIP_HOST.copy.notGit);
    const head = await this.runner.git(folder, ['rev-parse', '--verify', '-q', 'HEAD']);
    return { top: topReal, folder, head: head.code === 0 && head.stdout.trim() !== '' ? head.stdout.trim() : null };
  }

  /** The branch HEAD is on; null = detached (or unborn with no name). */
  async branch(folder: string): Promise<string | null> {
    const r = await this.runner.git(folder, ['symbolic-ref', '--short', '-q', 'HEAD']);
    return r.code === 0 && r.stdout.trim() !== '' ? r.stdout.trim() : null;
  }

  /** The remote's default branch (`origin/HEAD`), or null when it is not known. */
  async defaultBranch(folder: string): Promise<string | null> {
    const r = await this.runner.git(folder, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']);
    const v = r.code === 0 ? r.stdout.trim() : '';
    return v.startsWith('origin/') ? v.slice('origin/'.length) : v === '' ? null : v;
  }

  async remoteUrl(folder: string): Promise<string | null> {
    const r = await this.runner.git(folder, ['remote', 'get-url', 'origin']);
    return r.code === 0 && r.stdout.trim() !== '' ? r.stdout.trim() : null;
  }

  /** `git status` as entries relative to the chat's folder; files outside it are left out. */
  async status(repo: Repo): Promise<StatusEntry[]> {
    const r = await this.runner.git(repo.top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], { maxBytes: DIFFS.gitStatusMaxBytes });
    if (r.code !== 0) throw conflict(SHIP_HOST.copy.notGit);
    const out: StatusEntry[] = [];
    for (const e of r.stdout.split('\0')) {
      if (e.length < 4) continue;
      const x = e[0]!;
      const y = e[1]!;
      const path = folderRel(repo.top, repo.folder, e.slice(3));
      if (path === null) continue;
      if (x === '?' && y === '?') out.push({ path, kind: 'untracked', staged: false });
      else if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) out.push({ path, kind: 'conflict', staged: true });
      else if (x === 'A') out.push({ path, kind: 'added', staged: true });
      else if (x === 'D' || y === 'D') out.push({ path, kind: 'deleted', staged: x === 'D' });
      else if (x === 'M' || y === 'M' || x === 'T' || y === 'T') out.push({ path, kind: 'modified', staged: x !== ' ' });
    }
    return out;
  }

  /** Counts of added and removed lines per path (folder-relative) for tracked changes against HEAD (staged and not). Binary files count 0. */
  async numstat(repo: Repo): Promise<Map<string, { add: number; del: number }>> {
    const out = new Map<string, { add: number; del: number }>();
    const r = await this.runner.git(repo.top, ['diff', repo.head === null ? '--cached' : 'HEAD', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv'], { maxBytes: DIFFS.gitStatusMaxBytes });
    if (r.code !== 0) return out;
    for (const rec of r.stdout.split('\0')) {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(rec);
      if (!m) continue;
      const path = folderRel(repo.top, repo.folder, m[3]!);
      if (path !== null) out.set(path, { add: m[1] === '-' ? 0 : Number(m[1]), del: m[2] === '-' ? 0 : Number(m[2]) });
    }
    return out;
  }

  /** Whether `sha` is reachable from any remote-tracking branch (pushed, by IDX or by hand). */
  async pushed(folder: string, sha: string): Promise<boolean> {
    const r = await this.runner.git(folder, ['log', '-1', '--format=%H', sha, '--not', '--remotes']);
    return r.code === 0 && r.stdout.trim() === '';
  }

  /** Whether `git config` knows a name and email for this folder (or the environment names them). */
  async identity(folder: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<boolean> {
    const name = (await this.runner.git(folder, ['config', '--get', 'user.name'])).stdout.trim() !== '' || (env.GIT_AUTHOR_NAME ?? '') !== '';
    const mail = (await this.runner.git(folder, ['config', '--get', 'user.email'])).stdout.trim() !== '' || (env.GIT_AUTHOR_EMAIL ?? '') !== '' || (env.EMAIL ?? '') !== '';
    return name && mail;
  }

  /** A short text that changes when the folder's files, index state, HEAD or branch change: what a plan is bound to. */
  async fingerprint(repo: Repo, extra: readonly string[] = []): Promise<string> {
    const h = createHash('sha256');
    const add = (s: string): void => { h.update(String(s.length)); h.update('\0'); h.update(s); h.update('\0'); };
    add(await this.branch(repo.folder) ?? '(detached)');
    add(repo.head ?? '');
    const st = await this.runner.git(repo.top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], { maxBytes: DIFFS.gitStatusMaxBytes });
    add(st.stdout);
    if (repo.head !== null) {
      const d = await this.runner.git(repo.top, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '--no-textconv'], { maxBytes: DIFFS.gitStatusMaxBytes * 4 });
      add(d.stdout);
    }
    for (const e of st.stdout.split('\0')) {
      if (!e.startsWith('?? ')) continue;
      try { const s = statSync(join(repo.top, e.slice(3))); add(`${e}:${s.size}:${Math.round(s.mtimeMs)}`); } catch { add(`${e}:gone`); }
    }
    for (const x of extra) add(x);
    return h.digest('hex');
  }
}
