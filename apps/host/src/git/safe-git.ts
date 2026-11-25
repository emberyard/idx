import { execFile } from 'node:child_process';

/**
 * IDX-1411: git run by the HOST inside a folder an agent can write to.
 *
 * An agent can write `<repo>/.git/config` or `.git/info/attributes` (the approval judge rates that as "inside the project"). Git then
 * runs the program named by `core.fsmonitor` on every `git status`, and a `filter.*.clean` or `diff.*.textconv` program on `blame` /
 * `status` / `diff`. When the host starts git, that program would run as the host process, outside every tool approval.
 *
 * Every git the host starts in a project folder takes its environment from here. Settings go in through `GIT_CONFIG_COUNT/KEY/VALUE`,
 * which win over every config file and, unlike `-c`, pass the ship allow-list. Two levels:
 *  - `read`: reads only (status, blame, diff, rev-parse, log). Also drops the repo's hooks and the program of every repo-local
 *    clean / smudge / textconv / merge / external-diff driver.
 *  - `write`: the host commits, switches branches or adds worktrees. The person's own hooks and filters (git-lfs) must keep working, so
 *    only the config keys that run a program with no reason to are switched off.
 * A driver in the person's own global or system config is trusted (an agent cannot write there without a held approval), and so is the
 * plain `git-lfs` command line even when `git lfs install --local` put it in the repo config.
 */

export type GitGuardLevel = 'read' | 'write';

/** Keys that start a program on a read and have no use when the host asks a question. */
const BASE_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['core.fsmonitor', 'false'],
  ['core.pager', 'cat'],
  ['core.editor', 'true'],
  ['protocol.ext.allow', 'never'],
];
const READ_KEYS: ReadonlyArray<readonly [string, string]> = [['core.hooksPath', '/dev/null']];

/** Environment variables that name a program for git to run. */
const DROP_ENV = ['GIT_EXTERNAL_DIFF', 'GIT_FSMONITOR', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_PROXY_COMMAND'] as const;

/** Config keys of the programs a driver runs (clean, smudge, textconv, ...). Only these are enumerated. */
const DRIVER_KEY = /^(filter\..+\.(clean|smudge|process)|diff\..+\.(textconv|command)|merge\..+\.driver|mergetool\..+\.cmd|difftool\..+\.cmd)$/;
/** The only repo-local filter command lines taken as the person's own: git-lfs, exactly. */
const LFS_COMMAND = /^git-lfs (clean|smudge|filter-process)( --skip)?( -- %f)?$/;
const MAX_DRIVERS = 64;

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

/** The environment for a host git with no folder-specific part (a level `write` command, or a `read` that needs no driver list). */
export function gitGuardEnv(base: NodeJS.ProcessEnv = process.env, level: GitGuardLevel = 'read'): NodeJS.ProcessEnv {
  return withConfig(base, level === 'read' ? [...BASE_KEYS, ...READ_KEYS] : BASE_KEYS);
}

/** Splits `git config --null --show-scope --get-regexp` output ("scope\0key\nvalue\0" per entry) into drivers set by the folder, not the person. */
export function foldersOwnDrivers(raw: string): string[] {
  const keys = new Set<string>();
  const parts = raw.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i]!;
    const rec = parts[i + 1]!;
    const nl = rec.indexOf('\n');
    const key = nl < 0 ? rec : rec.slice(0, nl);
    const value = nl < 0 ? '' : rec.slice(nl + 1);
    if (scope !== 'local' && scope !== 'worktree' && scope !== 'command') continue;
    if (!DRIVER_KEY.test(key)) continue;
    if (key.startsWith('filter.') && LFS_COMMAND.test(value.trim())) continue;
    keys.add(key);
    if (keys.size >= MAX_DRIVERS) break;
  }
  return [...keys];
}

const DRIVER_CACHE_MS = 1000;
const driverCache = new Map<string, { at: number; drivers: Promise<string[]> }>();

/**
 * Asks git (config read only: it starts nothing) which drivers the folder's own config names. [] when git is missing or it fails.
 * One answer per folder is shared for `DRIVER_CACHE_MS` (a burst of host git calls, e.g. a turn's status, show and rev-parse, asks once).
 */
function listFolderDrivers(cwd: string, base: NodeJS.ProcessEnv): Promise<string[]> {
  const hit = driverCache.get(cwd);
  const now = Date.now();
  if (hit && now - hit.at < DRIVER_CACHE_MS) return hit.drivers;
  const drivers = new Promise<string[]>((done) => {
    try {
      execFile('git', ['config', '--null', '--show-scope', '--get-regexp', '^(filter|diff|merge|mergetool|difftool)\\.'], {
        cwd, env: withConfig(base, BASE_KEYS), timeout: 5000, maxBuffer: 1 << 20, windowsHide: true,
      }, (err, stdout) => done(err ? [] : foldersOwnDrivers(String(stdout))));
    } catch { done([]); }
  });
  if (driverCache.size > 64) driverCache.clear();
  driverCache.set(cwd, { at: now, drivers });
  return drivers;
}

/**
 * The environment for a host git READ in `cwd`: the guard keys plus an empty override for every program driver the folder's own config
 * names. Drivers are listed with one cheap config read, shared for a second per folder (a driver planted later is caught by the next burst).
 */
export async function gitReadEnv(cwd: string, base: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
  const drivers = await listFolderDrivers(cwd, base);
  return withConfig(base, [...BASE_KEYS, ...READ_KEYS, ...drivers.map((k) => [k, ''] as const)]);
}
