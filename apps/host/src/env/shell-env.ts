import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter } from 'node:path';
import { CLAUDE_CLI, CLAUDE_SESSION_ENV, LOGIN_ENV, isClaudeSessionEnv, scrubClaudeSessionEnv, fallbackShellFor } from '@idx/protocol/config';
import type { ShellEnvStatus } from '@idx/protocol/schemas';
import { candidateDirs, realIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';
import { realLoginShellEnv, setCachedLoginShell, type LoginEnv, type LoginEnvProbe } from './login-shell.js';

type Env = Record<string, string | undefined>;

/** `a:b` + `b:c` → `a:b:c`: first occurrence wins, empty entries dropped. */
export function mergePath(...paths: Array<string | undefined>): string {
  const seen = new Set<string>();
  for (const p of paths) for (const dir of (p ?? '').split(delimiter)) if (dir !== '') seen.add(dir);
  return [...seen].join(delimiter);
}

const has = (list: readonly string[], name: string): boolean => list.includes(name);
const hasPrefix = (list: readonly string[], name: string): boolean => list.some((p) => name.startsWith(p));

/** Never taken from the login shell: Claude session markers, IDX/Electron switches, the probe shell's own state. */
const never = (name: string): boolean =>
  isClaudeSessionEnv(name) || name === CLAUDE_SESSION_ENV.forcePersistence
  || has(LOGIN_ENV.protectedNames, name) || hasPrefix(LOGIN_ENV.protectedPrefixes, name)
  || has(LOGIN_ENV.skipNames, name) || hasPrefix(LOGIN_ENV.skipPrefixes, name);
const loginWins = (name: string): boolean => has(LOGIN_ENV.loginWinsNames, name) || hasPrefix(LOGIN_ENV.loginWinsPrefixes, name);

/**
 * `base` (the host's own env) + what the login shell knows. PATH = login PATH first, then base entries it lacks.
 * LANG / LC_* / NVM_* / HOMEBREW_* come from the login shell; any other user variable only when base lacks it, so
 * nothing IDX or Electron set explicitly changes. Returns the merged env and the names that changed.
 */
export function mergeLoginEnv(base: Readonly<Env>, login: Readonly<LoginEnv>): { env: Env; imported: string[] } {
  const env: Env = { ...base };
  const imported: string[] = [];
  const set = (name: string, value: string): void => {
    if (env[name] === value) return;
    env[name] = value;
    imported.push(name);
  };
  for (const [name, value] of Object.entries(login)) {
    if (name === 'PATH') set('PATH', mergePath(value, base.PATH));
    else if (never(name)) continue;
    else if (loginWins(name) || base[name] === undefined) set(name, value);
  }
  return { env, imported: imported.sort() };
}

/** Login shell failed: PATH gets the usual install dirs that exist (newest nvm Node first), then what it had. */
export async function fallbackPath(base: Readonly<Env>, home: string, io: { listDir(p: string): Promise<string[]>; exists(p: string): boolean }): Promise<string> {
  const common = await candidateDirs(home, base, io, [...LOGIN_ENV.fallbackLeadDirs, ...CLAUDE_CLI.candidateDirs]);
  const nvmPrefix = common.find((d) => d.includes('/.nvm/versions/node/'));
  const lead = [...(nvmPrefix ? [nvmPrefix] : []), ...common.filter((d) => !d.includes('/.nvm/versions/node/'))].filter((d) => io.exists(d));
  return mergePath(lead.join(delimiter), base.PATH);
}

export interface ShellEnvDeps {
  /** The env to fix in place (the host: `process.env`). Snapshotted at construction as the merge base. */
  target: Env;
  home?: string | undefined;
  probe?: LoginEnvProbe | undefined;
  listDir?: ((p: string) => Promise<string[]>) | undefined;
  exists?: ((p: string) => boolean) | undefined;
  now?: (() => number) | undefined;
  timeoutMs?: number | undefined;
  log?: Log | undefined;
}

/**
 * Dock launch fix: resolves the user's login-shell env and merges it into the host's env before anything is spawned,
 * so chats (Claude's Bash tool), terminals, Gemini and the model probe all see the user's PATH. `refresh()` re-runs it
 * (Settings ▸ Refresh); every refresh merges onto the env the host started with, so nothing accumulates.
 */
export class ShellEnvService {
  private readonly base: Env;
  private readonly home: string;
  private current: ShellEnvStatus | null = null;
  private running: Promise<ShellEnvStatus> | null = null;
  /** Names the last merge wrote, so a refresh can put back (or remove) what the login shell no longer sets. */
  private written = new Set<string>();

  constructor(private readonly deps: ShellEnvDeps) {
    this.base = { ...deps.target };
    this.home = deps.home ?? deps.target.HOME ?? homedir();
  }

  status(): ShellEnvStatus | null {
    return this.current;
  }

  /** Concurrent callers share one run. */
  refresh(): Promise<ShellEnvStatus> {
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  private async run(): Promise<ShellEnvStatus> {
    const now = this.deps.now ?? Date.now;
    const shell = this.base.SHELL || fallbackShellFor(process.platform);
    const timeoutMs = this.deps.timeoutMs ?? LOGIN_ENV.timeoutMs;
    const t0 = now();
    let r: Awaited<ReturnType<LoginEnvProbe>>;
    try {
      r = await (this.deps.probe ?? realLoginShellEnv)(shell, timeoutMs, this.base);
    } catch (err) {
      r = { env: null, timedOut: false, error: (err as Error).message };
    }
    const durationMs = Math.max(0, now() - t0);
    let merged: Env;
    let imported: string[];
    if (r.env) {
      ({ env: merged, imported } = mergeLoginEnv(this.base, r.env));
    } else {
      const path = await fallbackPath(this.base, this.home, { listDir: this.deps.listDir ?? realIo.listDir, exists: this.deps.exists ?? existsSync });
      merged = { ...this.base, PATH: path };
      imported = path === this.base.PATH ? [] : ['PATH'];
      this.deps.log?.(`login shell env unavailable (${r.error ?? (r.timedOut ? 'timed out' : 'no output')}); using the current env with common dirs on PATH`);
    }
    this.apply(merged, imported);
    setCachedLoginShell({ shell, path: r.env?.PATH ?? null, timedOut: r.timedOut });
    this.current = {
      source: r.env ? 'login-shell' : 'fallback', shell, path: this.deps.target.PATH ?? '', resolvedAt: now(), durationMs,
      timedOut: r.timedOut, imported, ...(r.env ? {} : { error: r.error ?? (r.timedOut ? `timed out after ${timeoutMs} ms` : 'no output') }),
    };
    if (r.env) this.deps.log?.(`login shell env from ${shell} in ${durationMs} ms (${imported.length} variable(s) imported)`);
    return this.current;
  }

  private apply(merged: Env, imported: string[]): void {
    const target = this.deps.target;
    // What the previous merge wrote but this one does not: back to the starting value (or gone).
    for (const name of this.written) {
      if (imported.includes(name)) continue;
      if (this.base[name] === undefined) delete target[name];
      else target[name] = this.base[name];
    }
    for (const name of imported) target[name] = merged[name];
    this.written = new Set(imported);
    // A Claude terminal's markers must not come back through the shell (`never` already skips them; this is the
    // belt to that brace, and keeps the persistence override set).
    scrubClaudeSessionEnv(target);
  }
}
