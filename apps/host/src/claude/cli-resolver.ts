import { constants } from 'node:fs';
import { access, readdir, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { CLAUDE_CLI, ENV_CLAUDE_PATH, cliBinaryNames, cliSearchDirs, expandHome, fallbackShellFor, isCliPathDir } from '@idx/protocol/config';
import { cachedLoginShell, loginEnvReady, realLoginShellEnv } from '../env/login-shell.js';

/** What differs between the CLIs IDX looks for (claude, gemini): the binary, its env override and fixed dirs. */
export interface CliSpec { binaryName: string; envPath: string; candidateDirs: readonly string[] }
export const CLAUDE_SPEC: CliSpec = { binaryName: CLAUDE_CLI.binaryName, envPath: ENV_CLAUDE_PATH, candidateDirs: CLAUDE_CLI.candidateDirs };
import type { ClaudeCliSource } from '@idx/protocol/schemas';

/** What the resolver needs from the machine; every piece is injectable so each source is unit-tested. */
export interface ResolverIo {
  /** An existing regular file (symlinks followed) the user may execute. */
  isExecutable(path: string): Promise<boolean>;
  /** Entries of a directory, or [] when it does not exist. */
  listDir(path: string): Promise<string[]>;
  /** The login shell's `$PATH`, or `null` (failed or timed out; `timedOut` says which). */
  loginShellPath(shell: string, timeoutMs: number): Promise<{ path: string | null; timedOut: boolean }>;
}

export interface ResolveInput {
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Settings ▸ Claude Code path; empty = automatic. */
  setting?: string | undefined;
  /**
   * Which OS the search is for. Omitted means the Mac search (so unit tests stay stable on Linux CI).
   * The desktop host passes `process.platform`.
   */
  platform?: string | undefined;
  io: ResolverIo;
}

export type Resolution =
  | { found: true; path: string; source: ClaudeCliSource; tried: string[]; ignoredPath?: string | undefined }
  | { found: false; tried: string[]; ignoredPath?: string | undefined };

/**
 * A GUI app launched from Finder gets launchd's thin PATH, not the one the user's shell rc builds (nvm, ~/.local/bin,
 * Homebrew). The login shell's PATH comes from the same probe the host uses for its whole env (`realLoginShellEnv`,
 * output between markers so rc-file noise is ignored). We search that PATH ourselves rather than trust `command -v`,
 * which prints an alias or function definition (e.g. `alias claude=…`) instead of a path when `claude` is aliased.
 */
export const realLoginShellPath: ResolverIo['loginShellPath'] = async (shell, timeoutMs) => {
  const r = await realLoginShellEnv(shell, timeoutMs);
  return { path: r.env?.PATH ?? null, timedOut: r.timedOut };
};

/** The host resolved its login env at startup (ShellEnvService): reuse that answer instead of running the shell again. */
const cachedOrRealLoginShellPath: ResolverIo['loginShellPath'] = (shell, timeoutMs) => {
  const c = cachedLoginShell();
  return c && c.shell === shell ? Promise.resolve({ path: c.path, timedOut: c.timedOut }) : realLoginShellPath(shell, timeoutMs);
};

export const realIo: ResolverIo = {
  async isExecutable(path) {
    try {
      if (!(await stat(path)).isFile()) return false;
      await access(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  async listDir(path) {
    try {
      return await readdir(path);
    } catch {
      return [];
    }
  },
  loginShellPath: cachedOrRealLoginShellPath,
};

/** `v22.10.1` > `v20.9.0`: numeric, newest first. Non-version names sort last. */
const byVersionDesc = (a: string, b: string): number => {
  const parse = (v: string) => v.replace(/^v/, '').split('.').map((n) => Number(n));
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isFinite(pa[i]) ? pa[i]! : -1;
    const y = Number.isFinite(pb[i]) ? pb[i]! : -1;
    if (x !== y) return y - x;
  }
  return 0;
};

/** The fixed install locations plus every nvm Node's `bin` and `$NPM_CONFIG_PREFIX/bin`, in search order. */
export async function candidateDirs(home: string, env: ResolveInput['env'], io: Pick<ResolverIo, 'listDir'>, fixed: readonly string[] = CLAUDE_CLI.candidateDirs): Promise<string[]> {
  const dirs = fixed.map((d) => expandHome(d, home));
  const npmPrefix = env[CLAUDE_CLI.npmPrefixEnv];
  if (npmPrefix) dirs.push(join(expandHome(npmPrefix, home), 'bin'));
  const nvm = expandHome(CLAUDE_CLI.nvmVersionsDir, home);
  for (const v of (await io.listDir(nvm)).filter((n) => !n.startsWith('.')).sort(byVersionDesc)) dirs.push(join(nvm, v, 'bin'));
  return [...new Set(dirs)];
}

/**
 * IDX-46: find the `claude` CLI. Order: the explicit setting, `$IDX_CLAUDE_PATH`, the login shell's PATH, then the
 * common install locations. An explicit path that is not an executable does not stop the search (the chat should
 * still work), but it is reported as `ignoredPath` so Settings can say so.
 */
export async function resolveClaudeCli(input: ResolveInput): Promise<Resolution> {
  return resolveCli(input, CLAUDE_SPEC);
}

/** IDX-38: the same search for any CLI (gemini uses its own binary name, override and fixed dirs). */
export async function resolveCli(input: ResolveInput, spec: CliSpec): Promise<Resolution> {
  await loginEnvReady(); // IDX-96: PATH and $SHELL are the merged login env, never launchd's
  const { home, env, io } = input;
  const platform = input.platform ?? 'darwin';
  const tried: string[] = [];
  let ignoredPath: string | undefined;
  const bins = cliBinaryNames(spec.binaryName, platform);
  const hit = (path: string, source: ClaudeCliSource): Resolution => ({ found: true, path, source, tried, ...(ignoredPath ? { ignoredPath } : {}) });

  const explicit: Array<[string | undefined, ClaudeCliSource]> = [[input.setting?.trim(), 'setting'], [env[spec.envPath]?.trim(), 'env']];
  for (const [raw, source] of explicit) {
    if (!raw) continue;
    const path = expandHome(raw, home);
    tried.push(path);
    if (await io.isExecutable(path)) return hit(path, source);
    ignoredPath ??= path;
  }

  const shell = env.SHELL || fallbackShellFor(input.platform ?? process.platform);
  const login = await io.loginShellPath(shell, CLAUDE_CLI.loginShellTimeoutMs);
  const sep = platform === 'win32' ? ';' : delimiter;
  if (login.path === null) {
    tried.push(`${shell} -ilc (login shell PATH${login.timedOut ? ` timed out after ${CLAUDE_CLI.loginShellTimeoutMs} ms` : ' unavailable'})`);
  } else {
    for (const dir of login.path.split(sep).filter((d) => isCliPathDir(d, platform))) {
      for (const name of bins) {
        const path = join(dir, name);
        if (tried.includes(path)) continue;
        tried.push(path);
        if (await io.isExecutable(path)) return hit(path, 'login-shell');
      }
    }
  }

  for (const dir of await candidateDirs(home, env, io, cliSearchDirs(platform, spec.candidateDirs))) {
    for (const name of bins) {
      const path = join(dir, name);
      if (tried.includes(path)) continue;
      tried.push(path);
      if (await io.isExecutable(path)) return hit(path, 'common');
    }
  }
  return { found: false, tried, ...(ignoredPath ? { ignoredPath } : {}) };
}
