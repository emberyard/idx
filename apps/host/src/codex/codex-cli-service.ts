import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname } from 'node:path';
import { compareVersions, parseCodexVersion } from '@idx/adapter-codex';
import { CODEX_CLI } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { CodexCheck } from '@idx/protocol/schemas';
import { loginEnvReady } from '../env/login-shell.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';

export interface CodexRunResult { code: number | null; stdout: string; timedOut: boolean; error?: string | undefined }
export type CodexRun = (file: string, args: readonly string[], timeoutMs: number, env?: Record<string, string>) => Promise<CodexRunResult>;

/**
 * One-shot Codex runs (`--version`, `login status`). Stdin closed: nothing here can wait for input, and neither command can start a sign-in.
 * IDX never runs `codex login`. `login status` is read-only: it prints the mode and exits 0 when signed in (CLI reference, read 11 Nov 2026).
 */
export const codexRun: CodexRun = (file, args, timeoutMs, extra) => loginEnvReady().then(() => new Promise((resolve) => {
  const env = { ...process.env, ...(extra ?? {}), NO_COLOR: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
  const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({ code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), timedOut: e?.killed === true, ...(e && typeof e.code !== 'number' ? { error: e.message } : {}) });
  });
  child.stdin?.end();
}));

export interface CodexCliServiceDeps {
  /** Settings codex path (read on every resolve). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: CodexRun | undefined;
  log?: Log | undefined;
  /** OS for the CLI search. Omitted keeps the Mac search. The host passes `process.platform`. */
  platform?: string | undefined;
}

export function codexNotFoundError(check: CodexCheck): RpcError {
  return new RpcError(RpcErrorCode.CodexNotFound, CODEX_CLI.notFoundMessage, check);
}

type Found = { path: string; version: string; resolution: Extract<Resolution, { found: true }> };

/** IDX-1167: finds the Codex CLI (`codex`). Pre-flight is `--version` plus `login status` (exit 0 = signed in). No sign-in, no credential file read, no network from IDX. */
export class CodexCliService {
  private cached: Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> | null = null;
  private cachedKey = '';
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: CodexRun;

  constructor(private readonly deps: CodexCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? codexRun;
  }

  invalidate(): void { this.cached = null; }
  version(): string | undefined { return this.lastVersion; }
  private lastVersion: string | undefined;

  private async find(opts: { ignoreSetting?: boolean | undefined }): Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const spec: CliSpec = { binaryName: CODEX_CLI.binaryNames[0]!, envPath: CODEX_CLI.envPath, candidateDirs: CODEX_CLI.candidateDirs };
    const r = await resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, spec);
    if (!r.found) return { tried: [...new Set(r.tried)], ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    const ver = await this.run(r.path, CODEX_CLI.versionArgs, CODEX_CLI.versionTimeoutMs);
    const version = ver.code === 0 ? parseCodexVersion(ver.stdout) : undefined;
    if (version) { this.lastVersion = version; return { path: r.path, version, resolution: r }; }
    return { tried: [...new Set(r.tried)], error: `${r.path} is not a working Codex CLI (\`${basename(r.path)} --version\` ${ver.timedOut ? 'timed out' : 'did not print a version'})` };
  }

  private resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): ReturnType<CodexCliService['find']> {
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

  async usablePath(): Promise<string | null> {
    const r = await this.resolve();
    if ('path' in r && (await this.io.isExecutable(r.path))) return r.path;
    const again = await this.resolve({ fresh: true });
    return 'path' in again ? again.path : null;
  }

  /** For the driver: the path, or a typed CodexNotFound (the chat shows the install hint; IDX never runs the installer). */
  async path(): Promise<string> {
    const p = await this.usablePath();
    if (p !== null) return p;
    throw codexNotFoundError(await this.check({ profileEnv: {} }));
  }

  async ensure(): Promise<void> { await this.path(); }

  /**
   * `codex login status`: exit 0 = signed in, a non-zero exit = signed out. `undefined` = cannot tell (timed out, could not run): the driver then
   * starts anyway and Codex itself answers. Nothing is read from Codex's credential files.
   */
  async signedIn(profileEnv: Record<string, string> = {}): Promise<boolean | undefined> {
    const r = await this.resolve();
    if (!('path' in r)) return undefined;
    const out = await this.run(r.path, CODEX_CLI.loginStatusArgs, CODEX_CLI.loginStatusTimeoutMs, profileEnv);
    if (out.timedOut || out.code === null) { this.deps.log?.('codex check: could not tell whether Codex is signed in'); return undefined; }
    return out.code === 0;
  }

  async check(opts: { ignoreSetting?: boolean | undefined; profileEnv: Record<string, string> }): Promise<CodexCheck> {
    const r = await this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true });
    if (!('path' in r)) {
      return { found: false, tried: r.tried, error: r.error ?? CODEX_CLI.notFoundMessage, ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    }
    const binary = basename(r.path);
    const base = { path: r.path, binary, source: r.resolution.source, tried: r.resolution.tried, version: r.version };
    // A build older than the one whose schema was read is not driven: no sign-in check, no chat.
    if (compareVersions(r.version, CODEX_CLI.minVersion) < 0) return { ...base, found: true, tooOld: true, error: CODEX_CLI.tooOldHint(r.version, CODEX_CLI.minVersion) };
    const signedIn = await this.signedIn(opts.profileEnv);
    return { ...base, found: true, ...(signedIn !== undefined ? { signedIn } : {}), ...(signedIn === false ? { signInHint: CODEX_CLI.signInHint(binary) } : {}) };
  }
}
