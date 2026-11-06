import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname } from 'node:path';
import { isGrokVersion, parseCursorModelsList, parseCursorStatus, parseCursorVersion } from '@idx/adapter-cursor';
import { CURSOR_CLI } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { CursorCheck } from '@idx/protocol/schemas';
import { loginEnvReady } from '../env/login-shell.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';

export interface CursorRunResult { code: number | null; stdout: string; timedOut: boolean; error?: string | undefined }
export type CursorRun = (file: string, args: readonly string[], timeoutMs: number, env?: Record<string, string>) => Promise<CursorRunResult>;

/**
 * One-shot Cursor CLI runs (`--version`, `status`). Stdin closed and NO_OPEN_BROWSER set: a signed-out CLI can never open
 * a browser or wait for a code from this call. IDX never starts a Cursor sign-in.
 */
export const cursorRun: CursorRun = (file, args, timeoutMs, extra) => loginEnvReady().then(() => new Promise((resolve) => {
  const env = { ...process.env, ...(extra ?? {}), NO_COLOR: '1', NO_OPEN_BROWSER: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
  const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({
      code: e === null ? 0 : typeof e.code === 'number' ? e.code : null,
      stdout: String(stdout),
      timedOut: e?.killed === true,
      ...(e && typeof e.code !== 'number' ? { error: e.message } : {}),
    });
  });
  child.stdin?.end();
}));

export interface CursorCliServiceDeps {
  /** Settings cursor path (read on every resolve). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: CursorRun | undefined;
  log?: Log | undefined;
  /** OS for the CLI search. Omitted keeps the Mac search. The host passes `process.platform`. */
  platform?: string | undefined;
}

export function cursorNotFoundError(check: CursorCheck): RpcError {
  return new RpcError(RpcErrorCode.CursorNotFound, CURSOR_CLI.notFoundMessage, check);
}

type Found = { path: string; version: string; resolution: Extract<Resolution, { found: true }> };

/**
 * IDX-459: finds the Cursor CLI. `cursor-agent` first; a plain `agent` only when its `--version` is a Cursor build id (on this
 * Mac `agent` is Grok Build's, a different program). Pre-flight is `--version` + `status` only: no token read, no login.
 */
export class CursorCliService {
  private cached: Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> | null = null;
  private cachedKey = '';
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: CursorRun;

  constructor(private readonly deps: CursorCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? cursorRun;
  }

  invalidate(): void { this.cached = null; }

  /** The build id of the Cursor CLI found last (for the hint on a failure). Never a command line. */
  version(): string | undefined { return this.lastVersion; }
  private lastVersion: string | undefined;

  private async find(opts: { ignoreSetting?: boolean | undefined }): Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const tried: string[] = [];
    let error: string | undefined;
    let ignoredPath: string | undefined;
    for (const binaryName of CURSOR_CLI.binaryNames) {
      const spec: CliSpec = { binaryName, envPath: CURSOR_CLI.envPath, candidateDirs: CURSOR_CLI.candidateDirs };
      // The explicit setting / env override names one file: only the first spec may use it.
      const r = await resolveCli({ home: this.home, env: this.env, setting: binaryName === CURSOR_CLI.binaryNames[0] ? setting : undefined, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, spec);
      tried.push(...r.tried);
      if (r.ignoredPath) ignoredPath = r.ignoredPath;
      if (!r.found) continue;
      const ver = await this.run(r.path, CURSOR_CLI.versionArgs, CURSOR_CLI.versionTimeoutMs);
      if (ver.code === 0 && isGrokVersion(ver.stdout)) { error = `${r.path} is Grok Build's \`${basename(r.path)}\`, not the Cursor CLI.`; continue; }
      const version = ver.code === 0 ? parseCursorVersion(ver.stdout) : undefined;
      if (version) { this.lastVersion = version; return { path: r.path, version, resolution: r }; }
      error = `${r.path} is not a working Cursor CLI (\`${basename(r.path)} --version\` ${ver.timedOut ? 'timed out' : 'did not print a Cursor build id'})`;
    }
    return { tried: [...new Set(tried)], error, ignoredPath };
  }

  private resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): ReturnType<CursorCliService['find']> {
    if (opts.ignoreSetting) return this.find(opts);
    const key = this.deps.setting()?.trim() ?? '';
    if (opts.fresh || !this.cached || this.cachedKey !== key) {
      const p = this.find(opts);
      this.cached = p;
      this.cachedKey = key;
      void p.then((r) => { if (!('path' in r) && this.cached === p) this.cached = null; }, () => { if (this.cached === p) this.cached = null; });
    }
    return this.cached!;
  }

  /** The working Cursor CLI to spawn, or null. */
  async usablePath(): Promise<string | null> {
    const r = await this.resolve();
    if ('path' in r && (await this.io.isExecutable(r.path))) return r.path;
    const again = await this.resolve({ fresh: true });
    return 'path' in again ? again.path : null;
  }

  /** For the ACP driver: the path, or a typed CursorNotFound (the chat shows the install hint; IDX never runs the installer). */
  async path(): Promise<string> {
    const p = await this.usablePath();
    if (p !== null) return p;
    throw cursorNotFoundError(await this.check({ profileEnv: {} }));
  }

  /** Before a Cursor session is recorded: the CLI must exist. */
  async ensure(): Promise<void> { await this.path(); }

  /** Pre-flight: found? version? signed in? Always a fresh lookup. `status` never logs in. */
  async check(opts: { ignoreSetting?: boolean | undefined; profileEnv: Record<string, string> }): Promise<CursorCheck> {
    const r = await this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true });
    if (!('path' in r)) {
      return { found: false, tried: r.tried, error: r.error ?? CURSOR_CLI.notFoundMessage, ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    }
    const binary = basename(r.path);
    const base = { path: r.path, binary, source: r.resolution.source, tried: r.resolution.tried, version: r.version };
    // A key in the account's env or the host env is a sign-in; its value is never read here.
    const key = opts.profileEnv[CURSOR_CLI.apiKeyEnv] ?? this.env[CURSOR_CLI.apiKeyEnv];
    if (key !== undefined && key !== '') return { ...base, found: true, signedIn: true };
    const st = await this.run(r.path, CURSOR_CLI.statusArgs, CURSOR_CLI.versionTimeoutMs * 2, opts.profileEnv);
    const signedIn = parseCursorStatus(st.stdout, st.code);
    if (signedIn === undefined) this.deps.log?.(`cursor check: ${binary} status gave no answer (code ${String(st.code)})`);
    return { ...base, found: true, ...(signedIn !== undefined ? { signedIn } : {}), ...(signedIn === false ? { signInHint: CURSOR_CLI.signInHint(binary) } : {}) };
  }

  /**
   * IDX-515: the models the account lists, from `cursor-agent models` (a list command: no prompt, no spend, no login; stdin closed).
   * Used when no Cursor chat has run yet, so a new terminal chat can still start on an included model. Empty = the CLI printed
   * no model (not found, signed out, timed out); never throws.
   */
  async models(opts: { profileEnv: Record<string, string> }): Promise<Array<{ id: string; name: string }>> {
    const path = await this.usablePath();
    if (path === null) return [];
    const r = await this.run(path, CURSOR_CLI.modelsArgs, CURSOR_CLI.modelsTimeoutMs, opts.profileEnv);
    if (r.code !== 0) this.deps.log?.(`cursor models: ${basename(path)} gave no list (code ${String(r.code)}${r.timedOut ? ', timed out' : ''})`);
    return r.code === 0 ? parseCursorModelsList(r.stdout) : [];
  }
}
