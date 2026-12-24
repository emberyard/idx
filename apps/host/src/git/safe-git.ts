import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/**
 * IDX-1411: git run by the HOST inside a folder an agent can write to.
 *
 * An agent can write `<repo>/.git/config` or `.git/info/attributes` (the approval judge rates that as "inside the project"). Git then
 * runs the program named by `core.fsmonitor`, a `filter.*.clean` / `smudge`, a `diff.*.textconv` / `command`, `diff.external`, a merge
 * driver or the gpg program (log.showSignature), also inside submodules. When the host starts git, that program would run as the host.
 *
 * Every git the host starts in a project folder takes its environment from here. Settings go in through `GIT_CONFIG_COUNT/KEY/VALUE`
 * (they win over every config file and, unlike `-c`, pass the ship allow-list). Two levels:
 *  - `read`: questions only (status, blame, diff, log, rev-parse). Also drops the repo's hooks and the gpg programs.
 *  - `write`: the host commits, switches branches or adds worktrees; the person's own hooks stay.
 * Both drop every repo-local program driver, except the plain `git-lfs` and `git-crypt` command lines the person set up.
 *
 * FAIL CLOSED: the folder's drivers are listed with one config read. If that read fails, times out, overflows or lists too much, the
 * env is `null` and the caller must not start git (it answers "unknown"). Only "no match" (exit 1) means there is nothing to override.
 */

/**
 * `read`: questions only. `write`: stores or checks out file content (add, commit, switch, restore, stash, merge...): a folder-set filter or
 * signing program refuses. `sign`: stores no content but may sign (tag, every push: push.gpgSign can come from the folder): only a signing
 * program refuses. `plain`: moves refs without storing content or signing (update-ref, notes, gc, gh pr create, reset --soft alone): neither
 * refuses, and signing is switched off in the environment.
 */
export type GitGuardLevel = 'read' | 'write' | 'sign' | 'plain';

/** Keys that start a program and have no use when the host asks or commits. */
const BASE_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['core.pager', 'cat'],
  ['core.editor', 'true'],
  ['protocol.ext.allow', 'never'],
  ['diff.external', ''],
  ['log.showSignature', 'false'],
];
/** Level `plain` never signs: whatever the folder says, push signing is off and the gpg programs are blank. */
const PLAIN_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['push.gpgSign', 'false'],
  ['gpg.program', ''],
  ['gpg.ssh.program', ''],
  ['gpg.x509.program', ''],
];
const READ_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['core.hooksPath', '/dev/null'],
  ['gpg.program', ''],
  ['gpg.ssh.program', ''],
  ['gpg.x509.program', ''],
  ['diff.ignoreSubmodules', 'all'],
  ['status.submoduleSummary', 'false'],
];

/** Environment variables that name a program for git to run. */
const DROP_ENV = ['GIT_EXTERNAL_DIFF', 'GIT_FSMONITOR', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_PROXY_COMMAND'] as const;

/** Config keys of the programs a driver runs (clean, smudge, textconv, ...). */
const DRIVER_KEY = /^(filter\..+\.(clean|smudge|process)|diff\..+\.(textconv|command)|merge\..+\.driver|mergetool\..+\.cmd|difftool\..+\.cmd)$/;
/** The only repo-local command lines taken as the person's own: git-lfs and git-crypt, exactly (a bare name or a standard install folder). */
const OWN_COMMAND = /^"?(?:(?:\/usr\/local\/bin|\/opt\/homebrew\/bin|\/usr\/bin|\/opt\/local\/bin)\/)?git-(?:lfs|crypt)"? (?:clean|smudge|filter-process|diff)(?: --skip)?(?: -- %f)?$/;
/** The one filter a write may meet: plain git-lfs, nothing else on the line. */
const LFS_ONLY = /^git-lfs (?:clean|smudge|filter-process)(?: --skip)?(?: -- %f)?$/;
const GPG_KEY = /^gpg\.(?:program|ssh\.program|x509\.program|ssh\.defaultkeycommand)$/;
const FILTER_KEY = /^filter\..+\.(?:clean|smudge|process)$/;
const TRUE_WORDS = new Set(['true', 'yes', 'on', '1']);
/** More drivers than this: refuse (the environment would grow without bound). */
const MAX_DRIVERS = 2048;
/** What git says when repository discovery fails: no local config is read. */
const NO_REPO = /not a git repository|invalid gitfile format|not a gitfile|unable to read gitfile|error opening '[^']*\.git'/i;
const LIST_MAX_BYTES = 4 << 20;
const LIST_TIMEOUT_MS = 5000;

function withConfig(base: NodeJS.ProcessEnv, extra: ReadonlyArray<readonly [string, string]>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const k of DROP_ENV) delete env[k];
  const start = Number.parseInt(env['GIT_CONFIG_COUNT'] ?? '', 10);
  let n = Number.isInteger(start) && start > 0 ? start : 0;
  for (const [k, v] of extra) {
    env[`GIT_CONFIG_KEY_${n}`] = k;
    env[`GIT_CONFIG_VALUE_${n}`] = v;
    n++;
  }
  env['GIT_CONFIG_COUNT'] = String(n);
  return env;
}

/** What the folder's own config names. `null` = could not tell (fail closed). */
export interface FolderPrograms {
  drivers: string[];
  /** The effective core.fsmonitor is the boolean true (git's built-in daemon): kept. */
  fsmonitorBuiltin: boolean;
  /** Filters the folder's own config sets that are not plain git-lfs: a write would store different bytes than the person's git. */
  ownFilters: string[];
  /** gpg.program, gpg.ssh.program, gpg.x509.program or gpg.ssh.defaultKeyCommand set by the folder's own config. */
  gpgPrograms: string[];
}

/**
 * Parses `git config --null --show-scope --get-regexp` output ("scope\0key\nvalue\0" per entry): the program drivers set by the
 * folder (not the person's global/system config), and whether the LAST core.fsmonitor value is the boolean true.
 * Returns null when the list is too long.
 */
export function parseFolderPrograms(raw: string): FolderPrograms | null {
  const keys = new Set<string>();
  const ownFilters = new Set<string>();
  const gpg = new Set<string>();
  let fsmonitor: string | null = null;
  const parts = raw.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i]!;
    const rec = parts[i + 1]!;
    const nl = rec.indexOf('\n');
    const key = nl < 0 ? rec : rec.slice(0, nl);
    const value = nl < 0 ? '' : rec.slice(nl + 1);
    if (key === 'core.fsmonitor') { fsmonitor = value.trim().toLowerCase(); continue; }
    if (scope !== 'local' && scope !== 'worktree' && scope !== 'command') continue;
    if (scope !== 'command' && FILTER_KEY.test(key) && !LFS_ONLY.test(value.trim())) ownFilters.add(key);
    if (scope !== 'command' && GPG_KEY.test(key) && value.trim() !== '') gpg.add(key);
    if (!DRIVER_KEY.test(key)) continue;
    if ((key.startsWith('filter.') || key.startsWith('diff.')) && OWN_COMMAND.test(value.trim())) continue;
    keys.add(key);
    if (keys.size > MAX_DRIVERS) return null;
  }
  return { drivers: [...keys], fsmonitorBuiltin: fsmonitor !== null && TRUE_WORDS.has(fsmonitor), ownFilters: [...ownFilters], gpgPrograms: [...gpg] };
}

/** Back-compat name used by tests: just the driver keys. */
export function foldersOwnDrivers(raw: string): string[] { return parseFolderPrograms(raw)?.drivers ?? []; }

// ---- the listing, cached only while the folder's config files are byte-for-byte unchanged ----

const cache = new Map<string, { key: string; value: Promise<FolderPrograms | null> }>();

/** The `.git` directory of `cwd` (walking up) and its common dir, or null. */
function gitDirsOf(cwd: string): { gitDir: string; common: string } | null {
  let dir = resolve(cwd);
  for (let i = 0; i < 64; i++) {
    const dot = join(dir, '.git');
    try {
      const st = statSync(dot);
      let gitDir = dot;
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
        if (!m) return null;
        gitDir = isAbsolute(m[1]!.trim()) ? m[1]!.trim() : resolve(dir, m[1]!.trim());
      }
      let common = gitDir;
      const cf = join(gitDir, 'commondir');
      if (existsSync(cf)) { const c = readFileSync(cf, 'utf8').trim(); common = isAbsolute(c) ? c : resolve(gitDir, c); }
      return { gitDir, common };
    } catch { /* not here */ }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

/** A key that changes whenever any config file that can hold a driver changes; null when that cannot be told (then nothing is cached). */
function configKey(cwd: string): string | null {
  const d = gitDirsOf(cwd);
  if (!d) return 'no-git-dir'; // no repo here: only the person's own config applies, and a repo made later is found by the next call
  const parts: string[] = [];
  for (const f of new Set([join(d.common, 'config'), join(d.gitDir, 'config.worktree'), join(d.common, 'config.worktree')])) {
    try {
      const st = statSync(f, { bigint: true });
      if (/^\s*\[\s*include/im.test(readFileSync(f, 'utf8'))) return null; // an include can pull in any file: not cached
      parts.push(`${f}:${st.mtimeNs}:${st.ctimeNs}:${st.size}:${st.ino}`); // ctime moves on any write, even one that sets the old mtime back
    } catch { parts.push(`${f}:none`); }
  }
  return parts.join('|');
}

function listFolderPrograms(cwd: string, base: NodeJS.ProcessEnv): Promise<FolderPrograms | null> {
  const key = configKey(cwd);
  if (key !== null) {
    const hit = cache.get(cwd);
    if (hit && hit.key === key) return hit.value;
  }
  const value = new Promise<FolderPrograms | null>((done) => {
    try {
      execFile('git', ['config', '--null', '--show-scope', '--get-regexp', '^((filter|diff|merge|mergetool|difftool)\\..*|core\\.fsmonitor|gpg\\.(program|ssh\\.program|x509\\.program|ssh\\.defaultkeycommand))$'], {
        cwd, env: base, timeout: LIST_TIMEOUT_MS, maxBuffer: LIST_MAX_BYTES, windowsHide: true,
      }, (err, stdout, stderr) => {
        if (err === null) { done(parseFolderPrograms(String(stdout))); return; }
        const none: FolderPrograms = { drivers: [], fsmonitorBuiltin: false, ownFilters: [], gpgPrograms: [] };
        // exit 1 = nothing matched. A folder git itself says is no repository (or has a broken .git file) loads no local config, and the real
        // command fails the same way: nothing to override. Everything else (git missing, timeout, output too big, bad config) = unknown.
        if ((err as { code?: unknown }).code === 1) { done(none); return; }
        done((err as { code?: unknown }).code === 128 && NO_REPO.test(String(stderr)) ? none : null);
      });
    } catch { done(null); }
  });
  if (key !== null) {
    if (cache.size > 64) cache.clear();
    cache.set(cwd, { key, value });
    // A failed listing is never kept: the next call asks again.
    void value.then((v) => { if (v === null && cache.get(cwd)?.value === value) cache.delete(cwd); });
  }
  return value;
}

/** An override for each program driver, `required=false` for each filter (a refused filter must not fail the command). */
function driverOverrides(p: FolderPrograms, level: GitGuardLevel): Array<readonly [string, string]> {
  const out: Array<readonly [string, string]> = [];
  const filters = new Set<string>();
  for (const k of p.drivers) {
    if (level !== 'read' && FILTER_KEY.test(k)) continue;
    out.push([k, '']);
    const m = /^filter\.(.+)\.(?:clean|smudge|process)$/.exec(k);
    if (m) filters.add(m[1]!);
  }
  // Reads only: a refused filter must not fail the command. A write never blanks a filter (it would store other bytes): content verbs refuse first, the others leave it set.
  if (level === 'read') for (const f of filters) out.push([`filter.${f}.required`, 'false']);
  // Anything but the boolean true (a program, or unset in this folder but set in a submodule) is switched off.
  if (!p.fsmonitorBuiltin) out.push(['core.fsmonitor', 'false']);
  return out;
}

/** Exit codes the callers see when the guard stopped a git before it started. */
export const GUARD_UNKNOWN = -2;
export const GUARD_REFUSED = -3;

export type GuardResult = { ok: true; env: NodeJS.ProcessEnv } | { ok: false; reason: 'unknown' | 'own-program' };

/**
 * The guard for a host git in `cwd`. `unknown`: the folder's programs could not be listed, so git must NOT be started (answer "could not
 * check"). `own-program` (write level only): the folder's own config sets a filter that is not plain git-lfs, or a signing program; a
 * host write would store other bytes than the person's git, so it is refused ("commit it in your terminal").
 * The person's own `core.fsmonitor=true` (git's built-in daemon) is kept; a program value, or none, is set to false.
 */
export async function gitGuard(cwd: string, base: NodeJS.ProcessEnv = process.env, level: GitGuardLevel = 'read'): Promise<GuardResult> {
  const programs = await listFolderPrograms(cwd, { ...base });
  if (programs === null) return { ok: false, reason: 'unknown' };
  if (level === 'write' && programs.ownFilters.length > 0) return { ok: false, reason: 'own-program' };
  if ((level === 'write' || level === 'sign') && programs.gpgPrograms.length > 0) return { ok: false, reason: 'own-program' };
  const extra = [...BASE_KEYS, ...(level === 'read' ? READ_KEYS : level === 'plain' ? PLAIN_KEYS : []), ...driverOverrides(programs, level)];
  // ticket 1915: no optional lock, so a `status` beside an agent's commit never takes index.lock. Writes still take the locks they need.
  return { ok: true, env: { ...withConfig(base, extra), GIT_OPTIONAL_LOCKS: '0' } };
}

/** The env, or `null` when git must not start (either reason). Read call sites answer "unknown" on null. */
export async function gitGuardEnvFor(cwd: string, base: NodeJS.ProcessEnv = process.env, level: GitGuardLevel = 'read'): Promise<NodeJS.ProcessEnv | null> {
  const g = await gitGuard(cwd, base, level);
  return g.ok ? g.env : null;
}

/** Verbs that only look (or only move refs and the network): they run at read level even from a runner that can also write. */
const READ_VERBS = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'rev-list', 'symbolic-ref', 'ls-files', 'ls-tree', 'cat-file', 'config', 'remote', 'branch', 'blame', 'describe', 'merge-base', 'for-each-ref', 'show-ref', 'name-rev', 'ls-remote', 'fetch', 'diff-index', 'diff-files', 'diff-tree', 'check-ignore', 'var', 'version']);
/** Verbs that move refs or talk to a remote and store no file content (a folder-set filter is irrelevant to them). */
const PLAIN_VERBS = new Set(['push', 'update-ref', 'pack-refs', 'gc', 'prune', 'repack', 'notes']);
/** Verbs that can sign but store no content. */
const SIGN_VERBS = new Set(['tag']);

/**
 * `read` for a git that only looks, `write` for one that can store or check out file content (add, commit, switch/checkout/restore,
 * worktree add, stash, merge/rebase/cherry-pick/am, reset --hard and any verb not listed), `sign` / `plain` for the rest (see GitGuardLevel).
 */
export function levelFor(args: readonly string[]): GitGuardLevel {
  const at = verbIndex(args);
  if (at < 0) return 'write';
  const verb = args[at]!;
  if (READ_VERBS.has(verb)) return 'read';
  const rest = args.slice(at + 1);
  // Every push: push.gpgSign (and the gpg program) can come from the folder's own config, with any spelling of --signed.
  if (verb === 'push') return 'sign';
  if (verb === 'reset') {
    const flags = rest.filter((a) => a.startsWith('-'));
    return flags.length === 1 && flags[0] === '--soft' && !rest.includes('--') ? 'plain' : 'write';
  }
  if (SIGN_VERBS.has(verb)) return 'sign';
  if (PLAIN_VERBS.has(verb)) return 'plain';
  return 'write';
}

/** Read-level shorthand kept for the read call sites. */
export function gitReadEnv(cwd: string, base: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv | null> {
  return gitGuardEnvFor(cwd, base, 'read');
}

/**
 * The env for a git that never looks at drivers (`rev-parse --abbrev-ref`): no folder listing. Switches the fixed keys off, and
 * core.fsmonitor with them (nothing asks the monitor for this command).
 */
export function gitGuardEnv(base: NodeJS.ProcessEnv = process.env, level: GitGuardLevel = 'read'): NodeJS.ProcessEnv {
  return withConfig(base, [...BASE_KEYS, ['core.fsmonitor', 'false'], ...(level === 'read' ? READ_KEYS : [])]);
}

const SUBMODULE_VERBS = new Set(['status', 'diff']);
const NO_EXTERNAL_VERBS = new Set(['diff', 'log', 'show']);
const NO_TEXTCONV_VERBS = new Set(['diff', 'log', 'show', 'blame']);

/** The verb of a git argv (skips -C <path>, -c k=v and other leading options), or -1. */
function verbIndex(args: readonly string[]): number {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '-C' || a === '-c' || a === '--git-dir' || a === '--work-tree' || a === '--namespace') { i++; continue; }
    if (a.startsWith('-')) continue;
    return i;
  }
  return -1;
}

/** Adds the flags that stop a driver or a submodule from running, right after the verb. The caller's own arguments are not changed. */
export function guardArgs(args: readonly string[]): string[] {
  const at = verbIndex(args);
  if (at < 0) return [...args];
  const verb = args[at]!;
  const add: string[] = [];
  if (SUBMODULE_VERBS.has(verb)) add.push('--ignore-submodules=all');
  if (NO_EXTERNAL_VERBS.has(verb)) add.push('--no-ext-diff');
  if (NO_TEXTCONV_VERBS.has(verb)) add.push('--no-textconv');
  if (add.length === 0) return [...args];
  return [...args.slice(0, at + 1), ...add, ...args.slice(at + 1)];
}
