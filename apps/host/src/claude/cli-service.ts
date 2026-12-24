import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { CLAUDE_CLI, CLAUDE_EXECUTABLE_HOME_RELATIVE, expandHome } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { ClaudeCheck } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import { loginEnvReady } from '../env/login-shell.js';
import { realIo, resolveClaudeCli, type Resolution, type ResolverIo } from './cli-resolver.js';

export type RunResult = { code: number | null; stdout: string; timedOut: boolean; error?: string | undefined };
export type Run = (file: string, args: readonly string[], timeoutMs: number) => Promise<RunResult>;

/** IDX-96: waits for the merged login env first, so the child never gets launchd's thin PATH. */
export const realRun: Run = (file, args, timeoutMs) => loginEnvReady().then(() => realRunNow(file, args, timeoutMs));
const realRunNow: Run = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env: { ...process.env, NO_COLOR: '1' } }, (err, stdout) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({
        code: e === null ? 0 : typeof e.code === 'number' ? e.code : null,
        stdout: String(stdout),
        timedOut: e?.killed === true,
        ...(e && typeof e.code !== 'number' ? { error: e.message } : {}),
      });
    });
  });

export interface ClaudeCliServiceDeps {
  /** Settings ▸ Claude Code path (read on every resolve, so a saved change applies at once). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: Run | undefined;
  log?: Log | undefined;
  /** OS the CLI search is for. Omitted keeps the Mac search (unit tests). The host passes `process.platform`. */
  platform?: string | undefined;
  /**
   * N9-96-05: the last path that answered like Claude Code, kept across app restarts so a thin PATH after a relaunch
   * does not hide a working CLI again. Read once at start; it is re-checked as executable before use.
   */
  remembered?: { read: () => string | null; write: (path: string) => void } | undefined;
}

/** A small file store for `remembered` (one path, plain text). Read/write failures are ignored: it is only a hint. */
export function fileRemembered(file: string): NonNullable<ClaudeCliServiceDeps['remembered']> {
  return {
    read: () => { try { const p = readFileSync(file, 'utf8').trim(); return p || null; } catch { return null; } },
    write: (p) => { try { writeFileSync(file, `${p}\n`); } catch { /* a hint only */ } },
  };
}

/** The RPC error a chat start/send gets when no `claude` is usable; `data` is the failed check. */
export function claudeNotFoundError(check: ClaudeCheck): RpcError {
  return new RpcError(RpcErrorCode.ClaudeNotFound, CLAUDE_CLI.notFoundMessage, check);
}
export const isClaudeNotFound = (err: unknown): err is RpcError => err instanceof RpcError && err.code === RpcErrorCode.ClaudeNotFound;

const notWorking = (path: string, ver: RunResult): string => {
  const why = ver.timedOut ? `\`claude --version\` timed out after ${CLAUDE_CLI.versionTimeoutMs} ms`
    : `\`claude --version\` failed${ver.error ? `: ${ver.error}` : ver.code !== null ? ` (exit ${ver.code})` : ''}`;
  return `${path} is not a working Claude Code (${why})`;
};

/** "2.1.295 (Claude Code)" → "2.1.295". */
export const parseVersion = (stdout: string): string | undefined => /\d+\.\d+\.\d+[\w.-]*/.exec(stdout)?.[0];

/**
 * IDX-46/47: finds the `claude` CLI (cached until the setting changes or a lookup failed) and runs the pre-flight
 * (`--version`, `auth status --json`). The Claude driver factory reads `currentPath()`; the session service calls
 * `ensure()` before every Claude launch so a missing CLI is a clear error instead of a vanished first message.
 */
export class ClaudeCliService {
  private cached: { key: string; resolution: Promise<Resolution> } | null = null;
  private lastFound: string | null = null;
  /** Paths whose `--version` answered like Claude Code. */
  private readonly verified = new Set<string>();
  /** IDX-1736: the version each verified path printed (refreshed by every pre-flight `check`). */
  private readonly versions = new Map<string, string>();
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: Run;

  constructor(private readonly deps: ClaudeCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? realRun;
    this.lastFound = deps.remembered?.read() ?? null;
  }

  private found(path: string): void {
    if (this.lastFound === path) return;
    this.lastFound = path;
    this.deps.remembered?.write(path);
  }

  /** The path the next driver should spawn: the last one found, else the native installer's default. */
  currentPath(): string {
    return this.lastFound ?? expandHome(`~/${CLAUDE_EXECUTABLE_HOME_RELATIVE}`, this.home);
  }

  /** Forget the cached lookup (the setting changed). */
  invalidate(): void {
    this.cached = null;
  }

  async resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): Promise<Resolution> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const platform = this.deps.platform;
    if (opts.ignoreSetting) return resolveClaudeCli({ home: this.home, env: this.env, setting, io: this.io, ...(platform ? { platform } : {}) });
    const key = setting ?? '';
    if (opts.fresh || !this.cached || this.cached.key !== key) {
      const resolution = resolveClaudeCli({ home: this.home, env: this.env, setting, io: this.io, ...(platform ? { platform } : {}) });
      this.cached = { key, resolution };
      // A failed lookup is never cached: the user may install Claude Code and press Retry.
      void resolution.then((r) => {
        if (r.found) this.found(r.path);
        else if (this.cached?.resolution === resolution) this.cached = null;
      }, () => { if (this.cached?.resolution === resolution) this.cached = null; });
    }
    return this.cached.resolution;
  }

  /**
   * Throws `ClaudeNotFound` when no usable `claude` exists; returns its path otherwise. A cached path is re-checked on
   * every call (it may have been deleted or moved), and a path is run once (`--version`) before it is trusted, so an
   * executable that is not Claude Code is reported the same way, with the reason.
   */
  async ensure(): Promise<string> {
    let r = await this.resolve();
    if (r.found && !(await this.io.isExecutable(r.path))) {
      this.verified.delete(r.path);
      r = await this.resolve({ fresh: true });
    }
    if (!r.found) throw claudeNotFoundError(this.notFound(r));
    if (!this.verified.has(r.path)) {
      const ver = await this.run(r.path, CLAUDE_CLI.versionArgs, CLAUDE_CLI.versionTimeoutMs);
      const parsed = ver.code === 0 ? parseVersion(ver.stdout) : undefined;
      if (!parsed) {
        this.invalidate();
        throw claudeNotFoundError({
          found: false, path: r.path, signedIn: null, tried: r.tried, error: notWorking(r.path, ver),
          ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}),
        });
      }
      this.verified.add(r.path);
      this.versions.set(r.path, parsed);
    }
    this.found(r.path);
    return r.path;
  }

  /** IDX-1736: the version `claude --version` printed for this path when it was last checked; undefined = not known (never guessed). */
  versionOf(path: string): string | undefined {
    return this.versions.get(path);
  }

  /** ticket 1864: the version installed now (an update keeps the same path, so the remembered one can be old). */
  async currentVersion(): Promise<string | undefined> {
    const path = await this.ensure();
    const ver = await this.run(path, CLAUDE_CLI.versionArgs, CLAUDE_CLI.versionTimeoutMs);
    const parsed = ver.code === 0 ? parseVersion(ver.stdout) : undefined;
    if (parsed) this.versions.set(path, parsed);
    return parsed;
  }

  /** IDX-47 pre-flight: found? which version? signed in? Always a fresh lookup (Home / Settings ▸ Check). */
  async check(opts: { ignoreSetting?: boolean | undefined } = {}): Promise<ClaudeCheck> {
    const r = await this.withLastKnown(await this.resolve({ ...opts, fresh: true }), opts);
    if (!r.found) return this.notFound(r);
    const base = { found: true as const, path: r.path, source: r.source, tried: r.tried, ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    let ver = await this.run(r.path, CLAUDE_CLI.versionArgs, CLAUDE_CLI.versionTimeoutMs);
    // A busy Mac can make a healthy `claude --version` time out once: ask again before calling it broken.
    if (ver.timedOut) ver = await this.run(r.path, CLAUDE_CLI.versionArgs, CLAUDE_CLI.versionTimeoutMs);
    const version = ver.code === 0 ? parseVersion(ver.stdout) : undefined;
    if (!version) {
      this.verified.delete(r.path);
      this.versions.delete(r.path);
      const error = notWorking(r.path, ver);
      this.deps.log?.(`claude check: ${error}`);
      return { ...base, found: false, signedIn: null, error };
    }
    this.verified.add(r.path);
    this.versions.set(r.path, version);
    let auth = await this.run(r.path, CLAUDE_CLI.authStatusArgs, CLAUDE_CLI.authTimeoutMs);
    // IDX-1958: the first launch on a busy Mac can be slow: ask once more, with the longer wait, before saying "could not check".
    if (auth.timedOut) auth = await this.run(r.path, CLAUDE_CLI.authStatusArgs, CLAUDE_CLI.checkRetryMs);
    let signedIn: boolean | null = null;
    let authMethod: string | undefined;
    try {
      const parsed = JSON.parse(auth.stdout) as { loggedIn?: unknown; authMethod?: unknown };
      if (typeof parsed.loggedIn === 'boolean') signedIn = parsed.loggedIn;
      if (typeof parsed.authMethod === 'string' && parsed.authMethod !== 'none') authMethod = parsed.authMethod;
    } catch {
      this.deps.log?.(`claude check: could not read \`claude auth status\` (exit ${auth.code ?? 'none'}${auth.timedOut ? ', timed out' : ''})`);
    }
    return { ...base, version, signedIn, ...(authMethod ? { authMethod } : {}) };
  }

  /**
   * A search that comes up empty (a slow shell rc, a thin PATH) must not hide a CLI that answered before: the last path
   * that worked is tried again, and used only when it is still an executable. A deleted CLI stays "not found".
   */
  private async withLastKnown(r: Resolution, opts: { ignoreSetting?: boolean | undefined }): Promise<Resolution> {
    if (r.found || opts.ignoreSetting || !this.lastFound || r.tried.includes(this.lastFound)) return r;
    if (!(await this.io.isExecutable(this.lastFound))) return r;
    return { found: true, path: this.lastFound, source: 'common', tried: [...r.tried, this.lastFound], ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
  }

  private notFound(r: Extract<Resolution, { found: false }>): ClaudeCheck {
    return {
      found: false, signedIn: null, tried: r.tried, error: CLAUDE_CLI.notFoundMessage,
      ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}),
    };
  }
}
