import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname } from 'node:path';
import { parseOpenCodeVersion } from '@idx/adapter-opencode';
import { OPENCODE_CLI } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { OpenCodeCheck } from '@idx/protocol/schemas';
import { loginEnvReady } from '../env/login-shell.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';

export interface OpenCodeRunResult { code: number | null; stdout: string; timedOut: boolean; error?: string | undefined }
export type OpenCodeRun = (file: string, args: readonly string[], timeoutMs: number, env?: Record<string, string>) => Promise<OpenCodeRunResult>;

/** One-shot OpenCode runs (`--version`). Stdin closed: nothing here can wait for input or start a sign-in. IDX never runs `opencode login`. */
export const opencodeRun: OpenCodeRun = (file, args, timeoutMs, extra) => loginEnvReady().then(() => new Promise((resolve) => {
  const env = { ...process.env, ...(extra ?? {}), NO_COLOR: '1', NO_OPEN_BROWSER: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
  const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({ code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), timedOut: e?.killed === true, ...(e && typeof e.code !== 'number' ? { error: e.message } : {}) });
  });
  child.stdin?.end();
}));

export interface OpenCodeCliServiceDeps {
  /** Settings opencode path (read on every resolve). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: OpenCodeRun | undefined;
  log?: Log | undefined;
  /** OS for the CLI search. Omitted keeps the Mac search. The host passes `process.platform`. */
  platform?: string | undefined;
}

export function opencodeNotFoundError(check: OpenCodeCheck): RpcError {
  return new RpcError(RpcErrorCode.OpenCodeNotFound, OPENCODE_CLI.notFoundMessage, check);
}

type Found = { path: string; version: string; resolution: Extract<Resolution, { found: true }> };

/**
 * IDX-970: finds the OpenCode CLI (`opencode`). Pre-flight is `--version` only: no login, no network. IDX never runs the installer.
 */
export class OpenCodeCliService {
  private cached: Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> | null = null;
  private cachedKey = '';
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: OpenCodeRun;

  constructor(private readonly deps: OpenCodeCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? opencodeRun;
  }

  invalidate(): void { this.cached = null; }
  version(): string | undefined { return this.lastVersion; }
  private lastVersion: string | undefined;

  private async find(opts: { ignoreSetting?: boolean | undefined }): Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const spec: CliSpec = { binaryName: OPENCODE_CLI.binaryNames[0]!, envPath: OPENCODE_CLI.envPath, candidateDirs: OPENCODE_CLI.candidateDirs };
    const r = await resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, spec);
    if (!r.found) return { tried: [...new Set(r.tried)], ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    const ver = await this.run(r.path, OPENCODE_CLI.versionArgs, OPENCODE_CLI.versionTimeoutMs);
    const version = ver.code === 0 ? parseOpenCodeVersion(ver.stdout) : undefined;
    if (version) { this.lastVersion = version; return { path: r.path, version, resolution: r }; }
    return { tried: [...new Set(r.tried)], error: `${r.path} is not a working OpenCode CLI (\`${basename(r.path)} --version\` ${ver.timedOut ? 'timed out' : 'did not print a version'})` };
  }

  private resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): ReturnType<OpenCodeCliService['find']> {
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

  /** For the ACP driver: the path, or a typed OpenCodeNotFound (the chat shows the install hint; IDX never runs the installer). */
  async path(): Promise<string> {
    const p = await this.usablePath();
    if (p !== null) return p;
    throw opencodeNotFoundError(await this.check({ profileEnv: {} }));
  }

  async ensure(): Promise<void> { await this.path(); }

  async check(opts: { ignoreSetting?: boolean | undefined; profileEnv: Record<string, string> }): Promise<OpenCodeCheck> {
    const r = await this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true });
    if (!('path' in r)) {
      return { found: false, tried: r.tried, error: r.error ?? OPENCODE_CLI.notFoundMessage, ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    }
    const binary = basename(r.path);
    const base = { path: r.path, binary, source: r.resolution.source, tried: r.resolution.tried, version: r.version };
    // No sign-in state: OpenCode's free models need no login, and a provider key is checked by OpenCode when a model is used (a missing one comes back as an error on send).
    return { ...base, found: true };
  }
}
